import { Entity } from 'playcanvas';
import type { ComponentSystem, Script } from 'playcanvas';

import {
    applyInitialProps,
    applyPropUpdate,
    prepareInitialComponentData,
    restoreAllDefaults,
    seedAtomicDefaults
} from '../props/apply.ts';
import { IS_DEV, warnOnce } from '../props/env.ts';
import { propValuesEqual } from '../props/equality.ts';
import { getRecommendedPresetForSystem } from '../runtime/presets.ts';

import {
    HOST_COMPONENT,
    HOST_ENTITY,
    HOST_RESOURCE,
    HOST_SCRIPT,
    HOST_SINGLETON,
    HOST_SUBITEM,
    POINTER_EVENT_KEYS
} from './host-types.ts';
import type {
    ComponentNode,
    EntityNode,
    HostNode,
    HostType,
    RenderContainer,
    ResourceNode,
    ScriptClassConstructor,
    ScriptNode,
    SingletonNode,
    SingletonSlot,
    SubItemAdapter,
    SubItemNode
} from './host-types.ts';

const PHYSICS_SYSTEMS: ReadonlySet<string> = new Set(['collision', 'rigidbody', 'joint']);
const SKIP_ENABLED_KEYS: ReadonlySet<string> = new Set(['enabled']);

const disposedResources = new WeakSet<object>();
const anonScriptIds = new WeakMap<ScriptClassConstructor, string>();
let nextAnonScriptId = 1;

function isEntityDestroyed(entity: Entity, container: RenderContainer): boolean {
    if (container.destroyedEntities.has(entity)) {
        return true;
    }
    const internal = entity as unknown as { _destroyed?: boolean; _destroying?: boolean };
    return internal._destroyed === true || internal._destroying === true;
}

