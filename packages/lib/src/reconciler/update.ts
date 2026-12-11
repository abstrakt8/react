import type { Script } from 'playcanvas';

import { applyInitialProps, applyPropUpdate } from '../props/apply.ts';
import { propValuesEqual } from '../props/equality.ts';

import { HOST_COMPONENT, HOST_ENTITY, HOST_RESOURCE, HOST_SCRIPT, HOST_SINGLETON, HOST_SUBITEM } from './host-types.ts';
import type { EntityNode, HostNode, ResourceNode, ScriptClassConstructor } from './host-types.ts';
import { mountScriptNode } from './mount.ts';
import {
    PHYSICS_SYSTEMS,
    countMountedScriptsBefore,
    ensureDefaultEnabled,
    findNearestEntityNode,
    getScriptKey,
    hasPointerHandlerDiff,
    hasPointerHandlers,
    insertEntityIntoParent,
    resolveUserEnabled
} from './node.ts';
import { unmountSubtree } from './unmount.ts';

const SKIP_REMOVE_KEYS = new Set<string>(['remove']);

function applyMaskedPropUpdate(
    node: HostNode,
    prevProps: Record<string, unknown>,
    nextProps: Record<string, unknown>
): boolean {
    const maskEnabled = node.hiddenByActivity && prevProps.enabled !== nextProps.enabled;
    const maskRemove =
        node.kind === HOST_COMPONENT && (prevProps.remove !== undefined || nextProps.remove !== undefined);

    if (maskEnabled) {
        const isAdopted = (node.kind === HOST_ENTITY && !node.owned) || (node.kind === HOST_COMPONENT && node.adopted);
        if (nextProps.enabled === undefined) {
            if (!isAdopted) {
                node.defaults?.delete('enabled');
            }
        } else if (prevProps.enabled === undefined) {
            const defaultVal = isAdopted ? node.userEnabled : true;
            ensureDefaultEnabled(node, defaultVal);
        }
    }

    if (maskEnabled || maskRemove) {
        const maskedPrev = { ...prevProps };
        const maskedNext = { ...nextProps };
        if (maskEnabled) {
            maskedPrev.enabled = undefined;
            maskedNext.enabled = undefined;
        }
        if (maskRemove) {
            maskedPrev.remove = undefined;
            maskedNext.remove = undefined;
        }
        return applyPropUpdate(node, maskedPrev, maskedNext);
    }
    return applyPropUpdate(node, prevProps, nextProps);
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
        if (key === 'children' || key === 'key' || key === 'ref' || key === 'remove' || key.startsWith('__')) {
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
        if (key === 'children' || key === 'key' || key === 'ref' || key === 'remove' || key.startsWith('__')) {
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
            if (node.adopted && node.target) {
                const wasRemoved = prevProps.remove === true;
                const isRemoved = nextProps.remove === true;
                if (wasRemoved !== isRemoved) {
                    if (isRemoved) {
                        node.removedAdopted = true;
                        node.userEnabled = false;
                        (node.target as { enabled?: boolean }).enabled = false;
                    } else {
                        node.removedAdopted = false;
                        node.userEnabled = resolveUserEnabled(node, nextProps);
                        applyInitialProps(node, node.target as object, nextProps, SKIP_REMOVE_KEYS);
                        (node.target as { enabled?: boolean }).enabled = node.hiddenByActivity
                            ? false
                            : node.userEnabled;
                    }
                    container.mutatedInCommit = true;
                    return;
                }
                if (isRemoved) {
                    return;
                }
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
