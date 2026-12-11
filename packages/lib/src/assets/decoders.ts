import { basisInitialize, dracoInitialize, meshoptInitialize } from 'playcanvas';

export interface DecoderConfig {
    draco?: Record<string, unknown>;
    basis?: Record<string, unknown>;
    meshopt?: Record<string, unknown>;
}

interface StoredDecoderConfig {
    draco?: Record<string, unknown>;
    basis?: Record<string, unknown>;
    meshopt?: Record<string, unknown>;
}

let storedConfig: StoredDecoderConfig = {};
let dracoInitialized = false;
let basisInitialized = false;
let meshoptInitialized = false;

function hasConfiguredKeys(config: Record<string, unknown> | undefined): config is Record<string, unknown> {
    return config !== undefined && Object.keys(config).length > 0;
}

function mergeConfig(
    base: Record<string, unknown> | undefined,
    override: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
    if (!base && !override) {
        return undefined;
    }
    return { ...base, ...override };
}

/**
 * Merges and stores decoder configuration for lazy initialization.
 * Makes zero PlayCanvas calls at import or configuration time.
 */
export function configureDecoders(config: DecoderConfig): void {
    if (config.draco) {
        storedConfig.draco = { ...storedConfig.draco, ...config.draco };
    }
    if (config.basis) {
        storedConfig.basis = { ...storedConfig.basis, ...config.basis };
    }
    if (config.meshopt) {
        storedConfig.meshopt = { ...storedConfig.meshopt, ...config.meshopt };
    }
}

/**
 * Lazily initializes PlayCanvas decoders right before the first asset load
 * of a type that requires them (`container` for Draco/Meshopt/Basis,
 * `texture` for Basis). Safe in Node and environments without WASM URLs.
 */
export function ensureDecodersForType(assetType: string, override?: DecoderConfig): void {
    if (assetType === 'container') {
        if (!dracoInitialized) {
            const dracoCfg = mergeConfig(storedConfig.draco, override?.draco);
            // WORKAROUND(playcanvas): Only initialize Draco when explicitly configured: in
            // PlayCanvas 2.24, calling dracoInitialize() with no config eagerly fetches
            // "draco.wasm.js", and passing an empty config with lazyInit shadows WasmModule.getConfig.
            if (hasConfiguredKeys(dracoCfg) && typeof dracoInitialize === 'function') {
                dracoInitialized = true;
                try {
                    dracoInitialize({
                        ...dracoCfg,
                        lazyInit: (dracoCfg.lazyInit as boolean | undefined) ?? true
                    } as Parameters<typeof dracoInitialize>[0]);
                } catch {
                    // Guard against missing WASM/Worker support in non-browser runtimes.
                }
            }
        }

        if (!meshoptInitialized) {
            const meshoptCfg = mergeConfig(storedConfig.meshopt, override?.meshopt);
            if (hasConfiguredKeys(meshoptCfg) && typeof meshoptInitialize === 'function') {
                meshoptInitialized = true;
                try {
                    meshoptInitialize(meshoptCfg as Parameters<typeof meshoptInitialize>[0]);
                } catch {
                    // Guard against missing WASM/Worker support in non-browser runtimes.
                }
            }
        }
    }

    if (assetType === 'texture' || assetType === 'container') {
        if (!basisInitialized) {
            const basisCfg = mergeConfig(storedConfig.basis, override?.basis);
            if (hasConfiguredKeys(basisCfg) && typeof basisInitialize === 'function') {
                basisInitialized = true;
                try {
                    basisInitialize({
                        ...basisCfg,
                        lazyInit: (basisCfg.lazyInit as boolean | undefined) ?? true
                    } as Parameters<typeof basisInitialize>[0]);
                } catch {
                    // Guard against missing WASM/Worker support in non-browser runtimes.
                }
            }
        }
    }
}

/**
 * Resets stored decoder configuration and initialization flags for test isolation.
 */
export function resetDecodersForTests(): void {
    storedConfig = {};
    dracoInitialized = false;
    basisInitialized = false;
    meshoptInitialized = false;
}
