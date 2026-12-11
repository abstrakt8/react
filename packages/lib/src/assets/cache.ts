import { Asset, TEXTURETYPE_RGBE, TEXTURETYPE_RGBP } from 'playcanvas';
import type { AppBase } from 'playcanvas';

import { getContainerForApp } from '../reconciler/create-root.ts';

import { ensureDecodersForType } from './decoders.ts';
import type { DecoderConfig } from './decoders.ts';

export interface SogsDescriptor {
    url: string;
    contents?: unknown;
    mapUrl?: (url: string) => string;
    [key: string]: unknown;
}

export type AssetSource = string | SogsDescriptor;

export interface AssetStatus {
    readonly status: 'idle' | 'loading' | 'loaded' | 'error';
    readonly progress: number;
    readonly asset: Asset | null;
    readonly error: unknown;
}

export interface AssetOptions {
    file?: Record<string, unknown>;
    data?: Record<string, unknown>;
    options?: Record<string, unknown>;
    gcTime?: number;
    lazy?: boolean;
    encoding?: 'rgbe' | 'rgbp';
    decoders?: DecoderConfig;
}

export interface AssetEntry {
    readonly key: string;
    readonly asset: Asset;
    readonly promise: Promise<Asset>;
    readonly getStatus: () => AssetStatus;
    readonly subscribe: (listener: () => void) => () => void;
}

type AssetTypeArg = ConstructorParameters<typeof Asset>[1];
type AssetFileArg = ConstructorParameters<typeof Asset>[2];
type AssetOptionsArg = ConstructorParameters<typeof Asset>[4];

const DEFAULT_GC_TIME = 5000;

const refIds = new WeakMap<object, number>();
let nextRefId = 1;

function getRefId(value: object): number {
    let id = refIds.get(value);
    if (id === undefined) {
        id = nextRefId++;
        refIds.set(value, id);
    }
    return id;
}

function isPlainObject(value: object): value is Record<string, unknown> {
    const proto = Object.getPrototypeOf(value) as unknown;
    return proto === Object.prototype || proto === null;
}

function normalizeForKey(value: unknown, ancestors: Set<object>): unknown {
    if (value === null || typeof value === 'boolean' || typeof value === 'string') {
        return value;
    }
    if (typeof value === 'number') {
        if (Object.is(value, -0)) {
            return 0;
        }
        return Number.isFinite(value) ? value : { __num: String(value) };
    }
    if (typeof value === 'bigint') {
        return { __bigint: value.toString() };
    }
    if (typeof value === 'symbol') {
        return { __symbol: String(value) };
    }
    if (typeof value === 'function') {
        return { __fn: getRefId(value) };
    }
    if (typeof value !== 'object') {
        return undefined;
    }

    if (value instanceof Date) {
        return { __date: Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString() };
    }
    if (value instanceof RegExp) {
        return { __regexp: value.toString() };
    }
    if (value instanceof URL) {
        return { __url: value.href };
    }

    if (Array.isArray(value)) {
        if (ancestors.has(value)) {
            return { __cycle: getRefId(value) };
        }
        ancestors.add(value);
        const normalized: unknown[] = [];
        for (let i = 0; i < value.length; i++) {
            normalized.push(normalizeForKey(value[i], ancestors));
        }
        ancestors.delete(value);
        return normalized;
    }

    if (!isPlainObject(value)) {
        return { __ref: getRefId(value) };
    }

    if (ancestors.has(value)) {
        return { __cycle: getRefId(value) };
    }

    ancestors.add(value);
    const keys = Object.keys(value).sort();
    const sorted: Record<string, unknown> = {};
    for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        const propValue = value[key];
        if (propValue !== undefined) {
            sorted[key] = normalizeForKey(propValue, ancestors);
        }
    }
    ancestors.delete(value);
    return sorted;
}

function normalizeOptionalRecord(
    record: Record<string, unknown> | undefined,
    ancestors: Set<object>
): Record<string, unknown> | undefined {
    if (!record) {
        return undefined;
    }
    const normalized = normalizeForKey(record, ancestors) as Record<string, unknown>;
    return Object.keys(normalized).length > 0 ? normalized : undefined;
}

/**
 * Expands high-level asset options (such as HDR texture `encoding`) into
 * canonical PlayCanvas `Asset` constructor data before cache-keying.
 */
