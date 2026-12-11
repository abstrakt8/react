import { Asset, ShaderMaterial as PcShaderMaterial, StandardMaterial as PcStandardMaterial } from 'playcanvas';
import type * as pc from 'playcanvas';
import { createElement, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode, Ref } from 'react';

import { useApp, useInvalidate } from '../hooks/index.ts';
import { applyInitialProps, applyPropUpdate } from '../props/apply.ts';
import { HOST_RESOURCE } from '../reconciler/host-types.ts';
import type { ResourceNode } from '../reconciler/host-types.ts';
import { getDeviceTracker } from '../runtime/device-tracker.ts';
import type { IsAny, PlayCanvasWritableProps, Prettify, TextureInput } from '../types/props.ts';

import type { ResourceAttach } from './factory.ts';

type MaterialInternalKeys =
    'id' | 'variants' | 'defines' | 'parameters' | 'chunks' | 'shader' | 'userAttributes' | 'shaderOptBuilder';

type WithTextureInputs<T> = {
    [K in keyof T]: IsAny<T[K]> extends true
        ? T[K]
        : [NonNullable<T[K]>] extends [never]
          ? T[K]
          : [NonNullable<T[K]>] extends [pc.Texture]
            ? TextureInput | Extract<T[K], undefined>
            : T[K];
};

type StandardMaterialWritableProps = WithTextureInputs<
    PlayCanvasWritableProps<pc.StandardMaterial, MaterialInternalKeys>
> & {
    onUpdateShader?: pc.StandardMaterial['onUpdateShader'];
    msdfMap?: TextureInput;
};

type ShaderMaterialWritableProps = PlayCanvasWritableProps<pc.ShaderMaterial, MaterialInternalKeys>;

export type StandardMaterialProps = Prettify<
    StandardMaterialWritableProps & {
        attach?: ResourceAttach<unknown, pc.StandardMaterial>;
        ref?: Ref<pc.StandardMaterial>;
        children?: ReactNode;
    }
>;

export type ShaderMaterialProps = Prettify<
    ShaderMaterialWritableProps & {
        attach?: ResourceAttach<unknown, pc.ShaderMaterial>;
        ref?: Ref<pc.ShaderMaterial>;
        children?: ReactNode;
    }
>;

export type UseMaterialProps = Prettify<StandardMaterialWritableProps>;
export type UseShaderMaterialProps = Prettify<ShaderMaterialWritableProps>;

const STANDARD_MATERIAL_TEXTURE_SLOTS: ReadonlySet<string> = new Set([
    'anisotropyMap',
    'aoDetailMap',
    'aoMap',
    'clearCoatGlossMap',
    'clearCoatMap',
    'clearCoatNormalMap',
    'cubeMap',
    'diffuseDetailMap',
    'diffuseMap',
    'diffuseTransmissionColorMap',
    'diffuseTransmissionMap',
    'emissiveMap',
    'envAtlas',
    'glossMap',
    'heightMap',
    'iridescenceMap',
    'iridescenceThicknessMap',
    'lightMap',
    'metalnessMap',
    'msdfMap',
    'normalDetailMap',
    'normalMap',
    'opacityMap',
    'planarReflectionMap',
    'refractionMap',
    'sheenGlossMap',
    'sheenMap',
    'specularMap',
    'specularityFactorMap',
    'sphereMap',
    'thicknessMap'
]);

const EMPTY_PROPS: Record<string, unknown> = Object.freeze({});

function unwrapTextureSlot(value: unknown): unknown {
    if (value instanceof Asset) {
        return (value.resource as pc.Texture | null | undefined) ?? null;
    }
    return value;
}

/**
 * Shared prop normalizer for both `<StandardMaterial>` and `useMaterial`:
 * - Unwraps `pc.Asset` texture slots (`Asset | Texture | null` -> `Texture | null`).
 * - Defaults `useMetalness = true` when `metalness` or `metalnessMap` is supplied
 *   and `useMetalness` was not explicitly specified (respecting `useMetalness={false}`).
 */
function normalizeStandardMaterialProps(rawProps: Record<string, unknown>): Record<string, unknown> {
    const normalized: Record<string, unknown> = {};
    let hasMetalnessProp = false;
    let hasExplicitUseMetalness = false;

    for (const key in rawProps) {
        const value = rawProps[key];
        if (value === undefined) {
            continue;
        }
        if (key === 'useMetalness') {
            hasExplicitUseMetalness = true;
            normalized[key] = value;
            continue;
        }
        if (key === 'metalness') {
            hasMetalnessProp = true;
            normalized[key] = value;
            continue;
        }
        if (STANDARD_MATERIAL_TEXTURE_SLOTS.has(key)) {
            const unwrapped = unwrapTextureSlot(value);
            if (key === 'metalnessMap' && unwrapped !== null) {
                hasMetalnessProp = true;
            }
            normalized[key] = unwrapped;
            continue;
        }
        normalized[key] = value;
    }

    if (hasMetalnessProp && !hasExplicitUseMetalness) {
        normalized.useMetalness = true;
    }

    return normalized;
}

function constructStandardMaterial(): PcStandardMaterial {
    return new PcStandardMaterial();
}

function constructShaderMaterial(): PcShaderMaterial {
    return new PcShaderMaterial();
}

function updateMaterial(material: pc.Material): void {
    material.update();
}

function disposeMaterial(material: pc.Material): void {
    material.destroy();
}

/**
 * Declarative PlayCanvas `StandardMaterial` backed by `pc-resource`.
 * Defaults to `attach="material"`, supports nested resource children (e.g.
 * `<Resource attach="diffuseMap" ... />`), unwraps `Asset` texture slots,
 * batches `material.update()` per commit, and disposes safely on unmount or
 * `graphicsDevice` teardown.
 */