function getScriptKey(scriptClass: ScriptClassConstructor | null): string {
    if (!scriptClass) {
        return '';
    }
    const ctor = scriptClass as unknown as { __name?: string; scriptName?: string; name?: string };
    if (Object.prototype.hasOwnProperty.call(ctor, '__name') && typeof ctor.__name === 'string' && ctor.__name) {
        return ctor.__name;
    }
    if (
        Object.prototype.hasOwnProperty.call(ctor, 'scriptName') &&
        typeof ctor.scriptName === 'string' &&
        ctor.scriptName
    ) {
        return ctor.scriptName;
    }
    if (typeof ctor.name === 'string' && ctor.name.length > 0) {
        return ctor.name.charAt(0).toLowerCase() + ctor.name.slice(1);
    }
    let fallback = anonScriptIds.get(scriptClass);
    if (!fallback) {
        fallback = `__anon_script_${nextAnonScriptId++}`;
        anonScriptIds.set(scriptClass, fallback);
    }
    return fallback;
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

function hasPointerHandlers(props: Record<string, unknown>): boolean {
    for (const key of POINTER_EVENT_KEYS) {
        if (typeof props[key] === 'function') {
            return true;
        }
    }
    return false;
}

function hasPointerHandlerDiff(prevProps: Record<string, unknown>, nextProps: Record<string, unknown>): boolean {
    for (const key of POINTER_EVENT_KEYS) {
        if (prevProps[key] !== nextProps[key]) {
            return true;
        }
    }
    return false;
}

function readAuthoredEnabled(target: unknown): boolean {
    if (target && typeof target === 'object') {
        const rec = target as { _enabled?: unknown; enabled?: unknown };
        if (typeof rec._enabled === 'boolean') {
            return rec._enabled;
        }
        if (typeof rec.enabled === 'boolean') {
            return rec.enabled;
        }
    }
    return true;
}

function resolveUserEnabled(node: HostNode, props: Record<string, unknown>): boolean {
    if (props.enabled !== undefined) {
        return Boolean(props.enabled);
    }
    if (node.defaults?.has('enabled')) {
        return Boolean(node.defaults.get('enabled'));
    }
    if ((node.kind === HOST_ENTITY && !node.owned) || (node.kind === HOST_COMPONENT && node.adopted)) {
        return node.userEnabled;
    }
    return true;
}

function ensureDefaultEnabled(node: HostNode, value = true): void {
    if (!node.defaults) {
        node.defaults = new Map();
    }
    if (!node.defaults.has('enabled')) {
        node.defaults.set('enabled', value);
    }
}

function safeDisposeResource(resource: unknown, disposeFn: ((target: unknown) => void) | null): void {
    if (resource === null || resource === undefined) {
        return;
    }
    if (typeof resource === 'object') {
        if (disposedResources.has(resource)) {
            return;
        }
        disposedResources.add(resource);
    }
    if (disposeFn) {
        disposeFn(resource);
    } else if (typeof resource === 'object' && typeof (resource as { destroy?: unknown }).destroy === 'function') {
        (resource as { destroy: () => void }).destroy();
    }
}

function countMountedScriptsBefore(entityNode: EntityNode, targetChild: ScriptNode): number {
    let count = 0;
    const children = entityNode.children;
    for (let i = 0; i < children.length; i++) {
        const sibling = children[i];
        if (sibling === targetChild) {
            break;
        }
        if (sibling.kind === HOST_SCRIPT && !sibling.orphaned && sibling.mounted && sibling.target !== null) {
            count++;
        }
    }
    return count;
}

function applyMaskedPropUpdate(
    node: HostNode,
    prevProps: Record<string, unknown>,
    nextProps: Record<string, unknown>
): boolean {
    if (node.hiddenByActivity && prevProps.enabled !== nextProps.enabled) {
        const isAdopted = (node.kind === HOST_ENTITY && !node.owned) || (node.kind === HOST_COMPONENT && node.adopted);
        if (nextProps.enabled === undefined) {
            if (!isAdopted) {
                node.defaults?.delete('enabled');
            }
        } else if (prevProps.enabled === undefined) {
            const defaultVal = isAdopted ? node.userEnabled : true;
            ensureDefaultEnabled(node, defaultVal);
        }
        const maskedPrev = { ...prevProps, enabled: undefined };
        const maskedNext = { ...nextProps, enabled: undefined };
        return applyPropUpdate(node, maskedPrev, maskedNext);
    }
    return applyPropUpdate(node, prevProps, nextProps);
}

/**
 * Pure render-phase HostNode factory — ZERO PlayCanvas or DOM side effects.
 */
export function createHostNode(type: HostType, props: Record<string, unknown>): HostNode {
    const userEnabled = props.enabled !== false;
    const explicitDescriptor = typeof props.__descriptorKey === 'string' ? props.__descriptorKey : undefined;

    switch (type) {
        case HOST_ENTITY: {
            const node: EntityNode = {
                kind: HOST_ENTITY,
                descriptorKey: explicitDescriptor ?? 'entity',
                target: null,
                parent: null,
                children: [],
                props,
                mounted: false,
                container: null,
                defaults: null,
                mathPool: null,
                hiddenByActivity: false,
                userEnabled,
                owned: props.__owned !== false,
                componentOwners: new Map(),
                scriptOwners: new Map(),
                ownsScriptComponent: false,
                scriptRefCount: 0,
                pointerHandlers: null,
                resolveEntity: props.__resolveEntity as EntityNode['resolveEntity'],
                onCustomMount: props.__onCustomMount as EntityNode['onCustomMount'],
                onCustomUpdate: props.__onCustomUpdate as EntityNode['onCustomUpdate'],
                onUnmount: props.__onUnmount as EntityNode['onUnmount']
            };
            return node;
        }
        case HOST_COMPONENT: {
            const system = typeof props.__system === 'string' ? props.__system : '';
            const node: ComponentNode = {
                kind: HOST_COMPONENT,
                descriptorKey: explicitDescriptor ?? system,
                target: null,
                parent: null,
                children: [],
                props,
                mounted: false,
                container: null,
                defaults: null,
                mathPool: null,
                hiddenByActivity: false,
                userEnabled,
                system,
                adopted: false,
                orphaned: false,
                removedAdopted: false
            };
            return node;
        }
        case HOST_SCRIPT: {
            const scriptClass =
                typeof props.__script === 'function' ? (props.__script as ScriptClassConstructor) : null;
            const node: ScriptNode = {
                kind: HOST_SCRIPT,
                descriptorKey: explicitDescriptor ?? 'script',
                target: null,
                parent: null,
                children: [],
                props,
                mounted: false,
                container: null,
                defaults: null,
                mathPool: null,
                hiddenByActivity: false,
                userEnabled,
                scriptClass,
                scriptKey: getScriptKey(scriptClass),
                orphaned: false
            };
            return node;
        }
        case HOST_SUBITEM: {
            const adapter =
                props.__adapter && typeof props.__adapter === 'object'
                    ? (props.__adapter as SubItemAdapter<unknown, unknown>)
                    : null;
            const node: SubItemNode = {
                kind: HOST_SUBITEM,
                descriptorKey: explicitDescriptor ?? 'subitem',
                target: null,
                parent: null,
                children: [],
                props,
                mounted: false,
                container: null,
                defaults: null,
                mathPool: null,
                hiddenByActivity: false,
                userEnabled,
                adapter
            };
            return node;
        }
        case HOST_SINGLETON: {
            const slot: SingletonSlot =
                props.__slot === 'sky' ||
                props.__slot === 'fog' ||
                props.__slot === 'lighting' ||
                props.__slot === 'scene'
                    ? props.__slot
                    : 'scene';
            const node: SingletonNode = {
                kind: HOST_SINGLETON,
                descriptorKey: explicitDescriptor ?? slot,
                target: null,
                parent: null,
                children: [],
                props,
                mounted: false,
                container: null,
                defaults: null,
                mathPool: null,
                hiddenByActivity: false,
                userEnabled,
                slot,
                orphaned: false
            };
            return node;
        }
        case HOST_RESOURCE: {
            const node: ResourceNode = {
                kind: HOST_RESOURCE,
                descriptorKey: explicitDescriptor ?? 'resource',
                target: null,
                parent: null,
                children: [],
                props,
                mounted: false,
                container: null,
                defaults: null,
                mathPool: null,
                hiddenByActivity: false,
                userEnabled,
                construct:
                    typeof props.__construct === 'function' ? (props.__construct as ResourceNode['construct']) : null,
                dispose: typeof props.__dispose === 'function' ? (props.__dispose as ResourceNode['dispose']) : null,
                afterUpdate:
                    typeof props.__afterUpdate === 'function'
                        ? (props.__afterUpdate as ResourceNode['afterUpdate'])
                        : null,
                attach:
                    typeof props.__attach === 'string' || typeof props.__attach === 'function'
                        ? (props.__attach as ResourceNode['attach'])
                        : null,
                detachCleanup: null,
                untrackDevice: null,
                dirty: false
            };
            return node;
        }
    }
}

/**
 * Inserts an owned Entity into its PlayCanvas parent GraphNode, accounting for:
 * 1. GraphNode.insertChild removing the node before splicing.
 * 2. SpriteComponent injecting hidden unnamed GraphNodes into entity.children.
 * 3. Non-entity React siblings (components, scripts, singletons) in parentNode.children.
 */
export function insertEntityIntoParent(
    entityNode: EntityNode,
    parentEntity: Entity,
    parentNode: HostNode,
    beforeChild?: HostNode | null
): void {
    const entity = entityNode.target;
    if (!entity) {
        return;
    }

    let anchor: EntityNode | null = null;
    if (beforeChild) {
        const startIdx = parentNode.children.indexOf(beforeChild);
        if (startIdx !== -1) {
            for (let i = startIdx; i < parentNode.children.length; i++) {
                const candidate = parentNode.children[i];
                if (
                    candidate !== entityNode &&
                    candidate.kind === HOST_ENTITY &&
                    candidate.mounted &&
                    candidate.target !== null &&
                    candidate.target.parent === parentEntity
                ) {
                    anchor = candidate;
                    break;
                }
            }
        }
    }

    if (entity.parent === parentEntity) {
        parentEntity.removeChild(entity);
    } else if (entity.parent !== null) {
        entity.parent.removeChild(entity);
    }

    if (anchor && anchor.target) {
        const idx = parentEntity.children.indexOf(anchor.target);
        if (idx !== -1) {
            parentEntity.insertChild(entity, idx);
            return;
        }
    }

    parentEntity.addChild(entity);
}

function mountEntityNode(
    node: EntityNode,
    parent: HostNode,
    container: RenderContainer,
    beforeChild: HostNode | null | undefined,
    isEnteringRoot: boolean
): void {
    let entity: Entity | null;
    if (node.resolveEntity) {
        entity = node.resolveEntity(parent, container, node.props);
    } else {
        // Construct with PlayCanvas's default 'Untitled' so applyInitialProps snapshots 'Untitled'
        // and removing `name` later restores 'Untitled'.
        entity = new Entity('Untitled', container.app);
    }

    node.target = entity;
    if (!entity) {
        node.mounted = true;
        return;
    }

    if (!node.owned) {
        const authoredEnabled = readAuthoredEnabled(entity);
        ensureDefaultEnabled(node, authoredEnabled);
        node.userEnabled = node.props.enabled !== undefined ? Boolean(node.props.enabled) : authoredEnabled;
    }

    const parentEntityNode = findNearestEntityNode(parent);
    const parentEntity = parentEntityNode?.target ?? container.rootEntity;
    const deferActivation = node.owned && isEnteringRoot;

    if (deferActivation) {
        entity.enabled = false;
        container.pendingActivations.push(node);
    }

    if (node.owned) {
        insertEntityIntoParent(node, parentEntity, parent, beforeChild);
    }

    if (deferActivation) {
        if (node.props.enabled !== undefined) {
            ensureDefaultEnabled(node);
        }
        applyInitialProps(node, entity, node.props, SKIP_ENABLED_KEYS);
    } else {
        applyInitialProps(node, entity, node.props);
    }

    if (node.hiddenByActivity) {
        entity.enabled = false;
    }

    node.onCustomMount?.(entity, node, container);

    if (container.pointer && hasPointerHandlers(node.props)) {
        container.pointer.registerEntity(node);
    }

    node.mounted = true;
    container.mutatedInCommit = true;

    const children = node.children;

    // Pass 1: pc-component children
    for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child.kind === HOST_COMPONENT) {
            mountComponentNode(child, node, container, false);
        }
    }

    // Pass 2: pc-subitem & pc-resource children
    for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child.kind === HOST_SUBITEM || child.kind === HOST_RESOURCE) {
            mountSubtreeInternal(child, node, container, null, false);
        }
    }

    // Pass 3: pc-script children (strictly after sibling components)
    for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child.kind === HOST_SCRIPT) {
            mountScriptNode(child, node, container, false);
        }
    }

    // Pass 4: nested pc-entity & pc-singleton children
    for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child.kind === HOST_ENTITY || child.kind === HOST_SINGLETON) {
            mountSubtreeInternal(child, node, container, null, false);
        }
    }
}

