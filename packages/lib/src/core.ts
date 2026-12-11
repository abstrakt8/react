// Root & Reconciler
export { createPortal, createRoot, flushSync, getContainerForApp } from './reconciler/create-root.ts';
export type { CreateRootOptions, RootCaughtErrorInfo, RootErrorInfo } from './reconciler/create-root.ts';

export {
    HOST_COMPONENT,
    HOST_ENTITY,
    HOST_RESOURCE,
    HOST_SCRIPT,
    HOST_SINGLETON,
    HOST_SUBITEM,
    POINTER_EVENT_KEYS
} from './reconciler/host-types.ts';
export type {
    ActivatableNode,
    ComponentNode,
    EntityNode,
    EventSlot,
    HostNode,
    HostType,
    PhysicsQueueLike,
    PlayCanvasRoot,
    PointerEventKey,
    PointerRegistryLike,
    RenderContainer,
    ResourceNode,
    ScriptClassConstructor,
    ScriptNode,
    SingletonNode,
    SingletonSlot,
    SubItemAdapter,
    SubItemNode
} from './reconciler/host-types.ts';

// Scene Graph & ECS Components
export { Entity } from './components/Entity.ts';
export {
    AudioListener,
    Button,
    Camera,
    Collision,
    Element,
    GSplat,
    Joint,
    LayoutChild,
    LayoutGroup,
    Light,
    ParticleSystem,
    Render,
    RigidBody,
    Screen,
    Scrollbar,
    ScrollView
} from './components/components.ts';
export { Sound } from './components/Sound.ts';
export type { SoundSlotProps } from './components/Sound.ts';
export { Sprite } from './components/Sprite.ts';
export type { SpriteClipProps } from './components/Sprite.ts';
export { Anim } from './components/Anim.ts';
export type { AnimClipProps, AnimLayerMask, AnimLayerProps, AnimTrackInput } from './components/Anim.ts';

// Scripts
export { Script } from './components/Script.ts';

// Scene Singletons
export { Environment, Fog, Scene, Sky } from './components/Scene.ts';
export type {
    EnvironmentEncoding,
    EnvironmentProps,
    FogProps,
    FogType,
    SceneProps,
    SkyProps,
    SkyType
} from './components/Scene.ts';

// Materials
export { ShaderMaterial, StandardMaterial, useMaterial, useShaderMaterial } from './components/Material.ts';
export type {
    ShaderMaterialProps,
    StandardMaterialProps,
    UseMaterialProps,
    UseShaderMaterialProps
} from './components/Material.ts';

// Generic Factories & Escape Hatches
export { Component, Resource, createComponent, createResource } from './components/factory.ts';
export type {
    CreateResourceConfig,
    GenericResourceProps,
    ResourceAttach,
    ResourceComponentProps
} from './components/factory.ts';

// Hooks
export {
    useAdvance,
    useApp,
    useAppEvent,
    useInvalidate,
    useLoadingProgress,
    usePhysics,
    useStore,
    useStoreApi,
    useUpdate
} from './hooks/index.ts';

// Props & Runtime Utilities
export { parseColorInto } from './props/color.ts';
export { propValuesEqual } from './props/equality.ts';

export { DeviceResourceTracker, getDeviceTracker } from './runtime/device-tracker.ts';
export { FrameLoopManager, getFrameLoopManager } from './runtime/frame-loop.ts';
export {
    CANONICAL_SYSTEM_ORDER,
    audioPreset,
    buildAppOptions,
    composePresets,
    fullPreset,
    getRecommendedPresetForSystem,
    physicsPreset,
    splatPreset,
    standard3dPreset,
    uiPreset
} from './runtime/presets.ts';
export { FrameScheduler, createFrameScheduler } from './runtime/scheduler.ts';
export { StoreContext, createAppStore } from './runtime/store.ts';
export type { AppStore, AppStoreState, StoreListener } from './runtime/store.ts';
export type {
    ComponentSystemConstructor,
    ComposedPreset,
    DeviceTrackerLike,
    DisposableResource,
    FramePhase,
    FrameSchedulerOptions,
    FrameloopMode,
    Preset,
    ResourceHandlerConstructor,
    SchedulerLike,
    UpdateCallback
} from './runtime/types.ts';

// Public Types
export type { ComponentOverrideMap, ComponentProps, EntityProps } from './types/components.ts';
export type { PlayCanvasPointerEventLike, PointerEventHandler, PointerEventHandlers } from './types/events.ts';
export type {
    AssetInput,
    ColorInput,
    IsAny,
    Mat4Input,
    MergeOverride,
    MethodKeys,
    PlayCanvasWritableProps,
    Prettify,
    QuatInput,
    TextureInput,
    ToPropInput,
    TransformOptions,
    Vec2Input,
    Vec3Input,
    Vec4Input,
    WritableKeys
} from './types/props.ts';
export type { ScriptConstructor, ScriptProps } from './types/scripts.ts';