export function expandAssetOptions(type: string, options?: AssetOptions): AssetOptions {
    if (!options) {
        return {};
    }
    if (type === 'texture' && (options.encoding === 'rgbe' || options.encoding === 'rgbp')) {
        const textureType = options.encoding === 'rgbe' ? TEXTURETYPE_RGBE : TEXTURETYPE_RGBP;
        const { encoding: _encoding, ...rest } = options;
        return {
            ...rest,
            data: {
                type: textureType,
                mipmaps: false,
                minfilter: 'nearest',
                magfilter: 'nearest',
                srgb: false,
                addressv: 'clamp',
                ...options.data
            }
        };
    }
    return options;
}

/**
 * Computes a deterministic cache key for an asset request.
 * Recursively sorts nested object keys and assigns stable WeakMap IDs to
 * non-serializable callbacks and binary/class-instance payloads.
 */
export function canonicalCacheKey(src: AssetSource, type: string, options?: AssetOptions): string {
    const expanded = expandAssetOptions(type, options);
    const ancestors = new Set<object>();

    const payload: Record<string, unknown> = {
        src: normalizeForKey(src, ancestors),
        type
    };

    const file = normalizeOptionalRecord(expanded.file, ancestors);
    if (file) {
        payload.file = file;
    }
    const data = normalizeOptionalRecord(expanded.data, ancestors);
    if (data) {
        payload.data = data;
    }
    const assetOptions = normalizeOptionalRecord(expanded.options, ancestors);
    if (assetOptions) {
        payload.options = assetOptions;
    }

    return JSON.stringify(payload);
}

function buildAssetInit(
    src: AssetSource,
    expanded: AssetOptions
): {
    name: string;
    file: Record<string, unknown>;
    data: Record<string, unknown>;
    options: Record<string, unknown>;
} {
    if (typeof src === 'string') {
        return {
            name: src,
            file: { url: src, ...(expanded.file ?? {}) },
            data: { ...(expanded.data ?? {}) },
            options: { ...(expanded.options ?? {}) }
        };
    }

    const { url, contents, mapUrl, ...extra } = src;
    const file: Record<string, unknown> = {
        url,
        ...(contents !== undefined ? { contents } : {}),
        ...(expanded.file ?? {})
    };
    const data: Record<string, unknown> = {
        ...extra,
        ...(expanded.data ?? {})
    };
    const options: Record<string, unknown> = {
        ...(mapUrl !== undefined ? { mapUrl } : {}),
        ...(expanded.options ?? {})
    };

    return { name: url, file, data, options };
}

function noop(): void {
    // Intentionally empty.
}

interface CacheRecord {
    readonly key: string;
    readonly type: string;
    readonly asset: Asset;
    readonly listeners: Set<() => void>;
    gcTime: number;
    refCount: number;
    gcTimer: ReturnType<typeof setTimeout> | null;
    status: AssetStatus;
    promise: Promise<Asset>;
    resolvePromise: ((asset: Asset) => void) | null;
    rejectPromise: ((error: unknown) => void) | null;
    loadStarted: boolean;
    cleanupListeners: () => void;
    readonly entry: AssetEntry;
}

/**
 * Per-`AppBase` ref-counted asset cache with grace-period GC, StrictMode
 * lease stability, lazy registration, and aggregate loading progress tracking.
 */
export class AssetCache {
    private readonly _app: AppBase;
    private readonly _entries = new Map<string, CacheRecord>();
    private readonly _activeBatch = new Set<CacheRecord>();
    private readonly _progressListeners = new Set<() => void>();
    private _progress = 1;
    private _progressNotifyScheduled = false;
    private _acquiringDepth = 0;
    private _destroyed = false;

    constructor(app: AppBase) {
        this._app = app;
        app.once('destroy', this._handleAppDestroy);
    }

    private readonly _handleAppDestroy = (): void => {
        this.dispose();
    };

