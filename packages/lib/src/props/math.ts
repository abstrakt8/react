import { Asset, Color, Mat4, Quat, Vec2, Vec3, Vec4 } from 'playcanvas';

import type { HostNode } from '../reconciler/host-types.ts';

import { parseColorInto } from './color.ts';
import type { MathWriteStrategy, PropCoercion } from './types.ts';

type MathInstance = Color | Vec2 | Vec3 | Vec4 | Quat | Mat4;
type MathCoercion = 'color' | 'vec2' | 'vec3' | 'vec4' | 'quat' | 'mat4' | 'scale';

interface PingPongSlot<T extends MathInstance> {
    a: T;
    b: T;
    flip: 0 | 1;
}

// Lazily allocated scratch math objects — zero PlayCanvas constructors at import time.
let _color: Color | null = null;
let _vec2: Vec2 | null = null;
let _vec3: Vec3 | null = null;
let _vec4: Vec4 | null = null;
let _quat: Quat | null = null;
let _mat4: Mat4 | null = null;

function getScratch(coercion: MathCoercion): MathInstance {
    switch (coercion) {
        case 'color':
            return (_color ??= new Color());
        case 'vec2':
            return (_vec2 ??= new Vec2());
        case 'vec3':
        case 'scale':
            return (_vec3 ??= new Vec3());
        case 'vec4':
            return (_vec4 ??= new Vec4());
        case 'quat':
            return (_quat ??= new Quat());
        case 'mat4':
            return (_mat4 ??= new Mat4());
    }
}

function createMathInstance(coercion: MathCoercion): MathInstance {
    switch (coercion) {
        case 'color':
            return new Color();
        case 'vec2':
            return new Vec2();
        case 'vec3':
        case 'scale':
            return new Vec3();
        case 'vec4':
            return new Vec4();
        case 'quat':
            return new Quat();
        case 'mat4':
            return new Mat4();
    }
}

export function coerceVec2Into(value: unknown, out: Vec2): boolean {
    if (value instanceof Vec2) {
        out.copy(value);
        return true;
    }
    if (Array.isArray(value)) {
        if (value.length >= 2 && typeof value[0] === 'number' && typeof value[1] === 'number') {
            out.set(value[0], value[1]);
            return true;
        }
        return false;
    }
    if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
        const arr = value as unknown as ArrayLike<number>;
        if (arr.length >= 2) {
            out.set(arr[0], arr[1]);
            return true;
        }
        return false;
    }
    if (value !== null && typeof value === 'object') {
        const v = value as { x?: unknown; y?: unknown };
        if (typeof v.x === 'number' && typeof v.y === 'number') {
            out.set(v.x, v.y);
            return true;
        }
    }
    return false;
}

export function coerceVec3Into(value: unknown, out: Vec3): boolean {
    if (value instanceof Vec3) {
        out.copy(value);
        return true;
    }
    if (Array.isArray(value)) {
        if (
            value.length >= 3 &&
            typeof value[0] === 'number' &&
            typeof value[1] === 'number' &&
            typeof value[2] === 'number'
        ) {
            out.set(value[0], value[1], value[2]);
            return true;
        }
        return false;
    }
    if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
        const arr = value as unknown as ArrayLike<number>;
        if (arr.length >= 3) {
            out.set(arr[0], arr[1], arr[2]);
            return true;
        }
        return false;
    }
    if (value !== null && typeof value === 'object') {
        const v = value as { x?: unknown; y?: unknown; z?: unknown };
        if (typeof v.x === 'number' && typeof v.y === 'number' && typeof v.z === 'number') {
            out.set(v.x, v.y, v.z);
            return true;
        }
    }
    return false;
}

export function coerceScaleInto(value: unknown, out: Vec3): boolean {
    if (typeof value === 'number' && Number.isFinite(value)) {
        out.set(value, value, value);
        return true;
    }
    return coerceVec3Into(value, out);
}

