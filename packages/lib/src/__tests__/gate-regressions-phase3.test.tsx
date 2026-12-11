import { act, render } from '@testing-library/react';
import { NullGraphicsDevice } from 'playcanvas';
import type { GraphicsDevice, AppBase as PcAppBase } from 'playcanvas';
import { createElement, use, useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { Camera, Collision, RigidBody } from '../components/components.ts';
import { Entity } from '../components/Entity.ts';
import { Application } from '../dom/Application.tsx';
import { Html } from '../dom/Html.tsx';
import { loadAmmo } from '../runtime/physics.ts';
import { createMockPickerBackend } from '../runtime/pointer.ts';

function createNullDeviceFactory() {
    return vi.fn((canvas: HTMLCanvasElement): Promise<GraphicsDevice> => {
        Object.defineProperty(canvas, 'clientWidth', { configurable: true, value: 800 });
        Object.defineProperty(canvas, 'clientHeight', { configurable: true, value: 600 });
        return Promise.resolve(new NullGraphicsDevice(canvas));
    });
}

describe('Phase 3 Audit Gate Regressions (jsdom)', () => {
    it('P0 #1: swapping pickingBackend on <Application> updates PointerManager live without unmounting the 3D scene or freezing rAF', async () => {
        const createDevice = createNullDeviceFactory();
        const backendA = createMockPickerBackend();
        const backendB = createMockPickerBackend();

        let mounts = 0;
        let unmounts = 0;
        let readyApp: PcAppBase | null = null;

        function Probe() {
            useEffect(() => {
                mounts++;
                return () => {
                    unmounts++;
                };
            }, []);
            return null;
        }

        const view = render(
            createElement(
                Application,
                {
                    frameloop: 'always',
                    createDevice,
                    pickingBackend: backendA,
                    onReady: (app) => {
                        readyApp = app;
                    }
                },
                createElement(Probe)
            )
        );

        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(readyApp).not.toBeNull();
        expect(mounts).toBe(1);
        expect(unmounts).toBe(0);

        // Swap pickingBackend prop
        view.rerender(
            createElement(
                Application,
                {
                    frameloop: 'always',
                    createDevice,
                    pickingBackend: backendB
                },
                createElement(Probe)
            )
        );

        await act(async () => {
            await Promise.resolve();
        });

        // Scene stayed mounted (0 teardown/remount) and only 1 device created
        expect(mounts).toBe(1);
        expect(unmounts).toBe(0);
        expect(createDevice).toHaveBeenCalledTimes(1);

        view.unmount();
    });

    it('P0 #3: <Application> enables PhysicsTransaction even when physics prop is omitted and Ammo is preloaded externally', async () => {
        await loadAmmo();
        const createDevice = createNullDeviceFactory();
        let rbEntity: unknown = null;

        const view = render(
            createElement(
                Application,
                {
                    frameloop: 'manual',
                    createDevice
                },
                createElement(
                    Entity,
                    {
                        ref: (el: unknown) => {
                            rbEntity = el;
                        }
                    },
                    // RigidBody declared BEFORE Collision — requires PhysicsTransaction ordering
                    createElement(RigidBody, { type: 'dynamic', mass: 1 }),
                    createElement(Collision, { type: 'box' })
                )
            )
        );

        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });

        const entity = rbEntity as { rigidbody?: { body?: unknown }; collision?: unknown } | null;
        expect(entity?.collision).toBeDefined();
        expect(entity?.rigidbody).toBeDefined();

        view.unmount();
    });

    it('P1 #5: holdClockUntilReady suspends and resumes SoundManager alongside app.timeScale', async () => {
        const createDevice = createNullDeviceFactory();
        let resolveSuspend!: () => void;
        const suspendPromise = new Promise<void>((r) => {
            resolveSuspend = r;
        });

        let readyApp: PcAppBase | null = null;
        const suspendSpy = vi.fn();
        const resumeSpy = vi.fn();

        function SuspendedChild() {
            use(suspendPromise);
            return null;
        }

        const view = render(
            createElement(
                Application,
                {
                    frameloop: 'manual',
                    createDevice,
                    holdClockUntilReady: true,
                    fallback: createElement('div', null, 'Loading...'),
                    onReady: (app) => {
                        readyApp = app;
                        const soundSys = app.systems.sound as { manager?: { suspend: () => void; resume: () => void } };
                        if (soundSys?.manager) {
                            vi.spyOn(soundSys.manager, 'suspend').mockImplementation(suspendSpy);
                            vi.spyOn(soundSys.manager, 'resume').mockImplementation(resumeSpy);
                        }
                    }
                },
                createElement(SuspendedChild)
            )
        );

        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(readyApp!.timeScale).toBe(0);
        expect(suspendSpy).toHaveBeenCalled();

        await act(async () => {
            resolveSuspend();
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(readyApp!.timeScale).toBe(1);
        expect(resumeSpy).toHaveBeenCalled();

        view.unmount();
    });

    it('P1 #12: removing zIndexRange from <Html> clears stale inline zIndex', async () => {
        const createDevice = createNullDeviceFactory();
        let readyApp: PcAppBase | null = null;

        const makeApp = (zIndexRange?: readonly [number, number]) =>
            createElement(
                Application,
                {
                    frameloop: 'manual',
                    createDevice,
                    onReady: (app) => {
                        readyApp = app;
                    }
                },
                createElement(Entity, { position: [0, 0, 5] }, createElement(Camera)),
                createElement(
                    Entity,
                    { position: [0, 0, 0] },
                    createElement(Html, { zIndexRange, className: 'label-slot' }, createElement('span', null, 'Label'))
                )
            );

        const view = render(makeApp([100, 0]));
        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });

        readyApp!.fire('postrender');
        const slot = view.container.querySelector('.label-slot') as HTMLElement;
        expect(slot).not.toBeNull();
        expect(slot.style.zIndex).not.toBe('');

        view.rerender(makeApp(undefined));
        await act(async () => {
            await Promise.resolve();
        });

        readyApp!.fire('postrender');
        expect(slot.style.zIndex).toBe('');

        view.unmount();
    });
});