function mountComponentNode(
    node: ComponentNode,
    parent: HostNode,
    container: RenderContainer,
    isEnteringRoot: boolean
): void {
    node.parent = parent;
    node.container = container;

    const entityNode = parent.kind === HOST_ENTITY ? parent : findNearestEntityNode(parent);
    if (!entityNode || !entityNode.target) {
        node.mounted = true;
        return;
    }

    const entity = entityNode.target;
    const systems = container.app.systems as unknown as Record<string, ComponentSystem | undefined>;
    const systemObj = systems[node.system];
    if (!systemObj) {
        if (IS_DEV) {
            const preset = getRecommendedPresetForSystem(node.system);
            throw new Error(
                `@playcanvas/react: Component system "${node.system}" is not registered on this AppBase. ` +
                    `Include ${preset} (or the "${node.system}" ComponentSystem) in your <AppBase> configuration.`
            );
        }
        node.mounted = true;
        return;
    }

    if (entityNode.componentOwners.has(node.system)) {
        node.orphaned = true;
        node.mounted = true;
        if (IS_DEV) {
            warnOnce(
                `duplicate-component:${node.system}`,
                `@playcanvas/react: Duplicate "${node.system}" component mounted on entity "${entity.name}". ` +
                    `Only one "${node.system}" component per entity is allowed; the duplicate will be ignored.`
            );
        }
        return;
    }

    entityNode.componentOwners.set(node.system, node);

    const existing = (entity.c as unknown as Record<string, unknown>)[node.system];
    if (!entityNode.owned && existing) {
        node.adopted = true;
        node.target = existing;
        const authoredEnabled = readAuthoredEnabled(existing);
        ensureDefaultEnabled(node, authoredEnabled);
        node.userEnabled = node.props.enabled !== undefined ? Boolean(node.props.enabled) : authoredEnabled;
        applyInitialProps(node, existing as object, node.props);
        if (node.hiddenByActivity) {
            (existing as { enabled?: boolean }).enabled = false;
        }
        node.mounted = true;
        container.mutatedInCommit = true;
        mountChildrenOf(node, container);
        return;
    }

    if (PHYSICS_SYSTEMS.has(node.system) && container.physics) {
        container.physics.enqueueAdd(node);
        node.mounted = true;
        container.mutatedInCommit = true;
        return;
    }

    const prepared = prepareInitialComponentData(node.system, node.props, entity);
    const initData: Record<string, unknown> = { ...prepared.initData };
    // Defer activation when a component enters directly under an already-enabled entity
    // so <Activity mode="hidden"> can call hideInstance before autoPlay/init fires.
    const deferActivation = isEnteringRoot && entity.enabled;

    if (prepared.isAtomic) {
        if (node.hiddenByActivity || deferActivation) {
            initData.enabled = false;
        }
        const component = entity.addComponent(node.system, initData);
        node.target = component ?? null;
        if (component) {
            seedAtomicDefaults(node, systemObj, prepared.consumedKeys);
            if (node.props.enabled === false || (deferActivation && node.props.enabled !== undefined)) {
                ensureDefaultEnabled(node);
            }
            applyInitialProps(node, component, node.props, prepared.consumedKeys);
            if (node.hiddenByActivity) {
                component.enabled = false;
            } else if (deferActivation) {
                component.enabled = false;
                container.pendingActivations.push(node);
            }
        }
    } else {
        const stagedDisabled = deferActivation || (entity.enabled && initData.enabled !== false);
        if (stagedDisabled || node.hiddenByActivity) {
            initData.enabled = false;
        }
        const component = entity.addComponent(node.system, initData);
        node.target = component ?? null;
        if (component) {
            if ((stagedDisabled && node.props.enabled !== undefined) || node.props.enabled === false) {
                ensureDefaultEnabled(node);
            }
            const skipSet = deferActivation
                ? new Set<string>([...prepared.consumedKeys, 'enabled'])
                : prepared.consumedKeys;
            applyInitialProps(node, component, node.props, skipSet);
            if (node.hiddenByActivity) {
                component.enabled = false;
            } else if (deferActivation) {
                component.enabled = false;
                container.pendingActivations.push(node);
            } else if (stagedDisabled && node.props.enabled === undefined) {
                component.enabled = true;
            }
        }
    }

    node.mounted = true;
    container.mutatedInCommit = true;

    if (node.target) {
        mountChildrenOf(node, container);
    }
}

