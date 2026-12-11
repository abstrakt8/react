import { Vec3 } from 'playcanvas';
import type { AppBase, ComponentSystem, Entity, GraphNode } from 'playcanvas';

import {
    applyInitialProps,
    applyPropUpdate,
    prepareInitialComponentData,
    restoreAllDefaults,
    seedAtomicDefaults
} from '../props/apply.ts';
import { HOST_ENTITY } from '../reconciler/host-types.ts';
import type {
    ComponentNode,
    EntityNode,
    HostNode,
    PhysicsQueueLike,
    RenderContainer
} from '../reconciler/host-types.ts';

export interface PhysicsOptions {
    glueUrl?: string;
    wasmUrl?: string;
    fallbackUrl?: string;
    ammo?: unknown;
    gravity?: readonly [number, number, number] | Vec3;
    fixedTimeStep?: number;
    maxSubSteps?: number;
}

export type PhysicsConfig = boolean | PhysicsOptions;

type PhysicsSystemName = 'collision' | 'rigidbody' | 'joint';

interface PendingRemoval {
    node: ComponentNode;
    system: string;
    entity: Entity | null;
    component: unknown;
    container: RenderContainer | null;
    adopted: boolean;
    depth: number;
}

interface PendingUpdate {
    changed: Set<string>;
    removed: Set<string>;
}

interface InternalEntity {
    _destroyed?: boolean;
    _destroying?: boolean;
}

interface InternalRigidBody {
    enabled: boolean;
    body: unknown;
    _body?: unknown;
    _simulationEnabled?: boolean;
    createBody?: () => void;
    enableSimulation?: () => void;
    disableSimulation?: () => void;
}

interface InternalRigidBodySystem {
    physicsWorld?: {
        destroyBody?: (body: unknown) => void;
    } | null;
    onLibraryLoaded?: () => void;
    gravity: Vec3;
    fixedTimeStep: number;
    maxSubSteps: number;
}

const REMOVAL_ORDER: readonly PhysicsSystemName[] = ['joint', 'rigidbody', 'collision'];
const ADD_ORDER: readonly PhysicsSystemName[] = ['collision', 'rigidbody', 'joint'];
const UPDATE_ORDER: readonly PhysicsSystemName[] = ['collision', 'rigidbody', 'joint'];

const CHANGED_SENTINEL = Symbol('physics-changed');
const REMOVED_SENTINEL = Symbol('physics-removed');

let ammoPromise: Promise<unknown> | null = null;
let ammoInFlight = false;
let ammoResolvedValue: unknown = undefined;
let ammoSourceCandidate: unknown = undefined;

function getGlobalAmmo(): unknown {
    return (globalThis as Record<string, unknown>).Ammo;
}

function setGlobalAmmo(instance: unknown): void {
    if (instance !== undefined && instance !== null) {
        (globalThis as Record<string, unknown>).Ammo = instance;
    }
}

function isWasmSupported(): boolean {
    try {
        if (typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function') {
            const mod = new WebAssembly.Module(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0));
            if (mod instanceof WebAssembly.Module) {
                return new WebAssembly.Instance(mod) instanceof WebAssembly.Instance;
            }
        }
    } catch {
        // WebAssembly unavailable or blocked by CSP
    }
    return false;
}

function loadScriptTag(url: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
        if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
            reject(
                new Error(
                    `@playcanvas/react: Cannot load Ammo script "${url}" outside a browser DOM environment. ` +
                        `Provide physics={{ ammo }} or install "sync-ammo".`
                )
            );
            return;
        }
        const script = document.createElement('script');
        script.src = url;
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error(`@playcanvas/react: Failed to load Ammo script "${url}".`));
        (document.head ?? document.body ?? document.documentElement).appendChild(script);
    });
}

