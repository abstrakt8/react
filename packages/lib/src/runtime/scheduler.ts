import type { AppBase, AssetRegistry, GraphicsDevice } from 'playcanvas';

import type { FrameSchedulerOptions, FrameloopMode, SchedulerLike } from './types.ts';

type TickFn = AppBase['tick'];
type RequestAnimationFrameMethod = () => void;

const PASSIVE_LISTENER_OPTIONS: AddEventListenerOptions = { passive: true };

function hasRaf(): boolean {
    return typeof requestAnimationFrame === 'function' && typeof cancelAnimationFrame === 'function';
}

function getNow(): number {
    return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}

export class FrameScheduler implements SchedulerLike {
    private readonly _app: AppBase;
    private readonly _nativeTick: TickFn;
    private readonly _nativeRequestAnimationFrame: RequestAnimationFrameMethod;
    private readonly _hadOwnRequestAnimationFrame: boolean;
    private readonly _pauseWhenHidden: boolean;
    private readonly _attachInputListeners: boolean;

    private _mode: FrameloopMode;
    private _visible = true;
    private _pendingFrames = 0;
    private _rafId: number | null = null;
    private _inNativeTick = false;
    private _disposed = false;

    private _demandListenersAttached = false;
    private _visibilityListenerAttached = false;
    private _attachedDevice: GraphicsDevice | null = null;
    private _attachedAssets: AssetRegistry | null = null;
    private _attachedCanvas: EventTarget | null = null;

    constructor(app: AppBase, options?: FrameSchedulerOptions) {
        this._app = app;
        this._mode = options?.mode ?? 'always';
        this._pauseWhenHidden = options?.pauseWhenHidden ?? true;
        this._attachInputListeners = options?.attachInputListeners ?? true;

        if (
            this._pauseWhenHidden &&
            typeof document !== 'undefined' &&
            typeof document.addEventListener === 'function'
        ) {
            if (typeof document.visibilityState === 'string') {
                this._visible = document.visibilityState !== 'hidden';
            }
            document.addEventListener('visibilitychange', this._onVisibilityChange);
            this._visibilityListenerAttached = true;
        }

        // WORKAROUND(playcanvas): AppBase.autoRender=false still spins rAF + app.update(dt) every frame,
        // and AppBase.tick is an own-property arrow function that unconditionally calls requestAnimationFrame().
        // Wrap both app.tick and app.requestAnimationFrame so demand/manual modes stay at 0% CPU/GPU when idle.
        this._nativeTick = app.tick;
        this._hadOwnRequestAnimationFrame = Object.prototype.hasOwnProperty.call(app, 'requestAnimationFrame');
        this._nativeRequestAnimationFrame = app.requestAnimationFrame;

        const hadPendingRaf = app.frameRequestId != null;

        app.tick = this._wrappedTick;
        app.requestAnimationFrame = this._wrappedRequestAnimationFrame;
        app.once('destroy', this._onAppDestroy);

        if (this._mode === 'always') {
            app.autoRender = true;
            if (hadPendingRaf) {
                this._cancelRaf();
                if (!this._isPaused()) {
                    this._scheduleRaf();
                }
            }
        } else if (this._mode === 'demand') {
            app.autoRender = false;
            this._cancelRaf();
            this._attachDemandListeners();
        } else {
            app.autoRender = false;
            this._cancelRaf();
        }
    }

    get mode(): FrameloopMode {
        return this._mode;
    }

    invalidate = (frames = 1): void => {
        if (this._disposed || this._mode !== 'demand') {
            return;
        }
        if (typeof frames !== 'number' || Number.isNaN(frames) || frames <= 0) {
            return;
        }

        const count = Math.ceil(frames);
        const wasIdle = this._pendingFrames === 0 && this._rafId === null && !this._inNativeTick;
        if (count > this._pendingFrames) {
            this._pendingFrames = count;
        }
        this._app.renderNextFrame = true;

        if (!this._inNativeTick && !this._isPaused()) {
            if (wasIdle) {
                this._app._time = getNow();
            }
            this._scheduleRaf();
        }
    };

    advance = (dt: number, shouldRender = true): void => {
        if (this._disposed) {
            return;
        }
        this._app.fire('frameupdate', dt * 1000);
        this._app.update(dt);
        if (shouldRender) {
            this._app.render();
        }
    };

