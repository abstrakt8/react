import { AnimComponent, AnimComponentLayer, AnimTrack, Asset, SoundComponent, SpriteComponent } from 'playcanvas';
import type * as pc from 'playcanvas';
import { createElement } from 'react';
import type { ReactNode, Ref } from 'react';

import { safeRemoveSpriteClip } from '../props/descriptors.ts';
import { IS_DEV, warnOnce } from '../props/env.ts';
import { propValuesEqual } from '../props/equality.ts';
import { coerceAssetId } from '../props/math.ts';
import { HOST_SUBITEM } from '../reconciler/host-types.ts';
import type { SubItemAdapter, SubItemNode } from '../reconciler/host-types.ts';
import type { AssetInput } from '../types/props.ts';

import { createComponent } from './factory.ts';

// ---------------------------------------------------------------------------
// Standard tree-shakeable ECS components
// ---------------------------------------------------------------------------

export const Camera = /* @__PURE__ */ createComponent('camera');
export const Light = /* @__PURE__ */ createComponent('light');
export const Render = /* @__PURE__ */ createComponent('render');
export const GSplat = /* @__PURE__ */ createComponent('gsplat');
export const AudioListener = /* @__PURE__ */ createComponent('audiolistener');
export const ParticleSystem = /* @__PURE__ */ createComponent('particlesystem');
export const RigidBody = /* @__PURE__ */ createComponent('rigidbody');
export const Collision = /* @__PURE__ */ createComponent('collision');
export const Joint = /* @__PURE__ */ createComponent('joint');
export const Screen = /* @__PURE__ */ createComponent('screen');
export const Element = /* @__PURE__ */ createComponent('element');
export const Button = /* @__PURE__ */ createComponent('button');
export const LayoutGroup = /* @__PURE__ */ createComponent('layoutgroup');
export const LayoutChild = /* @__PURE__ */ createComponent('layoutchild');
export const ScrollView = /* @__PURE__ */ createComponent('scrollview');
export const Scrollbar = /* @__PURE__ */ createComponent('scrollbar');

// ---------------------------------------------------------------------------
// Sound & Sound.Slot
// ---------------------------------------------------------------------------

export interface SoundSlotProps {
    name: string;
    asset?: AssetInput;
    autoPlay?: boolean;
    loop?: boolean;
    overlap?: boolean;
    pitch?: number;
    startTime?: number;
    duration?: number | null;
    volume?: number;
    ref?: Ref<pc.SoundSlot>;
}

function attachSoundSlot(parent: unknown, props: Record<string, unknown>): pc.SoundSlot | null {
    if (!(parent instanceof SoundComponent)) {
        if (IS_DEV) {
            warnOnce(
                'subitem:sound-slot:parent',
                '@playcanvas/react: <Sound.Slot> must be rendered as a child of <Sound>.'
            );
        }
        return null;
    }

    const name = typeof props.name === 'string' && props.name.length > 0 ? props.name : 'Untitled';
    if (parent.slot(name)) {
        if (IS_DEV) {
            warnOnce(
                `subitem:sound-slot:duplicate:${name}`,
                `@playcanvas/react: Duplicate <Sound.Slot name="${name}"> on entity "${parent.entity.name}".`
            );
        }
        return null;
    }

    const options: {
        asset?: number;
        autoPlay?: boolean;
        loop?: boolean;
        overlap?: boolean;
        pitch?: number;
        startTime?: number;
        duration?: number;
        volume?: number;
    } = {};

    const assetId = coerceAssetId(props.asset);
    if (assetId != null) {
        options.asset = assetId as number;
    }
    if (props.autoPlay !== undefined) {
        options.autoPlay = Boolean(props.autoPlay);
    }
    if (props.loop !== undefined) {
        options.loop = Boolean(props.loop);
    }
    if (props.overlap !== undefined) {
        options.overlap = Boolean(props.overlap);
    }
    if (typeof props.pitch === 'number') {
        options.pitch = props.pitch;
    }
    if (typeof props.startTime === 'number') {
        options.startTime = props.startTime;
    }
    if (typeof props.duration === 'number') {
        options.duration = props.duration;
    }
    if (typeof props.volume === 'number') {
        options.volume = props.volume;
    }

    return parent.addSlot(name, options) ?? null;
}

