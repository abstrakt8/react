import type { ComponentSystem } from 'playcanvas';

import type { HostNode } from '../reconciler/host-types.ts';

export type MathWriteStrategy = 'directMethod' | 'copyOnSet' | 'refInPlace' | 'refPingPong';

export type PropCoercion =
    'color' | 'vec2' | 'vec3' | 'vec4' | 'quat' | 'mat4' | 'scale' | 'assetId' | 'tags' | 'custom';

export interface PropDescriptor {
    /** Lower priority runs first. Default is 50; `enabled` is 100. */
    priority?: number;
    coercion?: PropCoercion;
    strategy?: MathWriteStrategy;
    /** Custom equality comparator (e.g. shallow plain-object equality for `ShaderMaterial.shaderDesc`) */
    equals?: (a: unknown, b: unknown) => boolean;
    /** Custom setter (for direct methods, tags diff, special ordering, etc.) */
    set?: (target: Record<string, unknown>, value: unknown, node: HostNode) => void;
    /** Custom resetter when prop transitions to undefined */
    reset?: (target: Record<string, unknown>, defaultValue: unknown, node: HostNode) => void;
    /** Custom default reader when target[key] getter is unsuitable (e.g. Entity.enabled) */
    getDefault?: (target: Record<string, unknown>, node: HostNode) => unknown;
}

export interface TargetDescriptor {
    mode?: 'direct' | 'staged' | 'atomic';
    /** Keys passed into entity.addComponent(type, initData) even in staged mode */
    creationKeys?: readonly string[];
    /** Prop key whose change recreates engine sub-objects (e.g. Element.type) */
    subtypeKey?: string;
    /** Keys preserved across subtypeKey transitions */
    baseKeys?: ReadonlySet<string>;
    /** Optional batch wrapper for multi-prop updates (e.g. Collision recreatePhysicalShapes) */
    batchUpdate?: (target: Record<string, unknown>, fn: () => void, node: HostNode) => void;
    props?: Record<string, PropDescriptor>;
}

export interface PreparedComponentData {
    initData: Record<string, unknown>;
    consumedKeys: Set<string>;
    isAtomic: boolean;
}

export type ApplyInitialPropsFn = (
    node: HostNode,
    target: object,
    props: Record<string, unknown>,
    skipKeys?: ReadonlySet<string>
) => void;

export type ApplyPropUpdateFn = (
    node: HostNode,
    prevProps: Record<string, unknown>,
    nextProps: Record<string, unknown>
) => boolean;

export type RestoreAllDefaultsFn = (node: HostNode) => void;

export type PrepareInitialComponentDataFn = (system: string, props: Record<string, unknown>) => PreparedComponentData;

export type SeedAtomicDefaultsFn = (node: HostNode, system: ComponentSystem, writtenKeys: Iterable<string>) => void;
