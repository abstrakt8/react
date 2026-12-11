import { Asset, Quat, Vec3 } from 'playcanvas';
import type { Entity, SpriteComponent, Tags } from 'playcanvas';

import { HOST_COMPONENT, HOST_ENTITY } from '../reconciler/host-types.ts';
import type { HostNode } from '../reconciler/host-types.ts';

import { coerceAssetId, writeCoercedProp } from './math.ts';
import type { PropDescriptor, TargetDescriptor } from './types.ts';

function setEnabledProp(target: Record<string, unknown>, value: unknown, node: HostNode): void {
    const next = Boolean(value);
    node.userEnabled = next;
    if (!node.hiddenByActivity) {
        target.enabled = next;
    }
}

function getEnabledDefault(target: Record<string, unknown>, node: HostNode): boolean {
    // Newly created owned entities and newly attached (non-adopted) components
    // always default to enabled=true even if temporarily disabled during staged mount.
    if (node.kind === HOST_ENTITY && node.owned) {
        return true;
    }
    if (node.kind === HOST_COMPONENT && !node.adopted) {
        return true;
    }
    const raw = target._enabled;
    return typeof raw === 'boolean' ? raw : Boolean(target.enabled ?? true);
}

const ENABLED_PROP: PropDescriptor = {
    priority: 100,
    getDefault: getEnabledDefault,
    set: setEnabledProp,
    reset: setEnabledProp
};

function setEntityPosition(target: Record<string, unknown>, value: unknown): void {
    const entity = target as unknown as Entity;
    if (value instanceof Vec3) {
        entity.setLocalPosition(value.x, value.y, value.z);
        return;
    }
    if (Array.isArray(value)) {
        if (value.length >= 3) {
            entity.setLocalPosition(value[0] as number, value[1] as number, value[2] as number);
        }
        return;
    }
    if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
        const arr = value as unknown as ArrayLike<number>;
        if (arr.length >= 3) {
            entity.setLocalPosition(arr[0], arr[1], arr[2]);
        }
        return;
    }
    if (value !== null && typeof value === 'object') {
        const v = value as { x: number; y: number; z: number };
        entity.setLocalPosition(v.x, v.y, v.z);
    }
}

function setEntityScale(target: Record<string, unknown>, value: unknown): void {
    const entity = target as unknown as Entity;
    if (typeof value === 'number') {
        entity.setLocalScale(value, value, value);
        return;
    }
    if (value instanceof Vec3) {
        entity.setLocalScale(value.x, value.y, value.z);
        return;
    }
    if (Array.isArray(value)) {
        if (value.length >= 3) {
            entity.setLocalScale(value[0] as number, value[1] as number, value[2] as number);
        }
        return;
    }
    if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
        const arr = value as unknown as ArrayLike<number>;
        if (arr.length >= 3) {
            entity.setLocalScale(arr[0], arr[1], arr[2]);
        }
        return;
    }
    if (value !== null && typeof value === 'object') {
        const v = value as { x: number; y: number; z: number };
        entity.setLocalScale(v.x, v.y, v.z);
    }
}

function setEntityRotation(target: Record<string, unknown>, value: unknown): void {
    const entity = target as unknown as Entity;
    if (value instanceof Vec3) {
        entity.setLocalEulerAngles(value.x, value.y, value.z);
        return;
    }
    if (Array.isArray(value)) {
        if (value.length >= 3) {
            entity.setLocalEulerAngles(value[0] as number, value[1] as number, value[2] as number);
        }
        return;
    }
    if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
        const arr = value as unknown as ArrayLike<number>;
        if (arr.length >= 3) {
            entity.setLocalEulerAngles(arr[0], arr[1], arr[2]);
        }
        return;
    }
    if (value !== null && typeof value === 'object') {
        const v = value as { x: number; y: number; z: number };
        entity.setLocalEulerAngles(v.x, v.y, v.z);
    }
}