    setMode = (mode: FrameloopMode): void => {
        if (this._disposed || this._mode === mode) {
            return;
        }

        const prevMode = this._mode;
        this._mode = mode;

        if (prevMode === 'demand') {
            if (this._visibilityListenerAttached && typeof document !== 'undefined') {
                document.removeEventListener('visibilitychange', this._onVisibilityChange);
                this._visibilityListenerAttached = false;
            }

            this._detachDemandListeners();
        }

        if (mode === 'always') {
            this._pendingFrames = 0;
            this._app.autoRender = true;
            if (!this._isPaused()) {
                this._app._time = getNow();
                if (!this._inNativeTick) {
                    this._scheduleRaf();
                }
            }
        } else if (mode === 'demand') {
            this._app.autoRender = false;
            this._cancelRaf();
            this._attachDemandListeners();
            if ((this._pendingFrames > 0 || this._app.renderNextFrame) && !this._isPaused() && !this._inNativeTick) {
                this._scheduleRaf();
            }
        } else {
            this._pendingFrames = 0;
            this._app.autoRender = false;
            this._cancelRaf();
        }
    };

    setVisible = (visible: boolean): void => {
        if (this._disposed || this._visible === visible) {
            return;
        }
        this._visible = visible;

        if (!this._pauseWhenHidden) {
            return;
        }

        if (!visible) {
            this._cancelRaf();
            return;
        }

        this._app._time = getNow();

        if (this._inNativeTick) {
            return;
        }

        if (this._mode === 'always') {
            this._scheduleRaf();
        } else if (this._mode === 'demand' && (this._pendingFrames > 0 || this._app.renderNextFrame)) {
            this._scheduleRaf();
        }
    };

    dispose = (): void => {
        if (this._disposed) {
            return;
        }
        this._disposed = true;

        if (typeof this._app.off === 'function') {
            this._app.off('destroy', this._onAppDestroy);
        }

        if (this._visibilityListenerAttached && typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', this._onVisibilityChange);
            this._visibilityListenerAttached = false;
        }

        this._detachDemandListeners();
        this._cancelRaf();

        this._app.tick = this._nativeTick;
        if (this._hadOwnRequestAnimationFrame) {
            this._app.requestAnimationFrame = this._nativeRequestAnimationFrame;
        } else {
            delete (this._app as { requestAnimationFrame?: RequestAnimationFrameMethod }).requestAnimationFrame;
        }
    };

    private _isPaused(): boolean {
        return this._pauseWhenHidden && !this._visible;
    }

    private _isXrActive(): boolean {
        return Boolean(this._app.xr?.session);
    }

    private readonly _onAppDestroy = (): void => {
        this.dispose();
    };

    private readonly _onVisibilityChange = (): void => {
        if (typeof document !== 'undefined' && typeof document.visibilityState === 'string') {
            this.setVisible(document.visibilityState !== 'hidden');
        }
    };

    private readonly _wrappedRequestAnimationFrame: RequestAnimationFrameMethod = () => {
        if (this._disposed) {
            return;
        }
        if (this._isXrActive()) {
            this._nativeRequestAnimationFrame.call(this._app);
            return;
        }
        if (this._mode === 'manual' || this._isPaused()) {
            return;
        }
        if (this._mode === 'demand') {
            // While inside nativeTick, defer re-scheduling until post-tick state is evaluated.
            if (this._inNativeTick) {
                return;
            }
            if (this._pendingFrames <= 0 && !this._app.renderNextFrame) {
                return;
            }
        }
        this._scheduleRaf();
    };

    private readonly _wrappedTick: TickFn = (timestamp, xrFrame) => {
        if (this._disposed) {
            this._cancelRaf();
            return;
        }

        this._rafId = null;

        if (this._isXrActive()) {
            // Ensure XR frames still render even when frameloop === 'demand' (autoRender === false).
            this._app.renderNextFrame = true;
            this._inNativeTick = true;
            try {
                this._nativeTick(timestamp, xrFrame);
            } finally {
                this._inNativeTick = false;
            }
            return;
        }

        if (this._mode === 'manual' || this._isPaused()) {
            this._cancelNativeRaf();
            return;
        }

        if (this._mode === 'demand') {
            if (this._pendingFrames <= 0 && !this._app.renderNextFrame) {
                this._cancelNativeRaf();
                return;
            }

            // Decrement before nativeTick so invalidate() calls inside update/scripts queue another frame.
            if (this._pendingFrames > 0) {
                this._pendingFrames--;
            }
            this._app.renderNextFrame = true;

            this._inNativeTick = true;
            try {
                this._nativeTick(timestamp, xrFrame);
            } finally {
                this._inNativeTick = false;
            }

            if (this._disposed) {
                this._cancelRaf();
                return;
            }

            if (this._isXrActive()) {
                return;
            }

            // Cancel any unconditional rAF queued by nativeTick or a custom tick implementation.
            this._cancelNativeRaf();

            const postMode = this.mode;
            if (postMode === 'demand' && !this._isPaused() && (this._pendingFrames > 0 || this._app.renderNextFrame)) {
                this._scheduleRaf();
            } else if (postMode === 'always' && !this._isPaused()) {
                this._scheduleRaf();
            }
            return;
        }

        // 'always' mode
        this._inNativeTick = true;
        try {
            this._nativeTick(timestamp, xrFrame);
        } finally {
            this._inNativeTick = false;
        }

        const postMode = this.mode;
        if (this._disposed || postMode === 'manual' || this._isPaused()) {
            this._cancelRaf();
        } else if (postMode === 'demand') {
            this._cancelNativeRaf();
            if (this._pendingFrames > 0 || this._app.renderNextFrame) {
                this._scheduleRaf();
            }
        }
    };