export function coerceVec4Into(value: unknown, out: Vec4): boolean {
    if (value instanceof Vec4) {
        out.copy(value);
        return true;
    }
    if (Array.isArray(value)) {
        if (
            value.length >= 4 &&
            typeof value[0] === 'number' &&
            typeof value[1] === 'number' &&
            typeof value[2] === 'number' &&
            typeof value[3] === 'number'
        ) {
            out.set(value[0], value[1], value[2], value[3]);
            return true;
        }
        return false;
    }
    if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
        const arr = value as unknown as ArrayLike<number>;
        if (arr.length >= 4) {
            out.set(arr[0], arr[1], arr[2], arr[3]);
            return true;
        }
        return false;
    }
    if (value !== null && typeof value === 'object') {
        const v = value as { x?: unknown; y?: unknown; z?: unknown; w?: unknown };
        if (typeof v.x === 'number' && typeof v.y === 'number' && typeof v.z === 'number' && typeof v.w === 'number') {
            out.set(v.x, v.y, v.z, v.w);
            return true;
        }
    }
    return false;
}

export function coerceQuatInto(value: unknown, out: Quat): boolean {
    if (value instanceof Quat) {
        out.copy(value);
        return true;
    }
    if (Array.isArray(value)) {
        if (
            value.length === 4 &&
            typeof value[0] === 'number' &&
            typeof value[1] === 'number' &&
            typeof value[2] === 'number' &&
            typeof value[3] === 'number'
        ) {
            out.set(value[0], value[1], value[2], value[3]);
            return true;
        }
        if (
            value.length === 3 &&
            typeof value[0] === 'number' &&
            typeof value[1] === 'number' &&
            typeof value[2] === 'number'
        ) {
            out.setFromEulerAngles(value[0], value[1], value[2]);
            return true;
        }
        return false;
    }
    if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
        const arr = value as unknown as ArrayLike<number>;
        if (arr.length === 4) {
            out.set(arr[0], arr[1], arr[2], arr[3]);
            return true;
        }
        if (arr.length === 3) {
            out.setFromEulerAngles(arr[0], arr[1], arr[2]);
            return true;
        }
        return false;
    }
    if (value !== null && typeof value === 'object') {
        const q = value as { x?: unknown; y?: unknown; z?: unknown; w?: unknown };
        if (typeof q.x === 'number' && typeof q.y === 'number' && typeof q.z === 'number' && typeof q.w === 'number') {
            out.set(q.x, q.y, q.z, q.w);
            return true;
        }
    }
    return false;
}

export function coerceMat4Into(value: unknown, out: Mat4): boolean {
    if (value instanceof Mat4) {
        out.copy(value);
        return true;
    }
    if (Array.isArray(value) || value instanceof Float32Array) {
        if (value.length === 16) {
            const dst = out.data;
            for (let i = 0; i < 16; i++) {
                dst[i] = value[i] as number;
            }
            return true;
        }
        return false;
    }
    return false;
}

export function coerceAssetId(value: unknown): unknown {
    if (value instanceof Asset) {
        return value.id;
    }
    return value;
}

function coerceInto(coercion: MathCoercion, value: unknown, out: MathInstance): boolean {
    switch (coercion) {
        case 'color':
            return parseColorInto(value, out as Color);
        case 'vec2':
            return coerceVec2Into(value, out as Vec2);
        case 'vec3':
            return coerceVec3Into(value, out as Vec3);
        case 'scale':
            return coerceScaleInto(value, out as Vec3);
        case 'vec4':
            return coerceVec4Into(value, out as Vec4);
        case 'quat':
            return coerceQuatInto(value, out as Quat);
        case 'mat4':
            return coerceMat4Into(value, out as Mat4);
    }
}

function isMathCoercion(coercion: PropCoercion): coercion is MathCoercion {
    return (
        coercion === 'color' ||
        coercion === 'vec2' ||
        coercion === 'vec3' ||
        coercion === 'vec4' ||
        coercion === 'quat' ||
        coercion === 'mat4' ||
        coercion === 'scale'
    );
}

/**
 * Coerces a prop value into a freshly allocated PlayCanvas object when needed
 * (used for atomic `addComponent(type, initData)` calls so PlayCanvas never
 * receives module scratch instances or mutates frozen React props).
 */
export function coerceValueFresh(value: unknown, coercion: PropCoercion): unknown {
    if (value === null || value === undefined) {
        return value;
    }
    if (coercion === 'assetId') {
        return coerceAssetId(value);
    }
    if (isMathCoercion(coercion)) {
        const fresh = createMathInstance(coercion);
        if (coerceInto(coercion, value, fresh)) {
            return fresh;
        }
    }
    return value;
}