function detachOldSlotAssetListener(slot: pc.SoundSlot, parent: pc.SoundComponent): void {
    const prevId = slot.asset;
    if (prevId == null) {
        return;
    }
    const assets = parent.system?.app?.assets;
    const oldAsset = assets?.get(prevId);
    const onAssetLoad = (slot as unknown as { _onAssetLoad?: (...args: unknown[]) => void })._onAssetLoad;
    if (oldAsset && typeof onAssetLoad === 'function') {
        oldAsset.off('load', onAssetLoad, slot);
    }
}

function detachSoundSlot(item: unknown, parent: unknown): void {
    const slot = item as pc.SoundSlot;
    slot.stop();
    if (parent instanceof SoundComponent) {
        detachOldSlotAssetListener(slot, parent);
    }
    slot.asset = null;
    if (parent instanceof SoundComponent && parent.slots && parent.slot(slot.name) === slot) {
        parent.removeSlot(slot.name);
    }
}

function updateSoundSlot(
    item: unknown,
    parent: unknown,
    prevProps: Record<string, unknown>,
    nextProps: Record<string, unknown>,
    node: SubItemNode
): boolean {
    if (!(parent instanceof SoundComponent)) {
        return false;
    }

    const slot = item as pc.SoundSlot;
    const prevName = typeof prevProps.name === 'string' && prevProps.name.length > 0 ? prevProps.name : 'Untitled';
    const nextName = typeof nextProps.name === 'string' && nextProps.name.length > 0 ? nextProps.name : 'Untitled';

    if (prevName !== nextName) {
        detachSoundSlot(slot, parent);
        node.target = attachSoundSlot(parent, nextProps);
        return true;
    }

    let mutated = false;

    if (!propValuesEqual(prevProps.volume, nextProps.volume)) {
        slot.volume = typeof nextProps.volume === 'number' ? nextProps.volume : 1;
        mutated = true;
    }
    if (!propValuesEqual(prevProps.pitch, nextProps.pitch)) {
        slot.pitch = typeof nextProps.pitch === 'number' ? nextProps.pitch : 1;
        mutated = true;
    }
    if (!propValuesEqual(prevProps.loop, nextProps.loop)) {
        slot.loop = Boolean(nextProps.loop);
        mutated = true;
    }
    if (!propValuesEqual(prevProps.overlap, nextProps.overlap)) {
        slot.overlap = Boolean(nextProps.overlap);
        mutated = true;
    }
    if (!propValuesEqual(prevProps.startTime, nextProps.startTime)) {
        slot.startTime = typeof nextProps.startTime === 'number' ? nextProps.startTime : 0;
        mutated = true;
    }
    if (!propValuesEqual(prevProps.duration, nextProps.duration)) {
        slot.duration = typeof nextProps.duration === 'number' ? nextProps.duration : 0;
        mutated = true;
    }

    const prevAutoPlay = Boolean(prevProps.autoPlay);
    const nextAutoPlay = Boolean(nextProps.autoPlay);
    if (prevAutoPlay !== nextAutoPlay) {
        if (IS_DEV) {
            warnOnce(
                `subitem:sound-slot:autoplay:${nextName}`,
                `@playcanvas/react: Changing "autoPlay" on <Sound.Slot name="${nextName}"> after mount does not start or stop playback. ` +
                    `Use a ref to call slot.play() / slot.stop() imperatively.`
            );
        }
        slot.autoPlay = nextAutoPlay;
        mutated = true;
    }

    const prevAssetId = coerceAssetId(prevProps.asset) ?? null;
    const nextAssetId = coerceAssetId(nextProps.asset) ?? null;
    if (!propValuesEqual(prevAssetId, nextAssetId)) {
        detachOldSlotAssetListener(slot, parent);
        if (nextAssetId == null) {
            slot.stop();
            slot.asset = null;
        } else {
            slot.asset = nextAssetId as number;
            // PlayCanvas SoundSlot.set asset() only triggers load(), never play().
            // When autoPlay is enabled and a late/new asset arrives on an active component, trigger play().
            if (slot.autoPlay && parent.enabled && parent.entity.enabled) {
                slot.play();
            }
        }
        mutated = true;
    }

    return mutated;
}