    private _scheduleRaf(): void {
        if (this._disposed) {
            return;
        }
        if (this._isXrActive()) {
            this._nativeRequestAnimationFrame.call(this._app);
            return;
        }
        if (this._rafId !== null) {
            return;
        }
        if (!hasRaf()) {
            return;
        }
        const id = requestAnimationFrame(this._app.tick);
        this._rafId = id;
        this._app.frameRequestId = id;
    }

    private _cancelNativeRaf(): void {
        if (this._isXrActive()) {
            return;
        }
        const appRaf = this._app.frameRequestId as number | null | undefined;
        if (appRaf != null && appRaf !== this._rafId) {
            if (hasRaf()) {
                cancelAnimationFrame(appRaf);
            }
            this._app.frameRequestId = null;
        }
    }

    private _cancelRaf(): void {
        if (this._rafId !== null) {
            if (hasRaf()) {
                cancelAnimationFrame(this._rafId);
            }
            if (this._app.frameRequestId === this._rafId) {
                this._app.frameRequestId = null;
            }
            this._rafId = null;
        }
        this._cancelNativeRaf();
    }

    private readonly _onAutoInvalidate = (): void => {
        this.invalidate(1);
    };

    private readonly _onInputInvalidate = (): void => {
        this.invalidate(2);
    };

    private readonly _onPointerMove = (event: Event): void => {
        if ((event as PointerEvent).buttons !== 0) {
            this.invalidate(2);
        }
    };

    private _attachDemandListeners(): void {
        if (this._demandListenersAttached) {
            return;
        }
        this._demandListenersAttached = true;

        const device = this._app.graphicsDevice;
        if (device && typeof device.on === 'function') {
            this._attachedDevice = device;
            device.on('resizecanvas', this._onAutoInvalidate);
            device.on('devicerestored', this._onAutoInvalidate);
        }

        const assets = this._app.assets;
        if (assets && typeof assets.on === 'function') {
            this._attachedAssets = assets;
            assets.on('load', this._onAutoInvalidate);
        }

        if (this._attachInputListeners) {
            const canvas = device?.canvas as EventTarget | undefined;
            if (
                canvas &&
                typeof canvas.addEventListener === 'function' &&
                typeof canvas.removeEventListener === 'function'
            ) {
                this._attachedCanvas = canvas;
                canvas.addEventListener('pointerdown', this._onInputInvalidate, PASSIVE_LISTENER_OPTIONS);
                canvas.addEventListener('pointermove', this._onPointerMove, PASSIVE_LISTENER_OPTIONS);
                canvas.addEventListener('wheel', this._onInputInvalidate, PASSIVE_LISTENER_OPTIONS);
                canvas.addEventListener('touchstart', this._onInputInvalidate, PASSIVE_LISTENER_OPTIONS);
                canvas.addEventListener('touchmove', this._onInputInvalidate, PASSIVE_LISTENER_OPTIONS);
                canvas.addEventListener('keydown', this._onInputInvalidate, PASSIVE_LISTENER_OPTIONS);
            }
        }
    }

    private _detachDemandListeners(): void {
        if (!this._demandListenersAttached) {
            return;
        }
        this._demandListenersAttached = false;

        const device = this._attachedDevice;
        if (device) {
            this._attachedDevice = null;
            if (typeof device.off === 'function') {
                device.off('resizecanvas', this._onAutoInvalidate);
                device.off('devicerestored', this._onAutoInvalidate);
            }
        }

        const assets = this._attachedAssets;
        if (assets) {
            this._attachedAssets = null;
            if (typeof assets.off === 'function') {
                assets.off('load', this._onAutoInvalidate);
            }
        }

        const canvas = this._attachedCanvas;
        if (canvas) {
            this._attachedCanvas = null;
            canvas.removeEventListener('pointerdown', this._onInputInvalidate);
            canvas.removeEventListener('pointermove', this._onPointerMove);
            canvas.removeEventListener('wheel', this._onInputInvalidate);
            canvas.removeEventListener('touchstart', this._onInputInvalidate);
            canvas.removeEventListener('touchmove', this._onInputInvalidate);
            canvas.removeEventListener('keydown', this._onInputInvalidate);
        }
    }
}

export function createFrameScheduler(app: AppBase, options?: FrameSchedulerOptions): FrameScheduler {
    return new FrameScheduler(app, options);
}