function mountScriptNode(
    node: ScriptNode,
    parent: HostNode,
    container: RenderContainer,
    isEnteringRoot: boolean
): void {
    node.parent = parent;
    node.container = container;

    const entityNode = parent.kind === HOST_ENTITY ? parent : findNearestEntityNode(parent);
    if (!entityNode || !entityNode.target || !node.scriptClass) {
        node.mounted = true;
        return;
    }

    const entity = entityNode.target;
    if (!container.app.systems.script) {
        if (IS_DEV) {
            const preset = getRecommendedPresetForSystem('script');
            throw new Error(
                `@playcanvas/react: Component system "script" is not registered on this AppBase. ` +
                    `Include ${preset} (or ScriptComponentSystem) in your <AppBase> configuration.`
            );
        }
        node.mounted = true;
        return;
    }

    if (entityNode.scriptOwners.has(node.scriptKey)) {
        node.orphaned = true;
        node.mounted = true;
        if (IS_DEV) {
            warnOnce(
                `duplicate-script:${node.scriptKey}`,
                `@playcanvas/react: Duplicate script "${node.scriptKey}" mounted on entity "${entity.name}". ` +
                    `Only one instance of each Script class per entity is allowed; the duplicate will be ignored.`
            );
        }
        return;
    }

    if (!entity.script) {
        entity.addComponent('script');
        entityNode.ownsScriptComponent = true;
    }

    entityNode.scriptRefCount++;
    entityNode.scriptOwners.set(node.scriptKey, node);

    const ind = countMountedScriptsBefore(entityNode, node);
    const deferActivation = isEnteringRoot && entity.enabled;

    if (node.props.enabled !== undefined) {
        ensureDefaultEnabled(node);
    }

    // Create disabled first so applyInitialProps captures true class defaults and coerces
    // math/color props BEFORE Script.initialize() runs (and <Activity mode="hidden"> can mask it).
    const scriptInstance = entity.script!.create(node.scriptClass as unknown as new (...args: unknown[]) => Script, {
        enabled: false,
        ind,
        preloading: false
    });

    node.target = scriptInstance ?? null;
    if (scriptInstance) {
        applyInitialProps(node, scriptInstance, node.props, SKIP_ENABLED_KEYS);
        if (node.hiddenByActivity) {
            scriptInstance.enabled = false;
        } else if (deferActivation) {
            container.pendingActivations.push(node);
        } else {
            scriptInstance.enabled = node.userEnabled;
        }
    }

    node.mounted = true;
    container.mutatedInCommit = true;
}