const SOUND_SLOT_ADAPTER: SubItemAdapter = {
    attach: attachSoundSlot,
    update: updateSoundSlot,
    detach: detachSoundSlot
};

function SoundSlot({ ref, ...props }: SoundSlotProps) {
    return createElement(
        HOST_SUBITEM as never,
        {
            ...props,
            key: props.name,
            __descriptorKey: 'sound-slot',
            __adapter: SOUND_SLOT_ADAPTER,
            ref
        } as never
    );
}

export const Sound: ReturnType<typeof createComponent<'sound'>> & {
    Slot: typeof SoundSlot;
} = /* @__PURE__ */ Object.assign(/* @__PURE__ */ createComponent('sound'), {
    Slot: SoundSlot
});

// ---------------------------------------------------------------------------
// Sprite & Sprite.Clip
// ---------------------------------------------------------------------------

export interface SpriteClipProps {
    name: string;
    fps?: number;
    loop?: boolean;
    spriteAsset?: AssetInput;
    sprite?: pc.Sprite | null;
    ref?: Ref<pc.SpriteAnimationClip>;
}

function attachSpriteClip(parent: unknown, props: Record<string, unknown>): pc.SpriteAnimationClip | null {
    if (!(parent instanceof SpriteComponent)) {
        if (IS_DEV) {
            warnOnce(
                'subitem:sprite-clip:parent',
                '@playcanvas/react: <Sprite.Clip> must be rendered as a child of <Sprite>.'
            );
        }
        return null;
    }

    const name = typeof props.name === 'string' && props.name.length > 0 ? props.name : 'Untitled';
    if (parent.clip(name)) {
        if (IS_DEV) {
            warnOnce(
                `subitem:sprite-clip:duplicate:${name}`,
                `@playcanvas/react: Duplicate <Sprite.Clip name="${name}"> on entity "${parent.entity.name}".`
            );
        }
        return null;
    }

    const spriteAssetId = coerceAssetId(props.spriteAsset);
    const clip = parent.addClip({
        name,
        fps: typeof props.fps === 'number' ? props.fps : 0,
        loop: Boolean(props.loop),
        spriteAsset: spriteAssetId != null ? (spriteAssetId as number) : undefined
    });

    if (props.sprite !== undefined) {
        clip.sprite = props.sprite as pc.Sprite;
    }

    return clip;
}

function detachSpriteClip(item: unknown, parent: unknown): void {
    const clip = item as pc.SpriteAnimationClip & { _destroy?: () => void };
    if (parent instanceof SpriteComponent && parent.clips && clip.name && parent.clip(clip.name) === clip) {
        safeRemoveSpriteClip(parent, clip.name);
        return;
    }
    clip.stop();
    clip._destroy?.();
}