async function resolveAmmoCandidate(candidate: unknown, wasmUrl?: string): Promise<unknown> {
    let value = await Promise.resolve(candidate);
    if (typeof value === 'function') {
        const factory = value as (cfg?: Record<string, unknown>) => unknown;
        value = await new Promise<unknown>((resolve, reject) => {
            try {
                const invocation = wasmUrl
                    ? factory({
                          locateFile: () => wasmUrl,
                          onAbort: (reason?: unknown) => {
                              reject(
                                  new Error(
                                      `@playcanvas/react: Ammo WASM module aborted${reason ? `: ${String(reason)}` : ''}.`
                                  )
                              );
                          }
                      })
                    : factory();
                Promise.resolve(invocation).then(resolve, reject);
            } catch (err) {
                reject(err);
            }
        });
    }
    const finalInstance = value ?? getGlobalAmmo();
    setGlobalAmmo(finalInstance);
    return finalInstance;
}

async function loadAmmoFromUrls(options: PhysicsOptions): Promise<unknown> {
    const useWasm = isWasmSupported() && Boolean(options.glueUrl) && Boolean(options.wasmUrl);
    const scriptUrl = useWasm
        ? options.glueUrl
        : options.glueUrl && !options.wasmUrl
          ? options.glueUrl
          : options.fallbackUrl;

    if (!scriptUrl) {
        throw new Error(
            '@playcanvas/react: Invalid Ammo URL configuration. Provide `glueUrl` + `wasmUrl` (and/or `fallbackUrl`).'
        );
    }

    await loadScriptTag(scriptUrl);

    const raw = getGlobalAmmo();
    if (raw === undefined || raw === null) {
        throw new Error(`@playcanvas/react: Loaded Ammo script "${scriptUrl}", but globalThis.Ammo was not defined.`);
    }

    return resolveAmmoCandidate(raw, useWasm ? options.wasmUrl : undefined);
}

async function loadSyncAmmo(): Promise<unknown> {
    let mod: unknown;
    try {
        // Static dynamic-import specifier so Vite/Rollup resolve optional peer `sync-ammo`
        // into a lazy chunk in browsers while still loading cleanly in Node ESM.
        mod = await import('sync-ammo');
    } catch (err) {
        throw new Error(
            '@playcanvas/react: Failed to load physics engine ("sync-ammo"). ' +
                'Install "sync-ammo" or configure physics={{ glueUrl, wasmUrl }} / physics={{ ammo }}.',
            { cause: err }
        );
    }
    const modRecord = mod as { default?: unknown } | null;
    // Vite/Rollup resolves sync-ammo's `module` field (`export { t as default }`),
    // while Node ESM resolves `main` (`dist/ammo.js`), which installs `globalThis.Ammo`
    // and returns an empty module namespace object.
    const candidate =
        modRecord?.default !== undefined ? modRecord.default : getGlobalAmmo() !== undefined ? getGlobalAmmo() : mod;
    return resolveAmmoCandidate(candidate);
}

/**
 * Loads and initializes Ammo.js once per JS realm via a singleton in-flight promise.
 *
 * Resolution order:
 * 1. Explicit `config.ammo` (if provided).
 * 2. Pre-existing `globalThis.Ammo` (invoking it if it is a factory function).
 * 3. Configured `glueUrl` / `wasmUrl` / `fallbackUrl` scripts.
 * 4. Optional peer dependency dynamic `import('sync-ammo')`.
 *
 * Never calls `delete globalThis.Ammo`.
 */