function mountSubItemNode(node: SubItemNode, parent: HostNode, container: RenderContainer): void {
    node.parent = parent;
    node.container = container;

    if (!node.adapter || parent.target === null || parent.target === undefined) {
        node.mounted = true;
        return;
    }

    const item = node.adapter.attach(parent.target, node.props, node);
    node.target = item ?? null;
    node.mounted = true;
    container.mutatedInCommit = true;

    if (node.target !== null) {
        mountChildrenOf(node, container);
    }
}

function mountSingletonNode(node: SingletonNode, parent: HostNode, container: RenderContainer): void {
    node.parent = parent;
    node.container = container;

    if (container.singletons.has(node.slot)) {
        node.orphaned = true;
        node.mounted = true;
        if (IS_DEV) {
            warnOnce(
                `duplicate-singleton:${node.slot}`,
                `@playcanvas/react: Duplicate "${node.slot}" singleton mounted in the same root. ` +
                    `Only one "${node.slot}" singleton per application is allowed; the duplicate will be ignored.`
            );
        }
        return;
    }

    const scene = container.app.scene;
    let target: unknown;
    switch (node.slot) {
        case 'scene':
            target = scene;
            break;
        case 'sky':
            target = scene.sky;
            break;
        case 'fog':
            target = scene.fog;
            break;
        case 'lighting':
            target = scene.lighting;
            break;
    }

    container.singletons.set(node.slot, node);
    node.target = target ?? null;

    if (target && typeof target === 'object') {
        applyInitialProps(node, target, node.props);
    }

    node.mounted = true;
    container.mutatedInCommit = true;

    if (node.target !== null) {
        mountChildrenOf(node, container);
    }
}

function mountResourceNode(node: ResourceNode, parent: HostNode, container: RenderContainer): void {
    node.parent = parent;
    node.container = container;

    if (!node.construct) {
        node.mounted = true;
        return;
    }

    const resource = node.construct(container.app, node.props);
    node.target = resource ?? null;
    if (resource === null || resource === undefined) {
        node.mounted = true;
        return;
    }

    if (typeof resource === 'object') {
        applyInitialProps(node, resource, node.props);
    }

    const hasDestroy =
        typeof resource === 'object' && typeof (resource as { destroy?: unknown }).destroy === 'function';
    if (node.dispose || hasDestroy) {
        node.untrackDevice = container.deviceTracker.track({
            destroy: () => safeDisposeResource(resource, node.dispose)
        });
    }

    node.mounted = true;
    container.mutatedInCommit = true;

    // Mount nested resources (e.g. <Texture attach="diffuseMap" /> inside <StandardMaterial />)
    mountChildrenOf(node, container);

    // Attach to parent target
    if (parent.target !== null && parent.target !== undefined) {
        if (typeof node.attach === 'function') {
            const cleanup = node.attach(parent.target, resource, node);
            node.detachCleanup = typeof cleanup === 'function' ? cleanup : null;
        } else if (typeof node.attach === 'string' && typeof parent.target === 'object') {
            const parentObj = parent.target as Record<string, unknown>;
            const propKey = node.attach;
            const prevValue = parentObj[propKey];
            parentObj[propKey] = resource;
            node.detachCleanup = () => {
                if (parentObj[propKey] === resource) {
                    parentObj[propKey] = prevValue;
                }
            };
        }

        if (parent.kind === HOST_RESOURCE && parent.afterUpdate) {
            parent.dirty = true;
            container.dirtyResources.add(parent);
        }
    }

    if (node.afterUpdate) {
        node.dirty = true;
        container.dirtyResources.add(node);
    }
}

function mountChildrenOf(node: HostNode, container: RenderContainer): void {
    const children = node.children;
    for (let i = 0; i < children.length; i++) {
        mountSubtreeInternal(children[i], node, container, null, false);
    }
}

function mountSubtreeInternal(
    node: HostNode,
    parent: HostNode,
    container: RenderContainer,
    beforeChild: HostNode | null | undefined,
    isEnteringRoot: boolean
): void {
    node.parent = parent;
    node.container = container;

    switch (node.kind) {
        case HOST_ENTITY:
            mountEntityNode(node, parent, container, beforeChild, isEnteringRoot);
            break;
        case HOST_COMPONENT:
            mountComponentNode(node, parent, container, isEnteringRoot);
            break;
        case HOST_SCRIPT:
            mountScriptNode(node, parent, container, isEnteringRoot);
            break;
        case HOST_SUBITEM:
            mountSubItemNode(node, parent, container);
            break;
        case HOST_SINGLETON:
            mountSingletonNode(node, parent, container);
            break;
        case HOST_RESOURCE:
            mountResourceNode(node, parent, container);
            break;
    }
}

/**
 * Top-down commit materialization of a HostNode subtree into PlayCanvas.
 */
export function mountSubtree(
    node: HostNode,
    parent: HostNode,
    container: RenderContainer,
    beforeChild?: HostNode | null
): void {
    mountSubtreeInternal(node, parent, container, beforeChild, true);
}

/**
 * Bottom-up teardown of a mounted HostNode subtree.
 */
