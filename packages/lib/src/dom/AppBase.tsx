import type { AppBase as PcAppBase } from 'playcanvas';
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, ComponentType, ReactNode, Ref } from 'react';

import { configureDecoders } from '../assets/decoders.ts';
import type { DecoderConfig } from '../assets/decoders.ts';
import { createRoot } from '../reconciler/create-root.ts';
import type { PlayCanvasRoot } from '../reconciler/host-types.ts';
import { acquireCanvasApp, computeCanvasConfigKey } from '../runtime/canvas-lifecycle.ts';
import type { CanvasAppConfig, InputDeviceConfig } from '../runtime/canvas-lifecycle.ts';
import { attachMaxPixelRatio } from '../runtime/max-pixel-ratio.ts';
import type { MaxPixelRatioHandle } from '../runtime/max-pixel-ratio.ts';
import { PhysicsTransaction } from '../runtime/physics.ts';
import type { PhysicsConfig } from '../runtime/physics.ts';
import { PointerManager } from '../runtime/pointer.ts';
import type { PickingBackend } from '../runtime/pointer.ts';
import { standard3dPreset } from '../runtime/presets.ts';
import type { FrameloopMode, Preset } from '../runtime/types.ts';

import { BridgeHost, isStrictBridge, useBridge } from './bridge.tsx';
import type { BridgeComponent, ContextBridgeOption } from './bridge.tsx';
import { OverlayStoreContext, createOverlayStore } from './overlay-store.ts';
import type { OverlayStore } from './overlay-store.ts';

const startedApps = new WeakSet<PcAppBase>();

const noopUnsubscribe = (): void => undefined;
export const subscribeClient = (): (() => void) => noopUnsubscribe;
export const getClientSnapshot = (): boolean => true;
export const getServerSnapshot = (): boolean => false;

const DEFAULT_CONTAINER_STYLE: CSSProperties = {
    position: 'relative',
    width: '100%',
    height: '100%'
};

const DEFAULT_CANVAS_STYLE: CSSProperties = {
    display: 'block',
    width: '100%',
    height: '100%'
};

const OVERLAY_LAYER_STYLE: CSSProperties = {
    position: 'absolute',
    inset: 0,
    overflow: 'hidden',
    pointerEvents: 'none'
};

const FALLBACK_LAYER_STYLE: CSSProperties = {
    position: 'absolute',
    inset: 0
};

export interface AppBaseProps {
    presets?: Preset | readonly Preset[];
    frameloop?: FrameloopMode;
    physics?: PhysicsConfig;
    decoders?: DecoderConfig;
    deviceTypes?: string[];
    graphicsDeviceOptions?: Record<string, unknown>;
    /** Optional custom GraphicsDevice factory (for custom WebGPU/WebGL/NullGraphicsDevice setups or tests) */
    createDevice?: CanvasAppConfig['createDevice'];
    input?: InputDeviceConfig;
    pickOnFrame?: boolean;
    pickingBackend?: PickingBackend;
    maxPixelRatio?: number;
    holdClockUntilReady?: boolean;
    contexts?: ContextBridgeOption;
    fallback?: ReactNode;
    className?: string;
    style?: CSSProperties;
    canvasRef?: Ref<HTMLCanvasElement>;
    onReady?: (app: PcAppBase) => void;
    onError?: (error: unknown) => void;
    children?: ReactNode;
    /** Internal component slot used by `<Application>` to render the `react-dom` `<OverlayHost>` without coupling `@playcanvas/react/core` to `react-dom`. */
    OverlayHostComponent?: ComponentType<{ store: OverlayStore; container: HTMLElement | null }>;
}

interface ActiveSession {
    app: PcAppBase;
    root: PlayCanvasRoot;
    pointer: PointerManager;
    dprHandle: MaxPixelRatioHandle;
    resizeObserver: ResizeObserver | null;
    disposed: boolean;
}

function forwardRefValue<T>(ref: Ref<T> | undefined, value: T | null): (() => void) | void {
    if (typeof ref === 'function') {
        const cleanup = ref(value);
        return typeof cleanup === 'function' ? cleanup : undefined;
    }
    if (ref && typeof ref === 'object') {
        (ref as { current: T | null }).current = value;
    }
    return undefined;
}

function suspendSoundManager(app: PcAppBase): void {
    const manager = (app.systems?.sound as { manager?: { suspend?: () => void } } | undefined)?.manager;
    if (typeof manager?.suspend === 'function') {
        manager.suspend();
    }
}