    /**
     * Acquires (or reuses) a cached asset entry for `(src, type, options)`.
     */
    acquire(src: AssetSource, type: string, options?: AssetOptions): AssetEntry {
        this._acquiringDepth++;
        try {
            const expanded = expandAssetOptions(type, options);
            const key = canonicalCacheKey(src, type, expanded);
            const incomingGcTime = expanded.gcTime;
            const isLazy = expanded.lazy === true;

            const existing = this._entries.get(key);
            if (existing) {
                if (incomingGcTime !== undefined) {
                    existing.gcTime = Math.max(existing.gcTime, incomingGcTime);
                }
                if (existing.status.status !== 'error' && existing.gcTimer !== null) {
                    clearTimeout(existing.gcTimer);
                    existing.gcTimer = null;
                }
                if (!isLazy && !existing.loadStarted && existing.status.status === 'idle') {
                    this._startLoad(existing, expanded.decoders);
                } else if (
                    existing.refCount === 0 &&
                    existing.status.status === 'loaded' &&
                    Number.isFinite(existing.gcTime) &&
                    !this._destroyed
                ) {
                    const grace = existing.gcTime > 0 ? existing.gcTime : 50;
                    existing.gcTimer = setTimeout(() => {
                        this._evict(key);
                    }, grace);
                }
                return existing.entry;
            }

            const init = buildAssetInit(src, expanded);
            // WORKAROUND(playcanvas): PlayCanvas 2.24 `Asset` constructor d.ts types `file.contents`
            // strictly as `ArrayBuffer` and `options` only as `{ crossOrigin }`, while runtime parsers
            // (SogParser, PlyParser, TextureHandler) accept `Response`/JSON `contents` and `options.mapUrl`.
            const asset = new Asset(
                init.name,
                type as AssetTypeArg,
                init.file as AssetFileArg,
                init.data,
                init.options as AssetOptionsArg
            );
            asset.preload = false;

            const listeners = new Set<() => void>();
            const initialStatus: AssetStatus = {
                status: 'idle',
                progress: 0,
                asset: null,
                error: null
            };

            const record: CacheRecord = {
                key,
                type,
                asset,
                listeners,
                gcTime: incomingGcTime ?? DEFAULT_GC_TIME,
                refCount: 0,
                gcTimer: null,
                status: initialStatus,
                promise: Promise.resolve(asset),
                resolvePromise: null,
                rejectPromise: null,
                loadStarted: false,
                cleanupListeners: noop,
                entry: null as unknown as AssetEntry
            };

            const getStatus = (): AssetStatus => record.status;
            const subscribe = (listener: () => void): (() => void) => {
                record.listeners.add(listener);
                return () => {
                    record.listeners.delete(listener);
                };
            };

            // Expose `promise` as a getter so transitioning a previously lazy entry to eager loading
            // reflects the active loading promise on the same entry handle.
            (record as { entry: AssetEntry }).entry = {
                key,
                asset,
                get promise(): Promise<Asset> {
                    return record.promise;
                },
                getStatus,
                subscribe
            };

            this._attachAssetListeners(record);
            this._entries.set(key, record);
            this._app.assets.add(asset);

            if (!isLazy) {
                this._startLoad(record, expanded.decoders);
            }

            return record.entry;
        } finally {
            this._acquiringDepth--;
        }
    }

    /**
     * Increments the active lease count for a cached entry and cancels any pending GC timer.
     */
    retain(key: string): void {
        const record = this._entries.get(key);
        if (!record) {
            return;
        }
        record.refCount++;
        if (record.gcTimer !== null) {
            clearTimeout(record.gcTimer);
            record.gcTimer = null;
        }
    }

    /**
     * Decrements the active lease count for a cached entry and schedules eviction
     * after `gcTime` once `refCount` reaches `0`.
     */
    release(key: string): void {
        const record = this._entries.get(key);
        if (!record) {
            return;
        }
        if (record.refCount > 0) {
            record.refCount--;
        }
        if (record.refCount === 0 && Number.isFinite(record.gcTime) && !this._destroyed) {
            // Never evict an in-flight load: a concurrent suspended `useAsset` consumer has
            // not committed its `retain()` yet. `onLoad`/`onError` will schedule eviction if
            // `refCount` is still `0` once the load settles.
            if (record.status.status === 'loading') {
                return;
            }
            if (record.gcTimer !== null) {
                clearTimeout(record.gcTimer);
            }
            const delay = record.status.status === 'error' ? 0 : record.gcTime;
            record.gcTimer = setTimeout(() => {
                this._evict(key);
            }, delay);
        }
    }

    /**
     * Returns an existing cached entry by canonical key, if present.
     */
    get(key: string): AssetEntry | undefined {
        return this._entries.get(key)?.entry;
    }

    /**
     * Returns whether an entry exists in the cache for the given canonical key.
     */
    has(key: string): boolean {
        return this._entries.has(key);
    }

