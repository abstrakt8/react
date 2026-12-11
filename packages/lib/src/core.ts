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

export { parseColorInto } from './props/color.ts';
export { propValuesEqual } from './props/equality.ts';

export { DeviceResourceTracker, getDeviceTracker } from './runtime/device-tracker.ts';
export { FrameLoopManager, getFrameLoopManager, useAppEvent, useUpdate } from './runtime/frame-loop.ts';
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
export { StoreContext, createAppStore, useStore, useStoreApi } from './runtime/store.ts';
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