export function loadAmmo(config?: PhysicsConfig): Promise<unknown> {
    const options: PhysicsOptions | undefined = typeof config === 'object' && config !== null ? config : undefined;

    if (ammoInFlight && ammoPromise !== null) {
        return ammoPromise;
    }

    // Explicit `config.ammo` takes priority if it differs from the cached instance or factory.
    if (options?.ammo !== undefined) {
        if (
            ammoPromise !== null &&
            ammoResolvedValue !== undefined &&
            (options.ammo === ammoResolvedValue || options.ammo === ammoSourceCandidate)
        ) {
            return ammoPromise;
        }
        ammoInFlight = true;
        ammoSourceCandidate = options.ammo;
        const promise = resolveAmmoCandidate(options.ammo, options.wasmUrl).then(
            (resolved) => {
                ammoInFlight = false;
                ammoResolvedValue = resolved;
                return resolved;
            },
            (err: unknown) => {
                ammoInFlight = false;
                ammoPromise = null;
                ammoResolvedValue = undefined;
                ammoSourceCandidate = undefined;
                throw err;
            }
        );
        ammoPromise = promise;
        return promise;
    }

    // Reuse an already-initialized `globalThis.Ammo` immediately.
    const existing = getGlobalAmmo();
    if (existing !== undefined && existing !== null) {
        if (typeof existing !== 'function') {
            if (ammoPromise !== null && ammoResolvedValue === existing) {
                return ammoPromise;
            }
            ammoResolvedValue = existing;
            ammoPromise = Promise.resolve(existing);
            return ammoPromise;
        }
        ammoInFlight = true;
        const promise = resolveAmmoCandidate(existing, options?.wasmUrl).then(
            (resolved) => {
                ammoInFlight = false;
                ammoResolvedValue = resolved;
                return resolved;
            },
            (err: unknown) => {
                ammoInFlight = false;
                ammoPromise = null;
                ammoResolvedValue = undefined;
                throw err;
            }
        );
        ammoPromise = promise;
        return promise;
    }

    // Load from configured URLs or fallback to `sync-ammo`.
    ammoInFlight = true;
    const loader =
        options && (options.glueUrl || options.wasmUrl || options.fallbackUrl)
            ? loadAmmoFromUrls(options)
            : loadSyncAmmo();

    const promise = loader.then(
        (resolved) => {
            ammoInFlight = false;
            ammoResolvedValue = resolved;
            return resolved;
        },
        (err: unknown) => {
            ammoInFlight = false;
            ammoPromise = null;
            ammoResolvedValue = undefined;
            throw err;
        }
    );
    ammoPromise = promise;
    return promise;
}

/**
 * Ensures Ammo.js is loaded and installed on `globalThis.Ammo`.
 */
export function ensureAmmoLoaded(config?: PhysicsConfig): Promise<unknown> {
    return loadAmmo(config);
}

/**
 * Applies `PhysicsOptions` (`gravity`, `fixedTimeStep`, `maxSubSteps`) onto `app.systems.rigidbody`
 * and initializes the Ammo physics world if `globalThis.Ammo` is already loaded.
 */
export function configurePhysicsSystem(app: AppBase, config?: PhysicsConfig): void {
    const rbSystem = app.systems?.rigidbody as unknown as InternalRigidBodySystem | undefined;
    if (!rbSystem) {
        return;
    }

    if (typeof config === 'object' && config !== null) {
        if (config.gravity !== undefined) {
            if (config.gravity instanceof Vec3) {
                rbSystem.gravity.copy(config.gravity);
            } else {
                rbSystem.gravity.set(config.gravity[0], config.gravity[1], config.gravity[2]);
            }
        }
        if (config.fixedTimeStep !== undefined) {
            rbSystem.fixedTimeStep = config.fixedTimeStep;
        }
        if (config.maxSubSteps !== undefined) {
            rbSystem.maxSubSteps = config.maxSubSteps;
        }
    }

    const globalAmmo = getGlobalAmmo();
    if (!rbSystem.physicsWorld && globalAmmo !== undefined && globalAmmo !== null && typeof globalAmmo !== 'function') {
        rbSystem.onLibraryLoaded?.();
    }
}

function findNearestEntityNode(node: HostNode | null): EntityNode | null {
    let cur: HostNode | null = node;
    while (cur !== null) {
        if (cur.kind === HOST_ENTITY) {
            return cur;
        }
        cur = cur.parent;
    }
    return null;
}

function resolveNodeEntity(node: ComponentNode): Entity | null {
    const entityNode = node.parent?.kind === HOST_ENTITY ? node.parent : findNearestEntityNode(node.parent);
    if (entityNode?.target) {
        return entityNode.target;
    }
    const target = node.target as { entity?: Entity } | null;
    return target?.entity ?? null;
}

function isEntityDestroyed(entity: Entity, container: RenderContainer | null): boolean {
    if (container?.destroyedEntities.has(entity)) {
        return true;
    }
    const internal = entity as unknown as InternalEntity;
    return internal._destroyed === true || internal._destroying === true;
}

function getEntityDepth(entity: GraphNode | null): number {
    let depth = 0;
    let cur = entity?.parent ?? null;
    while (cur !== null) {
        depth++;
        cur = cur.parent;
    }
    return depth;
}

function ensureDefaultEnabled(node: ComponentNode, value = true): void {
    const defaults = (node.defaults ??= new Map<string, unknown>());
    if (!defaults.has('enabled')) {
        defaults.set('enabled', value);
    }
}

