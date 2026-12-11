import type { Entity } from 'playcanvas';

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

export const PHYSICS_SYSTEMS: ReadonlySet<string> = new Set(['collision', 'rigidbody', 'joint']);
export const SKIP_ENABLED_KEYS: ReadonlySet<string> = new Set(['enabled']);

const disposedResources = new WeakSet<object>();
const anonScriptIds = new WeakMap<ScriptClassConstructor, string>();
let nextAnonScriptId = 1;

export function isEntityDestroyed(entity: Entity, container: RenderContainer): boolean {
    if (container.destroyedEntities.has(entity)) {
        return true;
    }
    const internal = entity as unknown as { _destroyed?: boolean; _destroying?: boolean };
    return internal._destroyed === true || internal._destroying === true;
}

export function getScriptKey(scriptClass: ScriptClassConstructor | null): string {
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

export function findNearestEntityNode(node: HostNode | null): EntityNode | null {
    let cur: HostNode | null = node;
    while (cur !== null) {
        if (cur.kind === HOST_ENTITY) {
            return cur;
        }
        cur = cur.parent;
    }
    return null;
}

export function hasPointerHandlers(props: Record<string, unknown>): boolean {
    for (const key of POINTER_EVENT_KEYS) {
        if (typeof props[key] === 'function') {
            return true;
        }
    }
    return false;
}

export function hasPointerHandlerDiff(prevProps: Record<string, unknown>, nextProps: Record<string, unknown>): boolean {
    for (const key of POINTER_EVENT_KEYS) {
        if (prevProps[key] !== nextProps[key]) {
            return true;
        }
    }
    return false;
}

export function readAuthoredEnabled(target: unknown): boolean {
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

export function resolveUserEnabled(node: HostNode, props: Record<string, unknown>): boolean {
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

export function ensureDefaultEnabled(node: HostNode, value = true): void {
    if (!node.defaults) {
        node.defaults = new Map();
    }
    if (!node.defaults.has('enabled')) {
        node.defaults.set('enabled', value);
    }
}

export function safeDisposeResource(resource: unknown, disposeFn: ((target: unknown) => void) | null): void {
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

export function countMountedScriptsBefore(entityNode: EntityNode, targetChild: ScriptNode): number {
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