export function unmountSubtree(node: HostNode, container: RenderContainer): void {
    if (!node.mounted) {
        node.parent = null;
        node.container = null;
        return;
    }

    // Unmount children bottom-up first
    const children = node.children;
    for (let i = children.length - 1; i >= 0; i--) {
        unmountSubtree(children[i], container);
    }

    switch (node.kind) {
        case HOST_ENTITY: {
            const entity = node.target;
            if (entity) {
                if (container.pointer && (node.pointerHandlers !== null || hasPointerHandlers(node.props))) {
                    container.pointer.unregisterEntity(node);
                }

                const pendingIdx = container.pendingActivations.indexOf(node);
                if (pendingIdx !== -1) {
                    container.pendingActivations.splice(pendingIdx, 1);
                }

                node.onUnmount?.(entity, node, container);

                if (node.owned) {
                    if (!isEntityDestroyed(entity, container)) {
                        container.destroyedEntities.add(entity);
                        entity.destroy();
                    }
                } else if (!isEntityDestroyed(entity, container)) {
                    restoreAllDefaults(node);
                }
            }
            break;
        }
        case HOST_COMPONENT: {
            if (!node.orphaned) {
                const entityNode = node.parent?.kind === HOST_ENTITY ? node.parent : findNearestEntityNode(node.parent);
                if (entityNode && entityNode.componentOwners.get(node.system) === node) {
                    entityNode.componentOwners.delete(node.system);
                }
                const entity = entityNode?.target ?? null;
                const alive = entity !== null && !isEntityDestroyed(entity, container);

                if (node.adopted) {
                    if (alive && node.target !== null) {
                        restoreAllDefaults(node);
                    }
                } else if (PHYSICS_SYSTEMS.has(node.system) && container.physics) {
                    container.physics.enqueueRemove(node);
                } else if (alive && (entity.c as unknown as Record<string, unknown>)[node.system]) {
                    entity.removeComponent(node.system);
                }
            }
            break;
        }
        case HOST_SCRIPT: {
            if (!node.orphaned) {
                const entityNode = node.parent?.kind === HOST_ENTITY ? node.parent : findNearestEntityNode(node.parent);
                if (entityNode && entityNode.scriptOwners.get(node.scriptKey) === node) {
                    entityNode.scriptOwners.delete(node.scriptKey);
                }
                const entity = entityNode?.target ?? null;
                const alive = entity !== null && !isEntityDestroyed(entity, container);

                if (alive && entity.script && node.scriptClass) {
                    entity.script.destroy(node.scriptClass as unknown as typeof Script);
                }

                if (entityNode) {
                    entityNode.scriptRefCount = Math.max(0, entityNode.scriptRefCount - 1);
                    if (
                        alive &&
                        entityNode.ownsScriptComponent &&
                        entityNode.scriptRefCount === 0 &&
                        entity.script &&
                        entity.script.scripts.length === 0
                    ) {
                        entity.removeComponent('script');
                        entityNode.ownsScriptComponent = false;
                    }
                }
            }
            break;
        }
        case HOST_SUBITEM: {
            if (
                node.adapter &&
                node.target !== null &&
                node.parent?.target !== null &&
                node.parent?.target !== undefined
            ) {
                node.adapter.detach(node.target, node.parent.target, node);
            }
            break;
        }
        case HOST_SINGLETON: {
            if (!node.orphaned) {
                if (container.singletons.get(node.slot) === node) {
                    container.singletons.delete(node.slot);
                }
                if (node.target !== null) {
                    restoreAllDefaults(node);
                }
            }
            break;
        }
        case HOST_RESOURCE: {
            if (node.detachCleanup) {
                node.detachCleanup();
                node.detachCleanup = null;
                if (node.parent?.kind === HOST_RESOURCE && node.parent.mounted && node.parent.afterUpdate) {
                    node.parent.dirty = true;
                    container.dirtyResources.add(node.parent);
                }
            }
            if (node.untrackDevice) {
                node.untrackDevice();
                node.untrackDevice = null;
            }
            if (node.target !== null) {
                safeDisposeResource(node.target, node.dispose);
            }
            container.dirtyResources.delete(node);
            node.dirty = false;
            break;
        }
    }

    node.target = null;
    node.mounted = false;
    node.parent = null;
    node.container = null;
    container.mutatedInCommit = true;
}

/**
 * Reorders an already-mounted child before `beforeChild` under `parent`.
 */
export function reorderChild(parent: HostNode, child: HostNode, beforeChild: HostNode): void {
    if (child.parent && child.parent !== parent) {
        const oldIdx = child.parent.children.indexOf(child);
        if (oldIdx !== -1) {
            child.parent.children.splice(oldIdx, 1);
        }
    }
    const existingIdx = parent.children.indexOf(child);
    if (existingIdx !== -1) {
        parent.children.splice(existingIdx, 1);
    }
    const beforeIdx = parent.children.indexOf(beforeChild);
    if (beforeIdx !== -1) {
        parent.children.splice(beforeIdx, 0, child);
    } else {
        parent.children.push(child);
    }
    child.parent = parent;

    if (!parent.mounted || !child.mounted) {
        return;
    }

    if (child.kind === HOST_ENTITY && child.owned && child.target && parent.kind === HOST_ENTITY && parent.target) {
        insertEntityIntoParent(child, parent.target, parent, beforeChild);
        if (parent.container) {
            parent.container.mutatedInCommit = true;
        }
        return;
    }

    if (child.kind === HOST_SCRIPT && !child.orphaned && child.scriptClass && child.target) {
        const entityNode = parent.kind === HOST_ENTITY ? parent : findNearestEntityNode(parent);
        if (entityNode?.target?.script) {
            const newScriptIndex = countMountedScriptsBefore(entityNode, child);
            entityNode.target.script.move(child.scriptClass as unknown as typeof Script, newScriptIndex);
            if (parent.container) {
                parent.container.mutatedInCommit = true;
            }
        }
    }
}