function resumeSoundManager(app: PcAppBase): void {
    const manager = (app.systems?.sound as { manager?: { resume?: () => void } } | undefined)?.manager;
    if (typeof manager?.resume === 'function') {
        manager.resume();
    }
}

function FallbackSignal({ onPending }: { onPending: (pending: boolean) => void }): null {
    useLayoutEffect(() => {
        onPending(true);
        return () => {
            onPending(false);
        };
    }, [onPending]);

    return null;
}

function renderBridgedTree(
    root: PlayCanvasRoot,
    overlayStore: OverlayStore | null,
    Bridge: BridgeComponent,
    onPending: (pending: boolean) => void,
    children: ReactNode
): void {
    const content = (
        <Bridge>
            <Suspense fallback={<FallbackSignal onPending={onPending} />}>{children}</Suspense>
        </Bridge>
    );
    root.render(
        overlayStore ? (
            <OverlayStoreContext.Provider value={overlayStore}>{content}</OverlayStoreContext.Provider>
        ) : (
            content
        )
    );
}

export interface CanvasRuntimeProps {
    canvas: HTMLCanvasElement | null;
    presets: Preset | readonly Preset[];
    frameloop: FrameloopMode;
    physics?: PhysicsConfig;
    decoders?: DecoderConfig;
    deviceTypes?: string[];
    graphicsDeviceOptions?: Record<string, unknown>;
    createDevice?: CanvasAppConfig['createDevice'];
    input?: InputDeviceConfig;
    pickOnFrame: boolean;
    pickingBackend?: PickingBackend;
    maxPixelRatio?: number;
    holdClockUntilReady: boolean;
    contexts: ContextBridgeOption;
    overlayStore: OverlayStore | null;
    pending: boolean;
    onPending: (pending: boolean) => void;
    onReady?: (app: PcAppBase) => void;
    onError?: (error: unknown) => void;
    children?: ReactNode;
}

interface LatestRuntimeValues {
    presets: Preset | readonly Preset[];
    frameloop: FrameloopMode;
    physics?: PhysicsConfig;
    decoders?: DecoderConfig;
    deviceTypes?: string[];
    graphicsDeviceOptions?: Record<string, unknown>;
    createDevice?: CanvasAppConfig['createDevice'];
    input?: InputDeviceConfig;
    pickOnFrame: boolean;
    pickingBackend?: PickingBackend;
    maxPixelRatio?: number;
    holdClockUntilReady: boolean;
    Bridge: BridgeComponent;
    children?: ReactNode;
    onReady?: (app: PcAppBase) => void;
    onError?: (error: unknown) => void;
}

