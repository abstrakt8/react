import { Asset, Color, Mat4, Quat, Vec2, Vec3, Vec4 } from 'playcanvas';

import { parseColorInto } from './color.ts';
import type { PropCoercion } from './types.ts';

type MathInstance = Color | Vec2 | Vec3 | Vec4 | Quat | Mat4;
type MathCoercion = 'color' | 'vec2' | 'vec3' | 'vec4' | 'quat' | 'mat4' | 'scale';

function isNumericArrayLike(value: unknown): value is ArrayLike<number> {
    if (Array.isArray(value)) {
        return true;
    }
    return ArrayBuffer.isView(value) && !(value instanceof DataView);
}

export function coerceVec2Into(value: unknown, out: Vec2): boolean {
    if (value instanceof Vec2) {
        out.copy(value);
        return true;
    }
    if (isNumericArrayLike(value)) {
        if (value.length < 2) return false;
        out.set(value[0], value[1]);
        return true;
    }
    if (value !== null && typeof value === 'object') {
        const obj = value as { x?: unknown; y?: unknown };
        if (typeof obj.x === 'number' && typeof obj.y === 'number') {
            out.set(obj.x, obj.y);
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
    if (isNumericArrayLike(value)) {
        if (value.length < 3) return false;
        out.set(value[0], value[1], value[2]);
        return true;
    }
    if (value !== null && typeof value === 'object') {
        const obj = value as { x?: unknown; y?: unknown; z?: unknown };
        if (typeof obj.x === 'number' && typeof obj.y === 'number' && typeof obj.z === 'number') {
            out.set(obj.x, obj.y, obj.z);
            return true;
        }
    }
    return false;
}

export function coerceScaleInto(value: unknown, out: Vec3): boolean {
    if (typeof value === 'number') {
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
    if (isNumericArrayLike(value)) {
        if (value.length < 4) return false;
        out.set(value[0], value[1], value[2], value[3]);
        return true;
    }
    if (value !== null && typeof value === 'object') {
        const obj = value as { x?: unknown; y?: unknown; z?: unknown; w?: unknown };
        if (
            typeof obj.x === 'number' &&
            typeof obj.y === 'number' &&
            typeof obj.z === 'number' &&
            typeof obj.w === 'number'
        ) {
            out.set(obj.x, obj.y, obj.z, obj.w);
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
    if (isNumericArrayLike(value)) {
        if (value.length === 4) {
            out.set(value[0], value[1], value[2], value[3]);
            return true;
        }
        if (value.length === 3) {
            out.setFromEulerAngles(value[0], value[1], value[2]);
            return true;
        }
        return false;
    }
    if (value !== null && typeof value === 'object') {
        const obj = value as { x?: unknown; y?: unknown; z?: unknown; w?: unknown };
        if (
            typeof obj.x === 'number' &&
            typeof obj.y === 'number' &&
            typeof obj.z === 'number' &&
            typeof obj.w === 'number'
        ) {
            out.set(obj.x, obj.y, obj.z, obj.w);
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
    if (isNumericArrayLike(value)) {
        if (value.length < 16) return false;
        const data = out.data;
        for (let i = 0; i < 16; i++) {
            data[i] = value[i];
        }
        return true;
    }
    return false;
}

export function coerceAssetId(value: unknown): unknown {
    if (value instanceof Asset) {
        return value.id;
    }
    return value;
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
 * Coerces a prop value into a freshly allocated PlayCanvas object.
 * Fresh allocation on React prop changes automatically prevents cross-instance
 * aliasing and defeats PlayCanvas `oldValue === newValue` setter early-outs.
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
 * Writes a coerced property to `target[key]` using a freshly allocated math object.
 */
export function writeCoercedProp(
    target: Record<string, unknown>,
    key: string,
    value: unknown,
    coercion: PropCoercion
): void {
    target[key] = coerceValueFresh(value, coercion);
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
 * Generic fallback for unlisted properties (`StandardMaterial`, `Camera`, `Button`,
 * `LayoutGroup`, `Scene`, `Sky`, `Fog`, custom `Script`s, future PlayCanvas classes):
 * detects PlayCanvas math instances via `instanceof` and assigns a freshly coerced
 * instance (preventing aliasing and `===` setter skips automatically).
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