/**
 * Moves an already-mounted child to the end of `parent.children`.
 */
export function moveChildToEnd(parent: HostNode, child: HostNode): void {
    if (child.parent && child.parent !== parent) {
        const oldIdx = child.parent.children.indexOf(child);
        if (oldIdx !== -1) {
            child.parent.children.splice(oldIdx, 1);
        }
    }
    const existingIdx = parent.children.indexOf(child);
    if (existingIdx !== -1) {
        parent.children.splice(existingIdx, 1);
    }
    parent.children.push(child);
    child.parent = parent;

    if (!parent.mounted || !child.mounted) {
        return;
    }

    if (child.kind === HOST_ENTITY && child.owned && child.target && parent.kind === HOST_ENTITY && parent.target) {
        insertEntityIntoParent(child, parent.target, parent, null);
        if (parent.container) {
            parent.container.mutatedInCommit = true;
        }
        return;
    }

    if (child.kind === HOST_SCRIPT && !child.orphaned && child.scriptClass && child.target) {
        const entityNode = parent.kind === HOST_ENTITY ? parent : findNearestEntityNode(parent);
        if (entityNode?.target?.script) {
            const newScriptIndex = countMountedScriptsBefore(entityNode, child);
            entityNode.target.script.move(child.scriptClass as unknown as typeof Script, newScriptIndex);
            if (parent.container) {
                parent.container.mutatedInCommit = true;
            }
        }
    }
}

function collectPhysicsDiff(
    prevProps: Record<string, unknown>,
    nextProps: Record<string, unknown>,
    skipEnabled: boolean
): { changedKeys: string[]; removedKeys: string[] } {
    const changedKeys: string[] = [];
    const removedKeys: string[] = [];

    const prevKeys = Object.keys(prevProps);
    for (let i = 0; i < prevKeys.length; i++) {
        const key = prevKeys[i];
        if (key === 'children' || key === 'key' || key === 'ref' || key.startsWith('__')) {
            continue;
        }
        if (skipEnabled && key === 'enabled') {
            continue;
        }
        if (prevProps[key] !== undefined && nextProps[key] === undefined) {
            removedKeys.push(key);
        }
    }

    const nextKeys = Object.keys(nextProps);
    for (let i = 0; i < nextKeys.length; i++) {
        const key = nextKeys[i];
        if (key === 'children' || key === 'key' || key === 'ref' || key.startsWith('__')) {
            continue;
        }
        if (skipEnabled && key === 'enabled') {
            continue;
        }
        if (nextProps[key] !== undefined && !propValuesEqual(prevProps[key], nextProps[key])) {
            changedKeys.push(key);
        }
    }

    return { changedKeys, removedKeys };
}

/**
 * Applies React commit updates to a mounted HostNode.
 */