function getComponentOnEntity(entity: Entity, system: string): unknown {
    return (entity.c as unknown as Record<string, unknown>)[system];
}

function disableRigidBodyBeforeCollisionRemoval(entity: Entity, app: AppBase): void {
    const rb = entity.rigidbody as unknown as InternalRigidBody | undefined;
    if (!rb) {
        return;
    }
    // WORKAROUND(playcanvas): CollisionComponentSystem.onBeforeRemove destroys the Ammo
    // btCollisionShape before onRemove disables the rigidbody simulation. Remove the body
    // from dynamicsWorld (and release the native body referencing the shape) first so the
    // live rigidbody remains safely inactive without a dangling shape pointer.
    if (typeof rb.disableSimulation === 'function') {
        rb.disableSimulation();
    } else {
        rb.enabled = false;
    }

    const rbSystem = app.systems?.rigidbody as unknown as InternalRigidBodySystem | undefined;
    if (rb._body && rbSystem?.physicsWorld?.destroyBody) {
        rbSystem.physicsWorld.destroyBody(rb._body);
        rb.body = null;
    }
}

/**
 * Batches physics component mutations (`collision`, `rigidbody`, `joint`) across a single
 * React commit and executes them in strict topological order during `resetAfterCommit`:
 *
 * 1. Removals: `joint` -> `rigidbody` -> `collision` (deepest-first per system).
 * 2. Additions: `collision` (deepest-first) -> `rigidbody` -> `joint`.
 * 3. Updates: `collision` -> `rigidbody` -> `joint`.
 */
export class PhysicsTransaction implements PhysicsQueueLike {
    readonly app: AppBase;
    private readonly pendingAdds = new Set<ComponentNode>();
    private readonly pendingUpdates = new Map<ComponentNode, PendingUpdate>();
    private readonly pendingRemovals: PendingRemoval[] = [];
    private readonly deferredEntityDestroys: { entity: Entity; container: RenderContainer }[] = [];

    constructor(app: AppBase) {
        this.app = app;
    }

    enqueueAdd(node: ComponentNode): void {
        this.pendingAdds.add(node);
    }

    enqueueUpdate(node: ComponentNode, changedKeys: string[], removedKeys: string[]): void {
        // A node queued for add in the same commit will be created directly with its latest props.
        if (this.pendingAdds.has(node)) {
            return;
        }
        let entry = this.pendingUpdates.get(node);
        if (!entry) {
            entry = { changed: new Set<string>(), removed: new Set<string>() };
            this.pendingUpdates.set(node, entry);
        }
        for (let i = 0; i < changedKeys.length; i++) {
            const key = changedKeys[i];
            entry.changed.add(key);
            entry.removed.delete(key);
        }
        for (let i = 0; i < removedKeys.length; i++) {
            const key = removedKeys[i];
            entry.removed.add(key);
            entry.changed.delete(key);
        }
    }

    enqueueRemove(node: ComponentNode): void {
        this.pendingUpdates.delete(node);

        // If added and removed within the same commit before flush, cancel both.
        if (this.pendingAdds.delete(node)) {
            return;
        }

        // Capture entity, component, container, and depth synchronously because `unmountSubtree`
        // nulls out `node.parent`, `node.target`, and `node.container` right after this call.
        const entity = resolveNodeEntity(node);
        this.pendingRemovals.push({
            node,
            system: node.system,
            entity,
            component: node.target,
            container: node.container,
            adopted: node.adopted,
            depth: getEntityDepth(entity)
        });
    }

    deferEntityDestroy(entity: Entity, container: RenderContainer): boolean {
        if (this.pendingRemovals.length === 0) {
            return false;
        }
        this.deferredEntityDestroys.push({ entity, container });
        return true;
    }