export function CanvasRuntime({
    canvas,
    presets,
    frameloop,
    physics,
    decoders,
    deviceTypes,
    graphicsDeviceOptions,
    createDevice,
    input,
    pickOnFrame,
    pickingBackend,
    maxPixelRatio,
    holdClockUntilReady,
    contexts,
    overlayStore,
    pending,
    onPending,
    onReady,
    onError,
    children
}: CanvasRuntimeProps): null {
    const Bridge = useBridge({ contexts });
    const sessionRef = useRef<ActiveSession | null>(null);
    const heldClockRef = useRef(false);
    const [sessionVersion, setSessionVersion] = useState(0);
    const latestRef = useRef<LatestRuntimeValues>({
        presets,
        frameloop,
        physics,
        decoders,
        deviceTypes,
        graphicsDeviceOptions,
        createDevice,
        input,
        pickOnFrame,
        pickingBackend,
        maxPixelRatio,
        holdClockUntilReady,
        Bridge,
        children,
        onReady,
        onError
    });

    useLayoutEffect(() => {
        latestRef.current = {
            presets,
            frameloop,
            physics,
            decoders,
            deviceTypes,
            graphicsDeviceOptions,
            createDevice,
            input,
            pickOnFrame,
            pickingBackend,
            maxPixelRatio,
            holdClockUntilReady,
            Bridge,
            children,
            onReady,
            onError
        };
    });

    useEffect(() => {
        if (decoders) {
            configureDecoders(decoders);
        }
    }, [decoders]);

    const configKey = computeCanvasConfigKey({
        presets,
        deviceTypes,
        graphicsDeviceOptions,
        physics,
        input
    });

    useEffect(() => {
        if (!canvas) {
            return;
        }

        const initial = latestRef.current;
        if (initial.decoders) {
            configureDecoders(initial.decoders);
        }

        let cancelled = false;
        let session: ActiveSession | null = null;

        const disposeSession = (): void => {
            if (!session || session.disposed) {
                return;
            }
            session.disposed = true;
            session.resizeObserver?.disconnect();
            session.dprHandle.dispose();
            session.root.unmount();
        };

        const config: CanvasAppConfig = {
            presets: initial.presets,
            deviceTypes: initial.deviceTypes,
            graphicsDeviceOptions: initial.graphicsDeviceOptions,
            createDevice: initial.createDevice,
            physics: initial.physics,
            input: initial.input,
            manageMaxPixelRatio: false,
            holdClockUntilReady: initial.holdClockUntilReady,
            beforeAppDestroy: () => {
                disposeSession();
            }
        };

        const lease = acquireCanvasApp(canvas, config);

        lease.ready.then(
            (app) => {
                if (cancelled) {
                    return;
                }

                const cur = latestRef.current;
                if (cur.decoders) {
                    configureDecoders(cur.decoders);
                }

                const pointer = new PointerManager(app, canvas, {
                    backend: cur.pickingBackend,
                    pickOnFrame: cur.pickOnFrame
                });
                const physicsTx = new PhysicsTransaction(app);

                const root = createRoot(app, {
                    frameloop: cur.frameloop,
                    strictMode: isStrictBridge(cur.Bridge),
                    physics: physicsTx,
                    pointer
                });

                if (cur.physics) {
                    root.store.setState({ physicsReady: true });
                }

                const dprHandle = attachMaxPixelRatio(app, cur.maxPixelRatio, (dpr) => {
                    root.store.setState({ dpr });
                    root.container.scheduler.invalidate(1);
                });

                let resizeObserver: ResizeObserver | null = null;
                if (typeof ResizeObserver === 'function') {
                    resizeObserver = new ResizeObserver((entries) => {
                        const rect = entries[0]?.contentRect;
                        const width = rect ? Math.round(rect.width) : canvas.clientWidth;
                        const height = rect ? Math.round(rect.height) : canvas.clientHeight;
                        if (typeof app.resizeCanvas === 'function') {
                            app.resizeCanvas(width, height);
                        }
                        root.store.setState({ size: { width, height } });
                    });
                    resizeObserver.observe(canvas);
                }

                session = {
                    app,
                    root,
                    pointer,
                    dprHandle,
                    resizeObserver,
                    disposed: false
                };

                renderBridgedTree(root, overlayStore, cur.Bridge, onPending, cur.children);

                if (!startedApps.has(app) && typeof app.start === 'function') {
                    startedApps.add(app);
                    app.start();
                } else if (cur.frameloop === 'always') {
                    const internalApp = app as { frameRequestId?: number | null; requestAnimationFrame?: () => void };
                    if (internalApp.frameRequestId == null && typeof internalApp.requestAnimationFrame === 'function') {
                        internalApp.requestAnimationFrame();
                    }
                }

                sessionRef.current = session;
                setSessionVersion((v) => v + 1);
                cur.onReady?.(app);
            },
            (err: unknown) => {
                if (cancelled) {
                    return;
                }
                if (latestRef.current.onError) {
                    latestRef.current.onError(err);
                } else {
                    console.error(err);
                }
            }
        );

        return () => {
            cancelled = true;
            onPending(false);
            disposeSession();
            if (sessionRef.current === session) {
                sessionRef.current = null;
            }
            lease.release();
        };
    }, [canvas, configKey, overlayStore, onPending]);

    useEffect(() => {
        const session = sessionRef.current;
        if (!session || session.disposed) {
            return;
        }
        renderBridgedTree(session.root, overlayStore, Bridge, onPending, children);
    }, [sessionVersion, overlayStore, Bridge, onPending, children]);

    useEffect(() => {
        const session = sessionRef.current;
        if (!session || session.disposed) {
            return;
        }
        session.root.container.scheduler.setMode(frameloop);
        session.root.store.setState({ frameloop });
    }, [sessionVersion, frameloop]);

    useEffect(() => {
        const session = sessionRef.current;
        if (!session || session.disposed) {
            return;
        }
        session.dprHandle.update(maxPixelRatio);
    }, [sessionVersion, maxPixelRatio]);

    useEffect(() => {
        const session = sessionRef.current;
        if (!session || session.disposed) {
            return;
        }
        session.pointer.setPickOnFrame(pickOnFrame);
    }, [sessionVersion, pickOnFrame]);

    useEffect(() => {
        const session = sessionRef.current;
        if (!session || session.disposed) {
            return;
        }
        session.pointer.setBackend(pickingBackend);
    }, [sessionVersion, pickingBackend]);

    useEffect(() => {
        const session = sessionRef.current;
        if (!session || session.disposed) {
            return;
        }
        if (holdClockUntilReady && pending) {
            session.app.timeScale = 0;
            suspendSoundManager(session.app);
            heldClockRef.current = true;
        } else if (holdClockUntilReady || heldClockRef.current) {
            session.app.timeScale = 1;
            resumeSoundManager(session.app);
            heldClockRef.current = false;
        }
    }, [sessionVersion, holdClockUntilReady, pending]);

    return null;
}

