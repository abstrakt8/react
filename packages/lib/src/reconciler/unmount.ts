import type { Script } from 'playcanvas';

import { restoreAllDefaults } from '../props/apply.ts';

import { HOST_COMPONENT, HOST_ENTITY, HOST_RESOURCE, HOST_SCRIPT, HOST_SINGLETON, HOST_SUBITEM } from './host-types.ts';
import type { HostNode, RenderContainer } from './host-types.ts';
import {
    PHYSICS_SYSTEMS,
    findNearestEntityNode,
    hasPointerHandlers,
    isEntityDestroyed,
    safeDisposeResource
} from './node.ts';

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
                        if (!container.physics?.deferEntityDestroy?.(entity, container)) {
                            container.destroyedEntities.add(entity);
                            entity.destroy();
                        }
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