export function StandardMaterial({ attach, ref, children, ...props }: StandardMaterialProps) {
    const normalized = normalizeStandardMaterialProps(props);
    return createElement(
        HOST_RESOURCE as never,
        {
            ...normalized,
            __descriptorKey: 'standardmaterial',
            __construct: constructStandardMaterial,
            __dispose: disposeMaterial,
            __afterUpdate: updateMaterial,
            __attach: attach ?? 'material',
            ref
        } as never,
        children
    );
}

/**
 * Declarative PlayCanvas `ShaderMaterial` backed by `pc-resource`.
 * Defaults to `attach="material"`, supports all base `Material` render-state
 * props, batches `material.update()` per commit, and disposes safely on unmount
 * or `graphicsDevice` teardown.
 */
export function ShaderMaterial({ attach, ref, children, ...props }: ShaderMaterialProps) {
    return createElement(
        HOST_RESOURCE as never,
        {
            ...props,
            __descriptorKey: 'shadermaterial',
            __construct: constructShaderMaterial,
            __dispose: disposeMaterial,
            __afterUpdate: updateMaterial,
            __attach: attach ?? 'material',
            ref
        } as never,
        children
    );
}

interface HookMaterialState<T extends pc.Material> {
    material: T;
    node: ResourceNode;
    initialized: boolean;
    prevProps: Record<string, unknown>;
    tracker: ReturnType<typeof getDeviceTracker> | null;
    untrack: (() => void) | null;
    pendingDispose: boolean;
    disposed: boolean;
}

function createSyntheticResourceNode(descriptorKey: string, target: pc.Material): ResourceNode {
    return {
        kind: HOST_RESOURCE,
        descriptorKey,
        target,
        parent: null,
        children: [],
        props: EMPTY_PROPS,
        mounted: true,
        container: null,
        defaults: null,
        mathPool: null,
        hiddenByActivity: false,
        userEnabled: true,
        construct: null,
        dispose: null,
        afterUpdate: null,
        attach: null,
        detachCleanup: null,
        untrackDevice: null,
        dirty: false
    };
}

function useMaterialResource<T extends PcStandardMaterial | PcShaderMaterial>(
    descriptorKey: 'standardmaterial' | 'shadermaterial',
    createMaterial: () => T,
    normalizedProps: Record<string, unknown>
): T {
    const app = useApp();
    const invalidate = useInvalidate();
    const [material, setMaterial] = useState<T>(createMaterial);
    const stateRef = useRef<HookMaterialState<T> | null>(null);

    // Lifecycle, app-change re-tracking, StrictMode deferred disposal, and <Activity> recovery
    useLayoutEffect(() => {
        const tracker = getDeviceTracker(app);
        let state = stateRef.current;
        if (state !== null && state.material === material && state.disposed) {
            // Material was disposed while hidden under <Activity mode="hidden">; allocate a fresh live instance.
            setMaterial(createMaterial);
            return;
        }
        if (state === null || state.material !== material) {
            state = {
                material,
                node: createSyntheticResourceNode(descriptorKey, material),
                initialized: false,
                prevProps: EMPTY_PROPS,
                tracker: null,
                untrack: null,
                pendingDispose: false,
                disposed: false
            };
            stateRef.current = state;
        }

        // Cancel any deferred disposal queued by React 19 StrictMode simulated unmount
        state.pendingDispose = false;

        if (state.tracker !== tracker && !state.disposed) {
            state.untrack?.();
            state.tracker = tracker;
            state.untrack = tracker.track(material);
        }

        const currentState = state;
        return () => {
            currentState.pendingDispose = true;
            queueMicrotask(() => {
                if (!currentState.pendingDispose || currentState.disposed) {
                    return;
                }
                currentState.disposed = true;
                const untrack = currentState.untrack;
                currentState.untrack = null;
                currentState.tracker = null;
                untrack?.();
                currentState.material.destroy();
            });
        };
    }, [app, createMaterial, descriptorKey, material]);

    // Shared prop diffing & single batched material.update() per commit
    useLayoutEffect(() => {
        const state = stateRef.current;
        if (state === null || state.disposed || state.material !== material) {
            return;
        }
        if (!state.initialized) {
            state.initialized = true;
            state.prevProps = normalizedProps;
            applyInitialProps(state.node, material, normalizedProps);
            material.update();
            invalidate(1);
            return;
        }
        const mutated = applyPropUpdate(state.node, state.prevProps, normalizedProps);
        state.prevProps = normalizedProps;
        if (mutated) {
            material.update();
            invalidate(1);
        }
    });

    return material;
}

/**
 * Creates a reusable `StandardMaterial` instance for sharing across multiple
 * entities. Shares the exact same prop coercion, `Asset` texture unwrapping,
 * `useMetalness` defaulting, and `DeviceResourceTracker` safety as
 * `<StandardMaterial>`, with StrictMode-safe deferred disposal.
 */
export function useMaterial(props?: UseMaterialProps): PcStandardMaterial {
    const normalized = props ? normalizeStandardMaterialProps(props as Record<string, unknown>) : EMPTY_PROPS;
    return useMaterialResource('standardmaterial', constructStandardMaterial, normalized);
}

/**
 * Creates a reusable `ShaderMaterial` instance for sharing across multiple
 * entities. Shares the exact same prop engine and `DeviceResourceTracker`
 * safety as `<ShaderMaterial>`, with StrictMode-safe deferred disposal.
 */
export function useShaderMaterial(props?: UseShaderMaterialProps): PcShaderMaterial {
    const normalized = props ? (props as Record<string, unknown>) : EMPTY_PROPS;
    return useMaterialResource('shadermaterial', constructShaderMaterial, normalized);
}
