// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DockviewComponent } from '../dom/DockviewComponent';
import type { DockManagerState } from '../types/dock';
import { fakeWindow, flush } from './popoutTestUtils';

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

const start = (): DockManagerState => ({
  layout: { type: 'tabgroup', id: 'g', panels: ['a', 'b'], activePanel: 'a' },
  panels: new Map(['a', 'b'].map((id) => [id, { id, title: id }])),
  placements: new Map(['a', 'b'].map((id) => [id, { type: 'docked', groupId: 'g' }])),
  activePaneId: 'a', nextZIndex: 1,
});
const KEYS: KeyboardEventInit[] = [
  { key: 'z', ctrlKey: true }, { key: 'Z', ctrlKey: true, shiftKey: true }, { key: 'p', ctrlKey: true }, { key: 'w', ctrlKey: true }, { key: 'F11' },
  { key: 'F6', ctrlKey: true }, { key: 'F6', altKey: true }, { key: 'F7', altKey: true }, { key: 'Tab', ctrlKey: true },
  { key: 'PageDown', ctrlKey: true }, { key: 'PageUp', ctrlKey: true }, { key: 'ArrowRight', ctrlKey: true, shiftKey: true },
];

describe('keyboardShortcuts', () => {
  let el: HTMLElement, dock: DockviewComponent;
  const tab = (id: string) => el.querySelector<HTMLElement>(`[role="tab"][data-tab-id="${id}"]`)!;
  /** Whether the dock took the key. */
  const press = (init: KeyboardEventInit, on = tab('a')) => { const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }); on.dispatchEvent(e); return e.defaultPrevented; };
  const open = (keyboardShortcuts?: boolean) => { dock = new DockviewComponent(el, { initialState: start(), createContent: () => ({ dispose() {} }), keyboardShortcuts }); };
  beforeEach(() => { el = document.body.appendChild(document.createElement('div')); });
  afterEach(() => { dock.dispose(); el.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('false leaves every one of them to the app', () => {
    open(false);
    const before = dock.getState();
    expect(KEYS.filter((k) => press(k))).toEqual([]);
    expect(dock.getState()).toBe(before);
  });

  it('is on by default, and can be changed while running', () => {
    open();
    expect(press({ key: 'F11' })).toBe(true);
    dock.updateOptions({ keyboardShortcuts: false });
    expect(press({ key: 'F11' })).toBe(false);
    dock.updateOptions({ keyboardShortcuts: true });
    expect(press({ key: 'F11' })).toBe(true);
  });

  it('reaches the windows of popped-out panels', async () => {
    vi.stubGlobal('CSS', { escape: (s: string) => s }); // not in jsdom
    const win = fakeWindow();
    vi.spyOn(window, 'open').mockReturnValue(win as unknown as Window);
    open(false);
    await flush();
    expect(await dock.api.popoutPanel('a')).toBeTruthy();
    const inside = win.document.querySelector<HTMLElement>('.dock-popout-window')!;
    expect(KEYS.filter((k) => press(k, inside))).toEqual([]);
    dock.updateOptions({ keyboardShortcuts: true });
    expect(press({ key: 'z', ctrlKey: true }, inside)).toBe(true);
  });

  it.each([true, false])('the arrows along a tab strip show the tab they come to, and stay on it (%s)', (on) => {
    open(on);
    tab('a').focus();
    expect(press({ key: 'ArrowRight' })).toBe(true);
    expect(dock.getState().layout).toMatchObject({ activePanel: 'b' });
    expect(document.activeElement).toBe(tab('b'));
    press({ key: 'ArrowRight' }, tab('b'));
    expect(dock.getState().layout).toMatchObject({ activePanel: 'a' });
  });
});