function setEntityQuaternion(target: Record<string, unknown>, value: unknown): void {
    const entity = target as unknown as Entity;
    if (value instanceof Quat) {
        entity.setLocalRotation(value.x, value.y, value.z, value.w);
        return;
    }
    if (Array.isArray(value)) {
        if (value.length >= 4) {
            entity.setLocalRotation(value[0] as number, value[1] as number, value[2] as number, value[3] as number);
        }
        return;
    }
    if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
        const arr = value as unknown as ArrayLike<number>;
        if (arr.length >= 4) {
            entity.setLocalRotation(arr[0], arr[1], arr[2], arr[3]);
        }
        return;
    }
    if (value !== null && typeof value === 'object') {
        const q = value as { x: number; y: number; z: number; w: number };
        entity.setLocalRotation(q.x, q.y, q.z, q.w);
    }
}

function setEntityTags(target: Record<string, unknown>, value: unknown): void {
    const tags = (target as unknown as Entity).tags as Tags | undefined;
    if (!tags) {
        return;
    }

    const nextList: string[] = typeof value === 'string' ? [value] : Array.isArray(value) ? (value as string[]) : [];

    const currentList = tags.list();

    // Remove tags no longer present
    for (let i = 0; i < currentList.length; i++) {
        const tag = currentList[i];
        if (!nextList.includes(tag)) {
            tags.remove(tag);
        }
    }

    // Add newly requested tags
    for (let i = 0; i < nextList.length; i++) {
        const tag = nextList[i];
        if (!tags.has(tag)) {
            tags.add(tag);
        }
    }
}

function setGSplatUnified(target: Record<string, unknown>, value: unknown, node: HostNode): void {
    const next = Boolean(value);
    if (target.unified === next) {
        return;
    }
    if (node.mounted && Boolean(target.enabled)) {
        target.enabled = false;
        target.unified = next;
        if (!node.hiddenByActivity && node.userEnabled) {
            target.enabled = true;
        }
    } else {
        target.unified = next;
    }
}

function setCollisionType(target: Record<string, unknown>, value: unknown): void {
    target.type = value;
    if (
        value === 'mesh' &&
        target.renderAsset == null &&
        target.asset == null &&
        target.render == null &&
        target.model == null
    ) {
        const entity = target.entity as Entity | undefined;
        const renderAsset = entity?.render?.asset;
        if (renderAsset != null) {
            target.renderAsset = coerceAssetId(renderAsset);
        }
    }
}

function batchCollisionUpdate(target: Record<string, unknown>, fn: () => void): void {
    const comp = target as {
        _initialized?: boolean;
        data?: { initialized?: boolean };
        system?: { recreatePhysicalShapes?: (component: unknown) => void };
    };
    const hadPrivateInit = comp._initialized === true;
    const hadDataInit = comp.data?.initialized === true;

    if (hadPrivateInit) {
        comp._initialized = false;
    }
    if (hadDataInit && comp.data) {
        comp.data.initialized = false;
    }

    try {
        fn();
    } finally {
        if (hadPrivateInit) {
            comp._initialized = true;
        }
        if (hadDataInit && comp.data) {
            comp.data.initialized = true;
        }
        if (hadPrivateInit || hadDataInit) {
            comp.system?.recreatePhysicalShapes?.(comp);
        }
    }
}

function resetLightCookieScale(target: Record<string, unknown>, defaultValue: unknown, node: HostNode): void {
    if (defaultValue == null) {
        // Guard against PlayCanvas throwing when setting cookieScale = null while cookieAngle !== 0.
        if (typeof target.cookieAngle === 'number' && target.cookieAngle !== 0) {
            writeCoercedProp(target, 'cookieScale', [1, 1], 'vec2', 'refInPlace', node);
            return;
        }
        target.cookieScale = null;
        return;
    }
    writeCoercedProp(target, 'cookieScale', defaultValue, 'vec2', 'refInPlace', node);
}

function setRenderMaterialAssets(target: Record<string, unknown>, value: unknown): void {
    if (!Array.isArray(value)) {
        target.materialAssets = value;
        return;
    }
    let hasAssetInstance = false;
    for (let i = 0; i < value.length; i++) {
        if (value[i] instanceof Asset) {
            hasAssetInstance = true;
            break;
        }
    }
    if (!hasAssetInstance) {
        target.materialAssets = value.slice();
        return;
    }
    const ids: unknown[] = [];
    for (let i = 0; i < value.length; i++) {
        const item = value[i];
        ids.push(item instanceof Asset ? item.id : item);
    }
    target.materialAssets = ids;
}