    /**
     * Returns the current aggregate loading progress (`0..1`) across active loads.
     * Returns `1` when no assets are actively loading.
     */
    getProgress(): number {
        return this._progress;
    }

    /**
     * Subscribes to aggregate loading progress changes.
     */
    subscribeProgress(listener: () => void): () => void {
        this._progressListeners.add(listener);
        return () => {
            this._progressListeners.delete(listener);
        };
    }

    /**
     * Cancels all pending GC timers and detaches listeners.
     */
    dispose(): void {
        if (this._destroyed) {
            return;
        }
        this._destroyed = true;
        this._progressNotifyScheduled = false;
        for (const record of this._entries.values()) {
            if (record.gcTimer !== null) {
                clearTimeout(record.gcTimer);
                record.gcTimer = null;
            }
            record.cleanupListeners();
            record.listeners.clear();
        }
        this._entries.clear();
        this._activeBatch.clear();
        this._progressListeners.clear();
        cacheByApp.delete(this._app);
    }

    private _attachAssetListeners(record: CacheRecord): void {
        const { asset } = record;

        const onProgress = (received: number, total?: number): void => {
            if (record.status.status !== 'loading' && record.status.status !== 'idle') {
                return;
            }
            let ratio: number;
            if (typeof received !== 'number' || !Number.isFinite(received)) {
                return;
            }
            if (total === undefined) {
                ratio = Math.max(0, Math.min(1, received));
            } else if (typeof total === 'number' && Number.isFinite(total) && total > 0) {
                ratio = Math.max(0, Math.min(1, received / total));
            } else {
                return;
            }
            if (record.status.status === 'loading' && Object.is(record.status.progress, ratio)) {
                return;
            }
            record.status = {
                status: 'loading',
                progress: ratio,
                asset: null,
                error: null
            };
            this._activeBatch.add(record);
            this._notifyEntry(record);
            this._recomputeProgress();
            // If no consumer retained the entry (e.g. a suspended component unmounted or
            // concurrent render aborted before completion), schedule GC after a grace window
            // so waking Suspense commits can still retain synchronously while abandoned loads
            // reclaim VRAM cleanly.
            if (record.refCount === 0 && Number.isFinite(record.gcTime) && !this._destroyed) {
                if (record.gcTimer !== null) {
                    clearTimeout(record.gcTimer);
                }
                const grace = record.gcTime > 0 ? record.gcTime : 50;
                record.gcTimer = setTimeout(() => {
                    this._evict(record.key);
                }, grace);
            }
        };

        const onLoad = (): void => {
            record.loadStarted = true;
            record.status = {
                status: 'loaded',
                progress: 1,
                asset,
                error: null
            };
            const resolve = record.resolvePromise;
            record.resolvePromise = null;
            record.rejectPromise = null;
            if (resolve) {
                resolve(asset);
            } else {
                record.promise = Promise.resolve(asset);
            }
            this._notifyEntry(record);
            this._recomputeProgress();
            // If no consumer retained the entry (e.g. a suspended component unmounted or
            // concurrent render aborted before completion), schedule GC after a grace window
            // so waking Suspense commits can still retain synchronously while abandoned loads
            // reclaim VRAM cleanly.
            if (record.refCount === 0 && Number.isFinite(record.gcTime) && !this._destroyed) {
                if (record.gcTimer !== null) {
                    clearTimeout(record.gcTimer);
                }
                const grace = record.gcTime > 0 ? record.gcTime : 50;
                record.gcTimer = setTimeout(() => {
                    this._evict(record.key);
                }, grace);
            }
        };

        const onError = (err: unknown): void => {
            const error = err ?? new Error(`Failed to load asset: ${asset.name}`);
            record.loadStarted = true;
            record.status = {
                status: 'error',
                progress: record.status.progress,
                asset: null,
                error
            };
            const reject = record.rejectPromise;
            record.resolvePromise = null;
            record.rejectPromise = null;
            if (reject) {
                reject(error);
            } else {
                const rejected = Promise.reject(error);
                rejected.catch(noop);
                record.promise = rejected;
            }
            this._notifyEntry(record);
            this._recomputeProgress();
            if (record.refCount === 0 && Number.isFinite(record.gcTime) && !this._destroyed) {
                if (record.gcTimer !== null) {
                    clearTimeout(record.gcTimer);
                }
                record.gcTimer = setTimeout(() => {
                    this._evict(record.key);
                }, 0);
            }
        };

        asset.on('progress', onProgress);
        asset.on('load', onLoad);
        asset.on('error', onError);

        record.cleanupListeners = () => {
            asset.off('progress', onProgress);
            asset.off('load', onLoad);
            asset.off('error', onError);
        };
    }