export function updateNode(
    node: HostNode,
    prevProps: Record<string, unknown>,
    nextProps: Record<string, unknown>
): void {
    node.props = nextProps;
    node.userEnabled = resolveUserEnabled(node, nextProps);

    if (node.kind === HOST_ENTITY) {
        node.onCustomUpdate = nextProps.__onCustomUpdate as EntityNode['onCustomUpdate'];
        node.onUnmount = nextProps.__onUnmount as EntityNode['onUnmount'];
    } else if (node.kind === HOST_RESOURCE) {
        node.afterUpdate =
            typeof nextProps.__afterUpdate === 'function'
                ? (nextProps.__afterUpdate as ResourceNode['afterUpdate'])
                : null;
        node.dispose =
            typeof nextProps.__dispose === 'function' ? (nextProps.__dispose as ResourceNode['dispose']) : null;
    }

    if (!node.mounted || !node.container) {
        return;
    }

    const container = node.container;

    switch (node.kind) {
        case HOST_ENTITY: {
            const entity = node.target;
            if (!entity) {
                return;
            }

            if (container.pointer && hasPointerHandlerDiff(prevProps, nextProps)) {
                const hadHandlers = hasPointerHandlers(prevProps);
                const hasHandlers = hasPointerHandlers(nextProps);
                if (!hadHandlers && hasHandlers) {
                    container.pointer.registerEntity(node);
                } else if (hadHandlers && !hasHandlers) {
                    container.pointer.unregisterEntity(node);
                } else if (hadHandlers && hasHandlers) {
                    container.pointer.updateHandlers(node, prevProps, nextProps);
                }
            }

            let mutated = applyMaskedPropUpdate(node, prevProps, nextProps);
            if (node.onCustomUpdate) {
                const customMutated = node.onCustomUpdate(entity, prevProps, nextProps, node);
                if (customMutated === true) {
                    mutated = true;
                }
            }

            if (mutated) {
                container.mutatedInCommit = true;
            }
            break;
        }
        case HOST_COMPONENT: {
            if (node.orphaned) {
                return;
            }
            if (PHYSICS_SYSTEMS.has(node.system) && container.physics) {
                const { changedKeys, removedKeys } = collectPhysicsDiff(prevProps, nextProps, node.hiddenByActivity);
                if (changedKeys.length > 0 || removedKeys.length > 0) {
                    container.physics.enqueueUpdate(node, changedKeys, removedKeys);
                    container.mutatedInCommit = true;
                }
                return;
            }
            if (!node.target) {
                return;
            }
            const mutated = applyMaskedPropUpdate(node, prevProps, nextProps);
            if (mutated) {
                container.mutatedInCommit = true;
            }
            break;
        }
        case HOST_SCRIPT: {
            const nextScriptClass =
                typeof nextProps.__script === 'function' ? (nextProps.__script as ScriptClassConstructor) : null;
            if (nextScriptClass !== node.scriptClass) {
                const parent = node.parent;
                if (parent) {
                    unmountSubtree(node, container);
                    node.defaults = null;
                    node.mathPool = null;
                    node.scriptClass = nextScriptClass;
                    node.scriptKey = getScriptKey(nextScriptClass);
                    node.orphaned = false;
                    node.props = nextProps;
                    node.userEnabled = nextProps.enabled !== false;
                    mountScriptNode(node, parent, container, true);
                }
                return;
            }
            if (node.orphaned || !node.target) {
                return;
            }
            const mutated = applyMaskedPropUpdate(node, prevProps, nextProps);
            if (mutated) {
                container.mutatedInCommit = true;
            }
            break;
        }
        case HOST_SUBITEM: {
            if (
                !node.adapter ||
                node.target === null ||
                node.parent?.target === null ||
                node.parent?.target === undefined
            ) {
                return;
            }
            if (node.adapter.update) {
                const changed = node.adapter.update(node.target, node.parent.target, prevProps, nextProps, node);
                if (changed !== false) {
                    container.mutatedInCommit = true;
                }
            } else {
                const mutated = applyPropUpdate(node, prevProps, nextProps);
                if (mutated) {
                    container.mutatedInCommit = true;
                }
            }
            break;
        }
        case HOST_SINGLETON: {
            if (node.orphaned || !node.target) {
                return;
            }
            const mutated = applyPropUpdate(node, prevProps, nextProps);
            if (mutated) {
                container.mutatedInCommit = true;
            }
            break;
        }
        case HOST_RESOURCE: {
            if (!node.target) {
                return;
            }
            const nextAttach =
                typeof nextProps.__attach === 'string' || typeof nextProps.__attach === 'function'
                    ? (nextProps.__attach as ResourceNode['attach'])
                    : null;
            let attachChanged = false;
            if (nextAttach !== node.attach) {
                node.detachCleanup?.();
                node.detachCleanup = null;
                node.attach = nextAttach;
                const parentTarget = node.parent?.target;
                if (parentTarget !== null && parentTarget !== undefined) {
                    if (typeof nextAttach === 'function') {
                        const cleanup = nextAttach(parentTarget, node.target, node);
                        node.detachCleanup = typeof cleanup === 'function' ? cleanup : null;
                    } else if (typeof nextAttach === 'string' && typeof parentTarget === 'object') {
                        const parentObj = parentTarget as Record<string, unknown>;
                        const propKey = nextAttach;
                        const prevValue = parentObj[propKey];
                        const resource = node.target;
                        parentObj[propKey] = resource;
                        node.detachCleanup = () => {
                            if (parentObj[propKey] === resource) {
                                parentObj[propKey] = prevValue;
                            }
                        };
                    }
                }
                attachChanged = true;
            }
            const mutated = applyPropUpdate(node, prevProps, nextProps);
            if (mutated || attachChanged) {
                container.mutatedInCommit = true;
                if (mutated && node.afterUpdate) {
                    node.dirty = true;
                    container.dirtyResources.add(node);
                }
            }
            break;
        }
    }
}

/**
 * Hides a HostNode during Commit Mutation Phase (used by <Activity mode="hidden"> / <Suspense>).
 */
export function hideNode(node: HostNode): void {
    node.hiddenByActivity = true;

    if (!node.mounted || !node.target) {
        return;
    }

    switch (node.kind) {
        case HOST_ENTITY:
            node.target.enabled = false;
            break;
        case HOST_COMPONENT:
            if (!node.orphaned) {
                (node.target as { enabled?: boolean }).enabled = false;
            }
            break;
        case HOST_SCRIPT:
            if (!node.orphaned) {
                node.target.enabled = false;
            }
            break;
        case HOST_SINGLETON:
            if (!node.orphaned && node.slot === 'sky') {
                (node.target as { enabled?: boolean }).enabled = false;
            }
            break;
        default:
            return;
    }

    if (node.container) {
        node.container.mutatedInCommit = true;
    }
}

/**
 * Restores visibility of a HostNode when <Activity mode="visible"> or <Suspense> reveals it.
 */
export function unhideNode(node: HostNode, props: Record<string, unknown>): void {
    node.hiddenByActivity = false;
    node.props = props;
    node.userEnabled = resolveUserEnabled(node, props);

    if (!node.mounted || !node.target) {
        return;
    }

    switch (node.kind) {
        case HOST_ENTITY:
            node.target.enabled = node.userEnabled;
            break;
        case HOST_COMPONENT:
            if (!node.orphaned) {
                (node.target as { enabled?: boolean }).enabled = node.userEnabled;
            }
            break;
        case HOST_SCRIPT:
            if (!node.orphaned) {
                node.target.enabled = node.userEnabled;
            }
            break;
        case HOST_SINGLETON:
            if (!node.orphaned && node.slot === 'sky') {
                (node.target as { enabled?: boolean }).enabled = node.userEnabled;
            }
            break;
        default:
            return;
    }

    if (node.container) {
        node.container.mutatedInCommit = true;
    }
}