function updateSpriteClip(
    item: unknown,
    parent: unknown,
    prevProps: Record<string, unknown>,
    nextProps: Record<string, unknown>,
    node: SubItemNode
): boolean {
    if (!(parent instanceof SpriteComponent)) {
        return false;
    }

    const clip = item as pc.SpriteAnimationClip;
    const prevName = typeof prevProps.name === 'string' && prevProps.name.length > 0 ? prevProps.name : 'Untitled';
    const nextName = typeof nextProps.name === 'string' && nextProps.name.length > 0 ? nextProps.name : 'Untitled';

    if (prevName !== nextName) {
        detachSpriteClip(clip, parent);
        node.target = attachSpriteClip(parent, nextProps);
        return true;
    }

    let mutated = false;

    if (!propValuesEqual(prevProps.fps, nextProps.fps)) {
        clip.fps = typeof nextProps.fps === 'number' ? nextProps.fps : 0;
        mutated = true;
    }
    if (!propValuesEqual(prevProps.loop, nextProps.loop)) {
        clip.loop = Boolean(nextProps.loop);
        mutated = true;
    }

    const prevSpriteAssetId = coerceAssetId(prevProps.spriteAsset) ?? null;
    const nextSpriteAssetId = coerceAssetId(nextProps.spriteAsset) ?? null;
    const assetChanged = !propValuesEqual(prevSpriteAssetId, nextSpriteAssetId);
    if (assetChanged) {
        clip.spriteAsset = (nextSpriteAssetId ?? null) as unknown as number;
        // Clearing spriteAsset in PlayCanvas also sets clip.sprite = null; re-apply explicit sprite if still present.
        if (nextSpriteAssetId == null && nextProps.sprite !== undefined) {
            clip.sprite = nextProps.sprite as pc.Sprite;
        }
        mutated = true;
    }

    if (!propValuesEqual(prevProps.sprite, nextProps.sprite)) {
        if (nextProps.sprite !== undefined) {
            clip.sprite = nextProps.sprite as pc.Sprite;
        } else if (nextSpriteAssetId != null) {
            // Re-apply spriteAsset so its resource replaces the removed manual sprite override.
            const assetRes =
                nextProps.spriteAsset instanceof Asset
                    ? (nextProps.spriteAsset.resource as pc.Sprite | null)
                    : ((parent.system?.app?.assets?.get(nextSpriteAssetId as number)?.resource as pc.Sprite | null) ??
                      null);
            clip.sprite = assetRes as pc.Sprite;
        } else {
            clip.sprite = null as unknown as pc.Sprite;
        }
        mutated = true;
    }

    return mutated;
}

const SPRITE_CLIP_ADAPTER: SubItemAdapter = {
    attach: attachSpriteClip,
    update: updateSpriteClip,
    detach: detachSpriteClip
};

function SpriteClip({ ref, ...props }: SpriteClipProps) {
    return createElement(
        HOST_SUBITEM as never,
        {
            ...props,
            key: props.name,
            __descriptorKey: 'sprite-clip',
            __adapter: SPRITE_CLIP_ADAPTER,
            ref
        } as never
    );
}

export const Sprite: ReturnType<typeof createComponent<'sprite'>> & {
    Clip: typeof SpriteClip;
} = /* @__PURE__ */ Object.assign(/* @__PURE__ */ createComponent('sprite'), {
    Clip: SpriteClip
});

// ---------------------------------------------------------------------------
// Anim, Anim.Clip & Anim.Layer
// ---------------------------------------------------------------------------

export type AnimTrackInput = pc.AnimTrack | pc.Asset | null;

export interface AnimClipProps {
    name: string;
    track?: AnimTrackInput;
    layer?: string;
    speed?: number;
    loop?: boolean;
    ref?: Ref<pc.AnimComponentLayer>;
}

export type AnimLayerMask = Record<string, boolean | { children?: boolean; value?: boolean }>;

export interface AnimLayerProps {
    name: string;
    weight?: number;
    mask?: AnimLayerMask | null;
    blendType?: 'OVERWRITE' | 'ADDITIVE' | (string & {});
    activeState?: string;
    children?: ReactNode;
    ref?: Ref<pc.AnimComponentLayer>;
}

interface AnimClipRuntimeState {
    name: string;
    layer: pc.AnimComponentLayer | null;
    cleanupPendingLoad: (() => void) | null;
}

interface AnimLayerRuntimeState {
    created: boolean;
    origWeight: number;
    origMask: object | null;
    origBlendType: string;
}

const animClipStates = new WeakMap<SubItemNode, AnimClipRuntimeState>();
const animLayerStates = new WeakMap<SubItemNode, AnimLayerRuntimeState>();
const desiredActiveStates = new WeakMap<pc.AnimComponentLayer, string>();