/**
 * Writes a coerced property to `target[key]` using one of the aliasing-safe
 * PlayCanvas setter strategies (`copyOnSet`, `refInPlace`, `refPingPong`, `directMethod`).
 */
export function writeCoercedProp(
    target: Record<string, unknown>,
    key: string,
    value: unknown,
    coercion: PropCoercion,
    strategy: MathWriteStrategy,
    node: HostNode
): void {
    if (value === null || value === undefined) {
        target[key] = value;
        return;
    }

    if (coercion === 'assetId') {
        target[key] = coerceAssetId(value);
        return;
    }

    if (!isMathCoercion(coercion)) {
        target[key] = value;
        return;
    }

    if (strategy === 'refInPlace') {
        const pool = (node.mathPool ??= new Map<string, unknown>());
        let owned = pool.get(key) as MathInstance | undefined;
        if (owned === undefined) {
            owned = createMathInstance(coercion);
            pool.set(key, owned);
        }
        if (coerceInto(coercion, value, owned)) {
            target[key] = owned;
            return;
        }
        target[key] = value;
        return;
    }

    if (strategy === 'refPingPong') {
        const pool = (node.mathPool ??= new Map<string, unknown>());
        let ring = pool.get(key) as PingPongSlot<MathInstance> | undefined;
        if (ring === undefined) {
            ring = {
                a: createMathInstance(coercion),
                b: createMathInstance(coercion),
                flip: 0
            };
            pool.set(key, ring);
        }
        ring.flip = ring.flip === 0 ? 1 : 0;
        const slot = ring.flip === 0 ? ring.a : ring.b;
        if (coerceInto(coercion, value, slot)) {
            target[key] = slot;
            return;
        }
        target[key] = value;
        return;
    }

    // `copyOnSet` (and fallback for `directMethod`): populate lazy module scratch (0 allocations).
    const scratch = getScratch(coercion);
    if (coerceInto(coercion, value, scratch)) {
        target[key] = scratch;
        return;
    }
    target[key] = value;
}

function detectMathCoercion(current: unknown): MathCoercion | null {
    if (current instanceof Vec3) return 'vec3';
    if (current instanceof Color) return 'color';
    if (current instanceof Vec2) return 'vec2';
    if (current instanceof Vec4) return 'vec4';
    if (current instanceof Quat) return 'quat';
    if (current instanceof Mat4) return 'mat4';
    return null;
}

/**
 * Tier-2 `unknownFallback` strategy for unlisted properties (future PlayCanvas
 * classes or custom `Script`s):
 * - Inspects live `target[key]` for PlayCanvas math instances.
 * - If own writable data property (no prototype setter): mutates in place.
 * - If prototype setter / accessor exists: allocates a fresh math object so
 *   reference-storing setters or `===` early-outs never alias or miss updates.
 */
export function applyUnknownProp(target: Record<string, unknown>, key: string, value: unknown): void {
    if (value === null || value === undefined) {
        target[key] = value;
        return;
    }

    const current = target[key];
    if (current !== null && typeof current === 'object') {
        const mathKind = detectMathCoercion(current);
        if (mathKind !== null) {
            const own = Object.getOwnPropertyDescriptor(target, key);
            const isOwnDataProp =
                own !== undefined && own.get === undefined && own.set === undefined && own.writable !== false;
            if (isOwnDataProp) {
                if (!coerceInto(mathKind, value, current as MathInstance)) {
                    target[key] = value;
                }
                return;
            }
            const fresh = createMathInstance(mathKind);
            if (coerceInto(mathKind, value, fresh)) {
                target[key] = fresh;
                return;
            }
        }
    }

    target[key] = value;
}

/**
 * Snapshots a default property value so later mutations to the live engine
 * object cannot corrupt the saved baseline.
 */
export function cloneSnapshotValue(value: unknown): unknown {
    if (value === null || value === undefined || typeof value !== 'object') {
        return value;
    }
    if (Array.isArray(value)) {
        return value.slice();
    }
    if (ArrayBuffer.isView(value)) {
        if (value instanceof DataView) {
            return value;
        }
        return (value as unknown as { slice: () => unknown }).slice();
    }
    if (
        value instanceof Vec3 ||
        value instanceof Color ||
        value instanceof Vec2 ||
        value instanceof Vec4 ||
        value instanceof Quat ||
        value instanceof Mat4
    ) {
        return value.clone();
    }
    return value;
}