/**
 * Lean, zero-`react-dom` modular PlayCanvas React canvas component (`@playcanvas/react/core`)
 * defaulting to `standard3dPreset`.
 */
export function AppBase({
    presets = standard3dPreset,
    frameloop = 'always',
    physics,
    decoders,
    deviceTypes,
    graphicsDeviceOptions,
    createDevice,
    input,
    pickOnFrame = false,
    pickingBackend,
    maxPixelRatio,
    holdClockUntilReady = false,
    contexts = true,
    fallback,
    className,
    style,
    canvasRef,
    onReady,
    onError,
    OverlayHostComponent,
    children
}: AppBaseProps): ReactNode {
    const isClient = useSyncExternalStore(subscribeClient, getClientSnapshot, getServerSnapshot);
    const [overlayStore] = useState<OverlayStore | null>(() => (OverlayHostComponent ? createOverlayStore() : null));
    const [canvasEl, setCanvasEl] = useState<HTMLCanvasElement | null>(null);
    const [pending, setPending] = useState(false);
    const [overlayContainerEl, setOverlayContainerEl] = useState<HTMLDivElement | null>(null);
    const canvasRefLatest = useRef<Ref<HTMLCanvasElement> | undefined>(canvasRef);
    const canvasRefCleanup = useRef<(() => void) | undefined>(undefined);

    useLayoutEffect(() => {
        canvasRefLatest.current = canvasRef;
    });

    const assignCanvasRef = useCallback((node: HTMLCanvasElement | null) => {
        setCanvasEl(node);
        if (canvasRefCleanup.current) {
            canvasRefCleanup.current();
            canvasRefCleanup.current = undefined;
        }
        if (node !== null) {
            canvasRefCleanup.current = forwardRefValue(canvasRefLatest.current, node) ?? undefined;
        } else {
            forwardRefValue(canvasRefLatest.current, null);
        }
    }, []);

    const containerStyle: CSSProperties = style ? { ...DEFAULT_CONTAINER_STYLE, ...style } : DEFAULT_CONTAINER_STYLE;

    return (
        <div className={className} style={containerStyle}>
            <canvas ref={assignCanvasRef} style={DEFAULT_CANVAS_STYLE} />
            {OverlayHostComponent && <div ref={setOverlayContainerEl} style={OVERLAY_LAYER_STYLE} />}
            {isClient && (
                <>
                    {OverlayHostComponent && overlayStore ? (
                        <OverlayHostComponent store={overlayStore} container={overlayContainerEl} />
                    ) : null}
                    {pending && fallback != null && <div style={FALLBACK_LAYER_STYLE}>{fallback}</div>}
                    <BridgeHost contexts={contexts}>
                        <CanvasRuntime
                            canvas={canvasEl}
                            presets={presets}
                            frameloop={frameloop}
                            physics={physics}
                            decoders={decoders}
                            deviceTypes={deviceTypes}
                            graphicsDeviceOptions={graphicsDeviceOptions}
                            createDevice={createDevice}
                            input={input}
                            pickOnFrame={pickOnFrame}
                            pickingBackend={pickingBackend}
                            maxPixelRatio={maxPixelRatio}
                            holdClockUntilReady={holdClockUntilReady}
                            contexts={contexts}
                            overlayStore={overlayStore}
                            pending={pending}
                            onPending={setPending}
                            onReady={onReady}
                            onError={onError}
                        >
                            {children}
                        </CanvasRuntime>
                    </BridgeHost>
                </>
            )}
        </div>
    );
}