interface SpriteClipLike {
    stop?: () => void;
    _destroy?: () => void;
}

/**
 * Safely removes a SpriteAnimationClip without leaking PlayCanvas's
 * internal `AssetReference` listener (PlayCanvas `removeClip` bug).
 */
export function safeRemoveSpriteClip(component: SpriteComponent, name: string): void {
    const clip = component.clip(name) as SpriteClipLike | null | undefined;
    if (clip) {
        clip.stop?.();
        clip._destroy?.();
        const internal = component as unknown as { _currentClip?: unknown };
        if (internal._currentClip === clip) {
            internal._currentClip = null;
        }
    }
    component.removeClip(name);
}

function getSpriteClipsDefault(target: Record<string, unknown>): Record<string, unknown> {
    const existing = (target as unknown as SpriteComponent).clips;
    return existing ? { ...existing } : {};
}

function setSpriteClips(target: Record<string, unknown>, value: unknown): void {
    const comp = target as unknown as SpriteComponent;
    const nextClips = (value && typeof value === 'object' ? value : {}) as Record<string, Record<string, unknown>>;
    const existing = comp.clips;

    if (existing) {
        const incomingNames = new Set<string>();
        const nextKeys = Object.keys(nextClips);
        for (let i = 0; i < nextKeys.length; i++) {
            const key = nextKeys[i];
            const clip = nextClips[key];
            const clipName = clip && typeof clip.name === 'string' ? clip.name : key;
            incomingNames.add(clipName);
        }

        const existingNames = Object.keys(existing);
        for (let i = 0; i < existingNames.length; i++) {
            const name = existingNames[i];
            if (!incomingNames.has(name)) {
                safeRemoveSpriteClip(comp, name);
            }
        }
    }

    target.clips = nextClips;
}

const ELEMENT_BASE_KEYS: ReadonlySet<string> = new Set<string>([
    'enabled',
    'type',
    'anchor',
    'pivot',
    'margin',
    'left',
    'right',
    'top',
    'bottom',
    'width',
    'height',
    'calculatedWidth',
    'calculatedHeight',
    'drawOrder',
    'layers',
    'useInput',
    'fitMode',
    'batchGroupId'
]);

const STANDARD_MATERIAL_COLOR_PROPS = [
    'ambient',
    'attenuation',
    'diffuse',
    'diffuseTransmissionColor',
    'emissive',
    'sheen',
    'specular'
] as const;

const STANDARD_MATERIAL_VEC2_PROPS = [
    'anisotropyMapOffset',
    'anisotropyMapTiling',
    'aoDetailMapOffset',
    'aoDetailMapTiling',
    'aoMapOffset',
    'aoMapTiling',
    'clearCoatGlossMapOffset',
    'clearCoatGlossMapTiling',
    'clearCoatMapOffset',
    'clearCoatMapTiling',
    'clearCoatNormalMapOffset',
    'clearCoatNormalMapTiling',
    'diffuseDetailMapOffset',
    'diffuseDetailMapTiling',
    'diffuseMapOffset',
    'diffuseMapTiling',
    'diffuseTransmissionColorMapOffset',
    'diffuseTransmissionColorMapTiling',
    'diffuseTransmissionMapOffset',
    'diffuseTransmissionMapTiling',
    'emissiveMapOffset',
    'emissiveMapTiling',
    'glossMapOffset',
    'glossMapTiling',
    'heightMapOffset',
    'heightMapTiling',
    'iridescenceMapOffset',
    'iridescenceMapTiling',
    'iridescenceThicknessMapOffset',
    'iridescenceThicknessMapTiling',
    'lightMapOffset',
    'lightMapTiling',
    'metalnessMapOffset',
    'metalnessMapTiling',
    'msdfMapOffset',
    'msdfMapTiling',
    'normalDetailMapOffset',
    'normalDetailMapTiling',
    'normalMapOffset',
    'normalMapTiling',
    'opacityMapOffset',
    'opacityMapTiling',
    'refractionMapOffset',
    'refractionMapTiling',
    'sheenGlossMapOffset',
    'sheenGlossMapTiling',
    'sheenMapOffset',
    'sheenMapTiling',
    'specularMapOffset',
    'specularMapTiling',
    'specularityFactorMapOffset',
    'specularityFactorMapTiling',
    'thicknessMapOffset',
    'thicknessMapTiling'
] as const;