function resolveAnimTrackInput(input: unknown): { track: pc.AnimTrack | null; pendingAsset: pc.Asset | null } {
    if (input instanceof AnimTrack) {
        return { track: input, pendingAsset: null };
    }
    if (input instanceof Asset) {
        if (input.resource instanceof AnimTrack) {
            return { track: input.resource, pendingAsset: null };
        }
        return { track: null, pendingAsset: input };
    }
    return { track: null, pendingAsset: null };
}

function getAnimComponentFromLayer(layer: pc.AnimComponentLayer): pc.AnimComponent | null {
    const comp = (layer as unknown as { _component?: unknown })._component;
    return comp instanceof AnimComponent ? comp : null;
}

function syncActiveAnimClipProps(layer: pc.AnimComponentLayer, clipName: string, speed: number, loop: boolean): void {
    const internal = layer as unknown as {
        _controller?: {
            _animEvaluator?: {
                _clips?: { name?: string; speed?: number; loop?: boolean }[];
            };
        };
    };
    const clips = internal._controller?._animEvaluator?._clips;
    if (!Array.isArray(clips)) {
        return;
    }
    for (let i = 0; i < clips.length; i++) {
        const clip = clips[i];
        if (clip && clip.name === clipName) {
            clip.speed = speed;
            clip.loop = loop;
        }
    }
}

function cleanupEmptyAnimState(layer: pc.AnimComponentLayer, clipName: string): void {
    layer.removeNodeAnimations(clipName);
    // PlayCanvas AnimController.removeNodeAnimations empties state.animations without removing
    // the auto-created state from _states/_stateNames, leaving layer.playable permanently false.
    const internal = layer as unknown as {
        _controller?: {
            _states?: Record<string, { animations?: unknown[] }>;
            _stateNames?: string[];
            _activeStateName?: string;
        };
    };
    const controller = internal._controller;
    const states = controller?._states;
    const state = states?.[clipName];
    if (controller && states && state && Array.isArray(state.animations) && state.animations.length === 0) {
        delete states[clipName];
        if (Array.isArray(controller._stateNames)) {
            const idx = controller._stateNames.indexOf(clipName);
            if (idx !== -1) {
                controller._stateNames.splice(idx, 1);
            }
        }
        if (controller._activeStateName === clipName) {
            controller._activeStateName = 'START';
        }
    }
}

function assignTrackToLayer(
    anim: pc.AnimComponent | null,
    explicitLayer: pc.AnimComponentLayer | null,
    layerName: string | undefined,
    clipName: string,
    track: pc.AnimTrack,
    speed: number,
    loop: boolean
): pc.AnimComponentLayer | null {
    let targetLayer: pc.AnimComponentLayer | null = explicitLayer;

    if (targetLayer !== null) {
        targetLayer.assignAnimation(clipName, track, speed, loop);
    } else if (anim !== null) {
        const requestedName = layerName ?? 'Base';
        const existingLayer = anim.findLayer(requestedName);
        if (existingLayer !== null) {
            existingLayer.assignAnimation(clipName, track, speed, loop);
            targetLayer = existingLayer;
        } else if (anim.layers.length > 0 || (layerName && layerName !== 'Base')) {
            // Never call anim.assignAnimation() when layers already exist (it runs loadStateGraph()
            // and wipes all existing layers such as UpperBody and corrupts _layerIndices).
            targetLayer = anim.addLayer(requestedName);
            targetLayer.assignAnimation(clipName, track, speed, loop);
        } else {
            anim.assignAnimation(clipName, track, undefined, speed, loop);
            targetLayer = anim.baseLayer;
        }
    }

    if (targetLayer !== null) {
        syncActiveAnimClipProps(targetLayer, clipName, speed, loop);
        if (desiredActiveStates.get(targetLayer) === clipName) {
            targetLayer.play(clipName);
        }
    }

    return targetLayer;
}