    private _startLoad(record: CacheRecord, decoders: DecoderConfig | undefined): void {
        record.loadStarted = true;
        record.status = {
            status: 'loading',
            progress: 0,
            asset: null,
            error: null
        };

        let resolveFn: ((asset: Asset) => void) | null = null;
        let rejectFn: ((error: unknown) => void) | null = null;
        const promise = new Promise<Asset>((resolve, reject) => {
            resolveFn = resolve;
            rejectFn = reject;
        });
        // Prevent unhandledRejection when an asset fails while observed only via useAssetStatus().
        // Consumers awaiting `entry.promise` or passing it to React `use()` still receive the rejection.
        promise.catch(noop);

        record.promise = promise;
        record.resolvePromise = resolveFn;
        record.rejectPromise = rejectFn;

        this._activeBatch.add(record);
        ensureDecodersForType(record.type, decoders);
        this._app.assets.load(record.asset);

        // If `app.assets.load` resolved/errored synchronously, handlers already updated progress.
        if (record.status.status === 'loading') {
            this._recomputeProgress();
        }
    }

    private _evict(key: string): void {
        const record = this._entries.get(key);
        if (!record || record.refCount > 0) {
            return;
        }
        if (record.gcTimer !== null) {
            clearTimeout(record.gcTimer);
            record.gcTimer = null;
        }
        this._entries.delete(key);
        this._activeBatch.delete(record);
        record.cleanupListeners();

        if (!this._destroyed) {
            // Unload before removing from AssetRegistry so PlayCanvas fires `unload:${id}`
            // and clears ResourceLoader's internal cache while `asset.registry` is still bound.
            record.asset.unload();
            this._app.assets?.remove(record.asset);
            this._recomputeProgress();
        }
    }

    private _notifyEntry(record: CacheRecord): void {
        for (const listener of Array.from(record.listeners)) {
            listener();
        }
    }

    private _recomputeProgress(): void {
        let nextProgress = 1;
        if (this._activeBatch.size > 0) {
            let sum = 0;
            let hasPending = false;
            for (const record of this._activeBatch) {
                if (record.status.status === 'loading') {
                    hasPending = true;
                    sum += record.status.progress;
                } else {
                    sum += 1;
                }
            }
            if (hasPending) {
                nextProgress = Math.max(0, Math.min(1, sum / this._activeBatch.size));
            } else {
                nextProgress = 1;
                this._activeBatch.clear();
            }
        }

        if (Object.is(this._progress, nextProgress)) {
            return;
        }
        this._progress = nextProgress;

        if (this._acquiringDepth > 0) {
            // Defer store/subscriber notifications when triggered during React render (`acquire`)
            // so sibling `useLoadingProgress()` subscribers never receive updates mid-render.
            if (!this._progressNotifyScheduled) {
                this._progressNotifyScheduled = true;
                queueMicrotask(() => {
                    this._progressNotifyScheduled = false;
                    if (!this._destroyed) {
                        this._flushProgressNotifications();
                    }
                });
            }
        } else {
            this._flushProgressNotifications();
        }
    }

    private _flushProgressNotifications(): void {
        const container = getContainerForApp(this._app);
        container?.store?.setState({ loadingProgress: this._progress });
        for (const listener of Array.from(this._progressListeners)) {
            listener();
        }
    }
}

const cacheByApp = new WeakMap<AppBase, AssetCache>();

/**
 * Returns the `AssetCache` associated with a PlayCanvas `AppBase` instance,
 * creating one lazily on first access.
 */
export function getAssetCache(app: AppBase): AssetCache {
    let cache = cacheByApp.get(app);
    if (!cache) {
        cache = new AssetCache(app);
        cacheByApp.set(app, cache);
    }
    return cache;
}

/**
 * Imperatively warms an asset into the per-app `AssetCache` with `gcTime: Infinity`.
 */
export function preloadAsset(app: AppBase, src: AssetSource, type: string, options?: AssetOptions): Promise<Asset> {
    const cache = getAssetCache(app);
    const entry = cache.acquire(src, type, {
        ...options,
        lazy: false,
        gcTime: Infinity
    });
    return entry.promise;
}