function buildStandardMaterialProps(): Record<string, PropDescriptor> {
    const props: Record<string, PropDescriptor> = {};
    for (let i = 0; i < STANDARD_MATERIAL_COLOR_PROPS.length; i++) {
        props[STANDARD_MATERIAL_COLOR_PROPS[i]] = {
            priority: 10,
            coercion: 'color',
            strategy: 'copyOnSet'
        };
    }
    for (let i = 0; i < STANDARD_MATERIAL_VEC2_PROPS.length; i++) {
        props[STANDARD_MATERIAL_VEC2_PROPS[i]] = {
            priority: 10,
            coercion: 'vec2',
            strategy: 'copyOnSet'
        };
    }
    return props;
}

export const DESCRIPTORS: Record<string, TargetDescriptor> = {
    entity: {
        mode: 'direct',
        props: {
            name: { priority: 0 },
            position: {
                priority: 5,
                coercion: 'vec3',
                strategy: 'directMethod',
                getDefault: (t) => (t as unknown as Entity).getLocalPosition(),
                set: setEntityPosition,
                reset: setEntityPosition
            },
            scale: {
                priority: 5,
                coercion: 'scale',
                strategy: 'directMethod',
                getDefault: (t) => (t as unknown as Entity).getLocalScale(),
                set: setEntityScale,
                reset: setEntityScale
            },
            rotation: {
                priority: 5,
                coercion: 'vec3',
                strategy: 'directMethod',
                getDefault: (t) => (t as unknown as Entity).getLocalEulerAngles(),
                set: setEntityRotation,
                reset: setEntityRotation
            },
            quaternion: {
                priority: 5,
                coercion: 'quat',
                strategy: 'directMethod',
                getDefault: (t) => (t as unknown as Entity).getLocalRotation(),
                set: setEntityQuaternion,
                reset: setEntityQuaternion
            },
            tags: {
                priority: 10,
                coercion: 'tags',
                getDefault: (t) => (t as unknown as Entity).tags.list(),
                set: setEntityTags,
                reset: setEntityTags
            },
            enabled: ENABLED_PROP
        }
    },

    element: {
        mode: 'staged',
        creationKeys: ['type'],
        subtypeKey: 'type',
        baseKeys: ELEMENT_BASE_KEYS,
        props: {
            type: { priority: 0 },
            anchor: { priority: 1, coercion: 'vec4', strategy: 'copyOnSet' },
            pivot: { priority: 2, coercion: 'vec2', strategy: 'copyOnSet' },
            autoWidth: { priority: 3 },
            autoHeight: { priority: 3 },
            margin: { priority: 4, coercion: 'vec4', strategy: 'copyOnSet' },
            left: { priority: 4 },
            right: { priority: 4 },
            top: { priority: 4 },
            bottom: { priority: 4 },
            width: { priority: 5 },
            height: { priority: 5 },
            fontSize: { priority: 6 },
            lineHeight: { priority: 7 },
            color: { priority: 10, coercion: 'color', strategy: 'copyOnSet' },
            outlineColor: { priority: 10, coercion: 'color', strategy: 'copyOnSet' },
            shadowColor: { priority: 10, coercion: 'color', strategy: 'copyOnSet' },
            alignment: { priority: 10, coercion: 'vec2', strategy: 'copyOnSet' },
            shadowOffset: { priority: 10, coercion: 'vec2', strategy: 'copyOnSet' },
            rect: { priority: 10, coercion: 'vec4', strategy: 'copyOnSet' },
            fontAsset: { priority: 10, coercion: 'assetId' },
            textureAsset: { priority: 10, coercion: 'assetId' },
            spriteAsset: { priority: 10, coercion: 'assetId' },
            materialAsset: { priority: 10, coercion: 'assetId' },
            enabled: ENABLED_PROP
        }
    },

    collision: {
        mode: 'atomic',
        batchUpdate: batchCollisionUpdate,
        props: {
            type: { priority: 0, set: setCollisionType },
            halfExtents: { priority: 5, coercion: 'vec3', strategy: 'refInPlace' },
            linearOffset: { priority: 5, coercion: 'vec3', strategy: 'refInPlace' },
            angularOffset: { priority: 5, coercion: 'quat', strategy: 'refInPlace' },
            radius: { priority: 5 },
            height: { priority: 5 },
            axis: { priority: 5 },
            asset: { priority: 5, coercion: 'assetId' },
            renderAsset: { priority: 5, coercion: 'assetId' },
            enabled: ENABLED_PROP
        }
    },

    gsplat: {
        mode: 'staged',
        props: {
            unified: {
                priority: 0,
                set: setGSplatUnified,
                reset: setGSplatUnified
            },
            material: { priority: 5 },
            highQualitySH: { priority: 5 },
            castShadows: { priority: 5 },
            layers: { priority: 5 },
            asset: { priority: 10, coercion: 'assetId' },
            resource: { priority: 10 },
            enabled: ENABLED_PROP
        }
    },

    sound: {
        mode: 'staged',
        props: {
            positional: {
                priority: 5,
                set: (target, value) => {
                    const next = Boolean(value);
                    if (target.positional !== next) {
                        target.positional = next;
                    }
                }
            },
            volume: { priority: 5 },
            pitch: { priority: 5 },
            distanceModel: { priority: 5 },
            refDistance: { priority: 5 },
            maxDistance: { priority: 5 },
            rollOffFactor: { priority: 5 },
            enabled: ENABLED_PROP
        }
    },

    screen: {
        mode: 'staged',
        props: {
            screenSpace: { priority: 0 },
            scaleMode: { priority: 1 },
            scaleBlend: { priority: 2 },
            referenceResolution: { priority: 2, coercion: 'vec2', strategy: 'copyOnSet' },
            resolution: { priority: 2, coercion: 'vec2', strategy: 'copyOnSet' },
            enabled: ENABLED_PROP
        }
    },

    render: {
        mode: 'staged',
        props: {
            material: { priority: 0 },
            materialAssets: { priority: 0, set: setRenderMaterialAssets, reset: setRenderMaterialAssets },
            type: { priority: 5 },
            asset: { priority: 5, coercion: 'assetId' },
            meshInstances: { priority: 5 },
            castShadows: { priority: 10 },
            receiveShadows: { priority: 10 },
            lightmapped: { priority: 10 },
            renderStyle: { priority: 10 },
            layers: { priority: 10 },
            enabled: ENABLED_PROP
        }
    },

    rigidbody: {
        mode: 'staged',
        props: {
            type: { priority: 0 },
            mass: { priority: 5 },
            linearDamping: { priority: 5 },
            angularDamping: { priority: 5 },
            friction: { priority: 5 },
            restitution: { priority: 5 },
            rollingFriction: { priority: 5 },
            gravityScale: { priority: 5 },
            linearFactor: { priority: 5, coercion: 'vec3', strategy: 'copyOnSet' },
            angularFactor: { priority: 5, coercion: 'vec3', strategy: 'copyOnSet' },
            linearVelocity: { priority: 5, coercion: 'vec3', strategy: 'copyOnSet' },
            angularVelocity: { priority: 5, coercion: 'vec3', strategy: 'copyOnSet' },
            enabled: ENABLED_PROP
        }
    },

    light: {
        mode: 'staged',
        creationKeys: ['type'],
        props: {
            type: { priority: 0 },
            color: { priority: 5, coercion: 'color', strategy: 'refInPlace' },
            cookieScale: {
                priority: 5,
                coercion: 'vec2',
                strategy: 'refInPlace',
                reset: resetLightCookieScale
            },
            cookieOffset: { priority: 5, coercion: 'vec2', strategy: 'refPingPong' },
            cookieAsset: { priority: 5, coercion: 'assetId' },
            cookieAngle: { priority: 6 },
            enabled: ENABLED_PROP
        }
    },

    camera: {
        mode: 'staged',
        props: {
            clearColor: { priority: 5, coercion: 'color', strategy: 'copyOnSet' },
            rect: { priority: 5, coercion: 'vec4', strategy: 'copyOnSet' },
            scissorRect: { priority: 5, coercion: 'vec4', strategy: 'copyOnSet' },
            projectionOffset: { priority: 5, coercion: 'vec2', strategy: 'copyOnSet' },
            enabled: ENABLED_PROP
        }
    },

    joint: {
        mode: 'staged',
        props: {
            type: { priority: 0 },
            enableCollision: { priority: 5 },
            breakImpulse: { priority: 5 },
            enableLimits: { priority: 5 },
            limits: { priority: 5, coercion: 'vec2', strategy: 'copyOnSet' },
            motorSpeed: { priority: 5 },
            maxMotorForce: { priority: 5 },
            swingLimitY: { priority: 5 },
            swingLimitZ: { priority: 5 },
            twistLimit: { priority: 5 },
            linearMotionX: { priority: 5 },
            linearMotionY: { priority: 5 },
            linearMotionZ: { priority: 5 },
            linearLimitsX: { priority: 5, coercion: 'vec2', strategy: 'copyOnSet' },
            linearLimitsY: { priority: 5, coercion: 'vec2', strategy: 'copyOnSet' },
            linearLimitsZ: { priority: 5, coercion: 'vec2', strategy: 'copyOnSet' },
            linearStiffness: { priority: 5, coercion: 'vec3', strategy: 'copyOnSet' },
            linearDamping: { priority: 5, coercion: 'vec3', strategy: 'copyOnSet' },
            linearEquilibrium: { priority: 5, coercion: 'vec3', strategy: 'copyOnSet' },
            angularMotionX: { priority: 5 },
            angularMotionY: { priority: 5 },
            angularMotionZ: { priority: 5 },
            angularLimitsX: { priority: 5, coercion: 'vec2', strategy: 'copyOnSet' },
            angularLimitsY: { priority: 5, coercion: 'vec2', strategy: 'copyOnSet' },
            angularLimitsZ: { priority: 5, coercion: 'vec2', strategy: 'copyOnSet' },
            angularStiffness: { priority: 5, coercion: 'vec3', strategy: 'copyOnSet' },
            angularDamping: { priority: 5, coercion: 'vec3', strategy: 'copyOnSet' },
            angularEquilibrium: { priority: 5, coercion: 'vec3', strategy: 'copyOnSet' },
            entityA: { priority: 10 },
            entityB: { priority: 10 },
            enabled: ENABLED_PROP
        }
    },

    sprite: {
        mode: 'staged',
        props: {
            type: { priority: 0 },
            color: { priority: 5, coercion: 'color', strategy: 'copyOnSet' },
            spriteAsset: { priority: 5, coercion: 'assetId' },
            layers: { priority: 5 },
            clips: { priority: 6, set: setSpriteClips, reset: setSpriteClips, getDefault: getSpriteClipsDefault },
            enabled: ENABLED_PROP
        }
    },

    anim: {
        mode: 'staged',
        props: {
            rootBone: { priority: 0 },
            // Pass Asset | number | null directly so PlayCanvas auto-adds unregistered Asset instances
            stateGraphAsset: { priority: 5 },
            stateGraph: {
                priority: 5,
                set(target, value) {
                    const comp = target as {
                        loadStateGraph?: (graph: unknown) => void;
                        removeStateGraph?: () => void;
                    };
                    if (value != null && typeof comp.loadStateGraph === 'function') {
                        comp.loadStateGraph(value);
                    } else if (value == null && typeof comp.removeStateGraph === 'function') {
                        comp.removeStateGraph();
                    } else {
                        target.stateGraph = value;
                    }
                }
            },
            enabled: ENABLED_PROP
        }
    },

    scene: {
        mode: 'direct',
        props: {
            ambientLight: { priority: 5, coercion: 'color', strategy: 'copyOnSet' },
            skyboxRotation: { priority: 5, coercion: 'quat', strategy: 'copyOnSet' }
        }
    },

    sky: {
        mode: 'direct',
        props: {
            type: { priority: 0 },
            center: { priority: 5, coercion: 'vec3', strategy: 'copyOnSet' },
            enabled: ENABLED_PROP
        }
    },

    fog: {
        mode: 'direct',
        props: {
            type: { priority: 0 },
            color: { priority: 5, coercion: 'color', strategy: 'copyOnSet' }
        }
    },

    particlesystem: {
        mode: 'atomic',
        props: {
            emitterExtents: { priority: 5, coercion: 'vec3', strategy: 'refInPlace' },
            emitterExtentsInner: { priority: 5, coercion: 'vec3', strategy: 'refInPlace' },
            particleNormal: { priority: 5, coercion: 'vec3', strategy: 'refInPlace' },
            wrapBounds: { priority: 5, coercion: 'vec3', strategy: 'refInPlace' },
            meshAsset: { priority: 5, coercion: 'assetId' },
            colorMapAsset: { priority: 5, coercion: 'assetId' },
            normalMapAsset: { priority: 5, coercion: 'assetId' },
            renderAsset: { priority: 5, coercion: 'assetId' },
            enabled: ENABLED_PROP
        }
    },

    button: {
        mode: 'staged',
        props: {
            hoverTint: { priority: 5, coercion: 'color', strategy: 'refPingPong' },
            pressedTint: { priority: 5, coercion: 'color', strategy: 'refPingPong' },
            inactiveTint: { priority: 5, coercion: 'color', strategy: 'refPingPong' },
            hitPadding: { priority: 5, coercion: 'vec4', strategy: 'refPingPong' },
            hoverSpriteAsset: { priority: 5, coercion: 'assetId' },
            pressedSpriteAsset: { priority: 5, coercion: 'assetId' },
            inactiveSpriteAsset: { priority: 5, coercion: 'assetId' },
            enabled: ENABLED_PROP
        }
    },

    layoutgroup: {
        mode: 'staged',
        props: {
            alignment: { priority: 5, coercion: 'vec2', strategy: 'copyOnSet' },
            padding: { priority: 5, coercion: 'vec4', strategy: 'copyOnSet' },
            spacing: { priority: 5, coercion: 'vec2', strategy: 'copyOnSet' },
            enabled: ENABLED_PROP
        }
    },

    scrollview: {
        mode: 'staged',
        props: {
            mouseWheelSensitivity: { priority: 5, coercion: 'vec2', strategy: 'refInPlace' },
            scroll: { priority: 5, coercion: 'vec2', strategy: 'copyOnSet' },
            viewportEntity: { priority: 10 },
            contentEntity: { priority: 10 },
            horizontalScrollbarEntity: { priority: 10 },
            verticalScrollbarEntity: { priority: 10 },
            enabled: ENABLED_PROP
        }
    },

    standardmaterial: {
        mode: 'direct',
        props: buildStandardMaterialProps()
    },

    shadermaterial: {
        mode: 'direct',
        props: {
            shaderDesc: {
                priority: 5,
                equals: function shallowShaderDescEqual(a: unknown, b: unknown): boolean {
                    if (a === b) return true;
                    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
                    const recA = a as Record<string, unknown>;
                    const recB = b as Record<string, unknown>;
                    const keysA = Object.keys(recA);
                    const keysB = Object.keys(recB);
                    if (keysA.length !== keysB.length) return false;
                    for (let i = 0; i < keysA.length; i++) {
                        const k = keysA[i];
                        if (!Object.prototype.hasOwnProperty.call(recB, k)) return false;
                        const va = recA[k];
                        const vb = recB[k];
                        if (va !== vb) {
                            if (va && vb && typeof va === 'object' && typeof vb === 'object' && !Array.isArray(va)) {
                                if (!shallowShaderDescEqual(va, vb)) return false;
                            } else {
                                return false;
                            }
                        }
                    }
                    return true;
                }
            },
            blendType: { priority: 10 },
            cull: { priority: 10 },
            depthWrite: { priority: 10 },
            depthTest: { priority: 10 }
        }
    }
};

export function getDescriptor(key: string): TargetDescriptor | undefined {
    return Object.prototype.hasOwnProperty.call(DESCRIPTORS, key) ? DESCRIPTORS[key] : undefined;
}