function ensureTargetLayer(
    anim: pc.AnimComponent | null,
    explicitLayer: pc.AnimComponentLayer | null,
    layerName: string | undefined
): pc.AnimComponentLayer | null {
    if (explicitLayer !== null) {
        return explicitLayer;
    }
    if (anim === null) {
        return null;
    }
    const requestedName = layerName ?? 'Base';
    return anim.findLayer(requestedName) ?? anim.addLayer(requestedName);
}

function attachAnimClip(
    parent: unknown,
    props: Record<string, unknown>,
    node: SubItemNode
): pc.AnimComponentLayer | null {
    let anim: pc.AnimComponent | null = null;
    let explicitLayer: pc.AnimComponentLayer | null = null;

    if (parent instanceof AnimComponentLayer) {
        explicitLayer = parent;
        anim = getAnimComponentFromLayer(parent);
    } else if (parent instanceof AnimComponent) {
        anim = parent;
    } else {
        if (IS_DEV) {
            warnOnce(
                'subitem:anim-clip:parent',
                '@playcanvas/react: <Anim.Clip> must be rendered as a child of <Anim> or <Anim.Layer>.'
            );
        }
        return null;
    }

    const name = typeof props.name === 'string' && props.name.length > 0 ? props.name : 'Default';
    const layerName = typeof props.layer === 'string' && props.layer.length > 0 ? props.layer : undefined;
    const speed = typeof props.speed === 'number' ? props.speed : 1;
    const loop = typeof props.loop === 'boolean' ? props.loop : true;

    const { track, pendingAsset } = resolveAnimTrackInput(props.track);
    let targetLayer: pc.AnimComponentLayer | null = null;
    let cleanupPendingLoad: (() => void) | null = null;

    if (track !== null) {
        targetLayer = assignTrackToLayer(anim, explicitLayer, layerName, name, track, speed, loop);
    } else {
        targetLayer = ensureTargetLayer(anim, explicitLayer, layerName);
        if (pendingAsset !== null) {
            const onLoad = (loadedAsset: pc.Asset): void => {
                if (loadedAsset.resource instanceof AnimTrack) {
                    const resolved = assignTrackToLayer(
                        anim,
                        explicitLayer,
                        layerName,
                        name,
                        loadedAsset.resource,
                        speed,
                        loop
                    );
                    const state = animClipStates.get(node);
                    if (state) {
                        state.cleanupPendingLoad = null;
                        if (resolved !== null) {
                            state.layer = resolved;
                        }
                    }
                    if (resolved !== null) {
                        node.target = resolved;
                    }
                }
            };
            pendingAsset.once('load', onLoad);
            cleanupPendingLoad = () => {
                pendingAsset.off('load', onLoad);
            };
            if (!pendingAsset.loaded && !pendingAsset.loading && pendingAsset.file) {
                anim?.system.app.assets.load(pendingAsset);
            }
        }
    }

    animClipStates.set(node, {
        name,
        layer: targetLayer,
        cleanupPendingLoad
    });

    return targetLayer;
}

function detachAnimClip(_item: unknown, _parent: unknown, node: SubItemNode): void {
    const state = animClipStates.get(node);
    if (!state) {
        return;
    }
    animClipStates.delete(node);
    state.cleanupPendingLoad?.();
    if (state.layer && state.name) {
        cleanupEmptyAnimState(state.layer, state.name);
    }
}

function updateAnimClip(
    _item: unknown,
    parent: unknown,
    prevProps: Record<string, unknown>,
    nextProps: Record<string, unknown>,
    node: SubItemNode
): boolean {
    if (
        prevProps.name === nextProps.name &&
        prevProps.layer === nextProps.layer &&
        propValuesEqual(prevProps.track, nextProps.track) &&
        propValuesEqual(prevProps.speed, nextProps.speed) &&
        propValuesEqual(prevProps.loop, nextProps.loop)
    ) {
        return false;
    }

    const prevState = animClipStates.get(node);
    prevState?.cleanupPendingLoad?.();

    const prevName = typeof prevProps.name === 'string' && prevProps.name.length > 0 ? prevProps.name : 'Default';
    const nextName = typeof nextProps.name === 'string' && nextProps.name.length > 0 ? nextProps.name : 'Default';
    const prevLayerName =
        typeof prevProps.layer === 'string' && prevProps.layer.length > 0 ? prevProps.layer : undefined;
    const nextLayerName =
        typeof nextProps.layer === 'string' && nextProps.layer.length > 0 ? nextProps.layer : undefined;

    if (prevState?.layer && (prevName !== nextName || prevLayerName !== nextLayerName)) {
        cleanupEmptyAnimState(prevState.layer, prevName);
    }

    const { track } = resolveAnimTrackInput(nextProps.track);
    if (track === null && prevState?.layer) {
        cleanupEmptyAnimState(prevState.layer, nextName);
    }

    node.target = attachAnimClip(parent, nextProps, node);
    return true;
}