    flush(): void {
        if (
            this.pendingRemovals.length === 0 &&
            this.deferredEntityDestroys.length === 0 &&
            this.pendingAdds.size === 0 &&
            this.pendingUpdates.size === 0
        ) {
            return;
        }

        // Ensure AmmoPhysicsWorld is initialized if Ammo is already available on globalThis.
        configurePhysicsSystem(this.app);

        const removals = this.pendingRemovals.splice(0, this.pendingRemovals.length);
        const deferredDestroys = this.deferredEntityDestroys.splice(0, this.deferredEntityDestroys.length);
        const adds = Array.from(this.pendingAdds);
        this.pendingAdds.clear();
        const updates = Array.from(this.pendingUpdates.entries());
        this.pendingUpdates.clear();

        this.flushRemovals(removals);
        for (let i = 0; i < deferredDestroys.length; i++) {
            const { entity, container } = deferredDestroys[i];
            if (!isEntityDestroyed(entity, container)) {
                container.destroyedEntities.add(entity);
                entity.destroy();
            }
        }
        this.flushAdditions(adds);
        this.flushUpdates(updates);
    }

    private flushRemovals(removals: PendingRemoval[]): void {
        if (removals.length === 0) {
            return;
        }

        for (let s = 0; s < REMOVAL_ORDER.length; s++) {
            const systemName = REMOVAL_ORDER[s];
            const bucket: PendingRemoval[] = [];
            for (let i = 0; i < removals.length; i++) {
                if (removals[i].system === systemName) {
                    bucket.push(removals[i]);
                }
            }
            if (bucket.length === 0) {
                continue;
            }

            // Deepest-first so child collider shapes detach before parent compound colliders.
            bucket.sort((a, b) => b.depth - a.depth);

            for (let i = 0; i < bucket.length; i++) {
                const entry = bucket[i];
                const entity = entry.entity;
                if (!entity || isEntityDestroyed(entity, entry.container)) {
                    continue;
                }

                if (entry.adopted) {
                    if (entry.component !== null && entry.component !== undefined) {
                        const prevTarget = entry.node.target;
                        entry.node.target = entry.component;
                        restoreAllDefaults(entry.node);
                        entry.node.target = prevTarget;
                    }
                    continue;
                }

                const existing = getComponentOnEntity(entity, entry.system);
                if (!existing) {
                    continue;
                }
                if (entry.component !== null && entry.component !== undefined && existing !== entry.component) {
                    continue;
                }

                if (entry.system === 'collision') {
                    disableRigidBodyBeforeCollisionRemoval(entity, this.app);
                }

                entity.removeComponent(entry.system);
            }
        }
    }

    private flushAdditions(adds: ComponentNode[]): void {
        if (adds.length === 0) {
            return;
        }

        const systems = this.app.systems as unknown as Record<string, ComponentSystem | undefined>;

        for (let s = 0; s < ADD_ORDER.length; s++) {
            const systemName = ADD_ORDER[s];
            const bucket: { node: ComponentNode; entity: Entity; depth: number }[] = [];

            for (let i = 0; i < adds.length; i++) {
                const node = adds[i];
                if (node.system !== systemName || !node.mounted || node.orphaned) {
                    continue;
                }
                const entity = resolveNodeEntity(node);
                if (!entity || isEntityDestroyed(entity, node.container)) {
                    continue;
                }
                bucket.push({ node, entity, depth: getEntityDepth(entity) });
            }

            if (bucket.length === 0) {
                continue;
            }

            if (systemName === 'collision') {
                // Deepest-first so child shapes exist when parent compound collision initializes.
                bucket.sort((a, b) => b.depth - a.depth);
            }

            for (let i = 0; i < bucket.length; i++) {
                const { node, entity } = bucket[i];
                const systemObj = systems[node.system];
                if (!systemObj) {
                    continue;
                }

                if (node.adopted) {
                    if (node.target && typeof node.target === 'object') {
                        applyInitialProps(node, node.target, node.props, new Set(['remove']));
                        if (node.hiddenByActivity) {
                            (node.target as { enabled?: boolean }).enabled = false;
                        }
                    }
                    continue;
                }

                if (node.system === 'collision') {
                    this.addCollisionComponent(node, entity, systemObj);
                } else {
                    this.addStagedPhysicsComponent(node, entity);
                }
            }
        }
    }