const ANIM_CLIP_ADAPTER: SubItemAdapter = {
    attach: attachAnimClip,
    update: updateAnimClip,
    detach: detachAnimClip
};

function AnimClip({ ref, ...props }: AnimClipProps) {
    return createElement(
        HOST_SUBITEM as never,
        {
            ...props,
            key: `${props.layer ?? ''}\0${props.name}`,
            __descriptorKey: 'anim-clip',
            __adapter: ANIM_CLIP_ADAPTER,
            ref
        } as never
    );
}

function attachAnimLayer(
    parent: unknown,
    props: Record<string, unknown>,
    node: SubItemNode
): pc.AnimComponentLayer | null {
    if (!(parent instanceof AnimComponent)) {
        if (IS_DEV) {
            warnOnce(
                'subitem:anim-layer:parent',
                '@playcanvas/react: <Anim.Layer> must be rendered as a child of <Anim>.'
            );
        }
        return null;
    }

    const name = typeof props.name === 'string' && props.name.length > 0 ? props.name : 'Base';
    const weight = typeof props.weight === 'number' ? props.weight : undefined;
    const mask = props.mask;
    const blendType = typeof props.blendType === 'string' ? props.blendType : undefined;
    const activeState =
        typeof props.activeState === 'string' && props.activeState.length > 0 ? props.activeState : undefined;

    const existing = parent.findLayer(name) ?? (name === 'Base' ? parent.baseLayer : null);
    let layer: pc.AnimComponentLayer;

    if (existing !== null) {
        animLayerStates.set(node, {
            created: false,
            origWeight: existing.weight,
            origMask: existing.mask ?? null,
            origBlendType: existing.blendType
        });
        if (weight !== undefined) {
            existing.weight = weight;
        }
        if (mask !== undefined) {
            existing.mask = mask as object;
        }
        if (blendType !== undefined) {
            existing.blendType = blendType;
        }
        layer = existing;
    } else {
        layer = parent.addLayer(name, weight, (mask ?? undefined) as object | undefined, blendType);
        // PlayCanvas AnimComponentLayer constructor does not copy mask onto _mask;
        // syncing layer.mask keeps the getter accurate without triggering an extra rebind.
        if (mask !== undefined) {
            layer.mask = mask as object;
        }
        animLayerStates.set(node, {
            created: true,
            origWeight: 1,
            origMask: null,
            origBlendType: 'OVERWRITE'
        });
    }

    if (activeState !== undefined) {
        desiredActiveStates.set(layer, activeState);
        if (layer.states.includes(activeState) && layer.activeState !== activeState) {
            layer.play(activeState);
        }
    }

    return layer;
}

function detachAnimLayer(item: unknown, parent: unknown, node: SubItemNode): void {
    const layer = item as pc.AnimComponentLayer;
    desiredActiveStates.delete(layer);

    const state = animLayerStates.get(node);
    animLayerStates.delete(node);

    if (!(parent instanceof AnimComponent)) {
        return;
    }

    if (state?.created && layer.name !== 'Base') {
        const internalAnim = parent as unknown as {
            removeLayer?: (name: string) => void;
            _layers?: pc.AnimComponentLayer[];
            _layerIndices?: Record<string, number>;
        };
        if (typeof internalAnim.removeLayer === 'function') {
            internalAnim.removeLayer(layer.name);
        } else if (Array.isArray(internalAnim._layers)) {
            layer.reset();
            const idx = internalAnim._layers.indexOf(layer);
            if (idx !== -1) {
                internalAnim._layers.splice(idx, 1);
                const nextIndices: Record<string, number> = {};
                for (let i = 0; i < internalAnim._layers.length; i++) {
                    const remaining = internalAnim._layers[i];
                    nextIndices[remaining.name] = i;
                    const internalLayer = remaining as unknown as {
                        _controller?: { _animEvaluator?: { _binder?: { layerIndex?: number } } };
                    };
                    if (internalLayer._controller?._animEvaluator?._binder) {
                        internalLayer._controller._animEvaluator._binder.layerIndex = i;
                    }
                }
                internalAnim._layerIndices = nextIndices;
                parent.rebind();
            }
        }
        return;
    }

    if (state) {
        if (layer.weight !== state.origWeight) {
            layer.weight = state.origWeight;
        }
        if (layer.mask !== state.origMask) {
            layer.mask = state.origMask as object;
        }
        if (layer.blendType !== state.origBlendType) {
            layer.blendType = state.origBlendType;
        }
    }
}

function updateAnimLayer(
    item: unknown,
    parent: unknown,
    prevProps: Record<string, unknown>,
    nextProps: Record<string, unknown>,
    node: SubItemNode
): boolean {
    if (!(parent instanceof AnimComponent)) {
        return false;
    }

    const layer = item as pc.AnimComponentLayer;
    const prevName = typeof prevProps.name === 'string' && prevProps.name.length > 0 ? prevProps.name : 'Base';
    const nextName = typeof nextProps.name === 'string' && nextProps.name.length > 0 ? nextProps.name : 'Base';

    if (prevName !== nextName) {
        detachAnimLayer(layer, parent, node);
        node.target = attachAnimLayer(parent, nextProps, node);
        return true;
    }

    const state = animLayerStates.get(node);
    let mutated = false;

    if (!propValuesEqual(prevProps.weight, nextProps.weight)) {
        layer.weight = typeof nextProps.weight === 'number' ? nextProps.weight : (state?.origWeight ?? 1);
        mutated = true;
    }
    if (!propValuesEqual(prevProps.mask, nextProps.mask)) {
        layer.mask = (nextProps.mask !== undefined ? nextProps.mask : (state?.origMask ?? null)) as object;
        mutated = true;
    }
    if (!propValuesEqual(prevProps.blendType, nextProps.blendType)) {
        layer.blendType =
            typeof nextProps.blendType === 'string' ? nextProps.blendType : (state?.origBlendType ?? 'OVERWRITE');
        mutated = true;
    }
    if (!propValuesEqual(prevProps.activeState, nextProps.activeState)) {
        if (typeof nextProps.activeState === 'string' && nextProps.activeState.length > 0) {
            desiredActiveStates.set(layer, nextProps.activeState);
            if (layer.activeState !== nextProps.activeState && layer.states.includes(nextProps.activeState)) {
                layer.play(nextProps.activeState);
            }
        } else {
            desiredActiveStates.delete(layer);
        }
        mutated = true;
    }

    return mutated;
}

const ANIM_LAYER_ADAPTER: SubItemAdapter = {
    attach: attachAnimLayer,
    update: updateAnimLayer,
    detach: detachAnimLayer
};

function AnimLayer({ ref, ...props }: AnimLayerProps) {
    return createElement(
        HOST_SUBITEM as never,
        {
            ...props,
            key: props.name,
            __descriptorKey: 'anim-layer',
            __adapter: ANIM_LAYER_ADAPTER,
            ref
        } as never
    );
}

export const Anim: ReturnType<typeof createComponent<'anim'>> & {
    Clip: typeof AnimClip;
    Layer: typeof AnimLayer;
} = /* @__PURE__ */ Object.assign(/* @__PURE__ */ createComponent('anim'), {
    Clip: AnimClip,
    Layer: AnimLayer
});