    private addCollisionComponent(node: ComponentNode, entity: Entity, systemObj: ComponentSystem): void {
        const prepared = prepareInitialComponentData('collision', node.props, entity);
        const initData: Record<string, unknown> = { ...prepared.initData };
        if (node.hiddenByActivity) {
            initData.enabled = false;
        }

        const component = entity.addComponent('collision', initData);
        node.target = component ?? null;
        if (!component) {
            return;
        }

        seedAtomicDefaults(node, systemObj, prepared.consumedKeys);
        if (node.props.enabled === false || node.hiddenByActivity) {
            ensureDefaultEnabled(node);
        }
        applyInitialProps(node, component, node.props, prepared.consumedKeys);
        if (node.hiddenByActivity) {
            component.enabled = false;
        }
    }

    private addStagedPhysicsComponent(node: ComponentNode, entity: Entity): void {
        const prepared = prepareInitialComponentData(node.system, node.props, entity);
        const initData: Record<string, unknown> = { ...prepared.initData, enabled: false };

        const component = entity.addComponent(node.system, initData);
        node.target = component ?? null;
        if (!component) {
            return;
        }

        if (node.props.enabled !== undefined) {
            ensureDefaultEnabled(node);
        }

        applyInitialProps(node, component, node.props, prepared.consumedKeys);

        if (node.hiddenByActivity) {
            component.enabled = false;
        } else if (node.props.enabled === undefined) {
            component.enabled = true;
        }
    }

    private flushUpdates(updates: [ComponentNode, PendingUpdate][]): void {
        if (updates.length === 0) {
            return;
        }

        for (let s = 0; s < UPDATE_ORDER.length; s++) {
            const systemName = UPDATE_ORDER[s];
            for (let i = 0; i < updates.length; i++) {
                const [node, diff] = updates[i];
                if (node.system !== systemName || !node.mounted || node.orphaned || node.target === null) {
                    continue;
                }
                const entity = resolveNodeEntity(node);
                if (!entity || isEntityDestroyed(entity, node.container)) {
                    continue;
                }

                this.applyQueuedUpdate(node, entity, diff);
            }
        }
    }

    private applyQueuedUpdate(node: ComponentNode, entity: Entity, diff: PendingUpdate): void {
        const syntheticPrev: Record<string, unknown> = {};
        const syntheticNext: Record<string, unknown> = {};
        let hasShapeChange = false;
        let hasAnyKey = false;

        for (const key of diff.removed) {
            if (node.hiddenByActivity && key === 'enabled') {
                continue;
            }
            syntheticPrev[key] = REMOVED_SENTINEL;
            syntheticNext[key] = undefined;
            hasAnyKey = true;
            if (key !== 'enabled') {
                hasShapeChange = true;
            }
        }

        for (const key of diff.changed) {
            if (node.hiddenByActivity && key === 'enabled') {
                continue;
            }
            const nextVal = node.props[key];
            if (nextVal === undefined) {
                syntheticPrev[key] = REMOVED_SENTINEL;
                syntheticNext[key] = undefined;
            } else {
                syntheticPrev[key] = CHANGED_SENTINEL;
                syntheticNext[key] = nextVal;
            }
            hasAnyKey = true;
            if (key !== 'enabled') {
                hasShapeChange = true;
            }
        }

        if (!hasAnyKey) {
            return;
        }

        const isCollisionShapeUpdate = node.system === 'collision' && hasShapeChange;
        const liveRigidBody = isCollisionShapeUpdate
            ? (entity.rigidbody as unknown as InternalRigidBody | undefined)
            : undefined;
        const shouldResyncRigidBody = Boolean(liveRigidBody);

        if (liveRigidBody && typeof liveRigidBody.disableSimulation === 'function') {
            // WORKAROUND(playcanvas): CollisionComponentSystem.recreateShapes destroys
            // component._shape before calling recreateBody()->disableSimulation(). Disable
            // simulation first so the active Ammo rigidbody never holds a freed shape.
            liveRigidBody.disableSimulation();
        }

        applyPropUpdate(node, syntheticPrev, syntheticNext);

        if (shouldResyncRigidBody && liveRigidBody && !isEntityDestroyed(entity, node.container)) {
            const shape = entity.collision?.shape;
            if (shape && entity.enabled && liveRigidBody.enabled && !liveRigidBody._simulationEnabled) {
                liveRigidBody.createBody?.();
                liveRigidBody.enableSimulation?.();
            }
        }
    }
}
