// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DockviewComponent, type DockviewComponentOptions } from '../dom/DockviewComponent';
import { dockReducer, canDrop } from '../reducer/dockReducer';
import { checkLayoutInvariants } from '../layout/layoutInvariants';
import type { DockManagerState, PanelConfig, Placement, TabGroupNode } from '../types/dock';

/** Groups x (a, b) and y (c, d) side by side; f floats and came from x. */
function makeState(config: Record<string, Partial<PanelConfig>> = {}, x: Partial<TabGroupNode> = {}): DockManagerState {
  const docked = { a: 'x', b: 'x', c: 'y', d: 'y' };
  return {
    layout: {
      type: 'split', id: 's', direction: 'horizontal', sizes: [50, 50],
      children: [{ type: 'tabgroup', id: 'x', panels: ['a', 'b'], activePanel: 'a', ...x }, { type: 'tabgroup', id: 'y', panels: ['c', 'd'], activePanel: 'c' }],
    },
    panels: new Map(['a', 'b', 'c', 'd', 'f'].map((id) => [id, { id, title: id.toUpperCase(), ...config[id] }])),
    placements: new Map<string, Placement>([
      ...Object.entries(docked).map(([id, groupId]) => [id, { type: 'docked', groupId }] as const),
      ['f', { type: 'floating', x: 10, y: 10, width: 300, height: 200, zIndex: 1, sourceGroupId: 'x' }] as const,
    ]),
    activePaneId: 'a', nextZIndex: 2,
  };
}
const groupOf = (s: DockManagerState, id: string) => { const p = s.placements.get(id); return p?.type === 'docked' ? p.groupId : p?.type; };

describe('docking rules in the state', () => {
  it('a locked group lets nothing out, not even to an edge or a split of its own', () => {
    const s = makeState({}, { locked: true });
    expect(dockReducer(s, { type: 'DOCK_TO_EDGE', panelId: 'a', edge: 'left' })).toBe(s);
    expect(dockReducer(s, { type: 'MOVE_PANEL', panelId: 'a', targetGroupId: 'x', position: 'left' })).toBe(s);
    expect(dockReducer(s, { type: 'MOVE_PANEL', panelId: 'a', targetGroupId: 'y', position: 'center' })).toBe(s);
  });

  it.each([['locked', makeState({}, { locked: true })], ['allowDocking: false', makeState({ b: { allowDocking: false } })]])(
    'a group closed by %s takes nothing in', (_, s) => {
      for (const position of ['center', 'left'] as const) {
        expect(dockReducer(s, { type: 'MOVE_PANEL', panelId: 'c', targetGroupId: 'x', position })).toBe(s);
        expect(dockReducer(s, { type: 'DOCK_FLOATING', panelId: 'f', targetGroupId: 'x', position })).toBe(s);
      }
      // "Dock back" names no group, and must not leave the panel stuck.
      const back = dockReducer(s, { type: 'DOCK_FLOATING', panelId: 'f', targetGroupId: 'default', position: 'center' });
      expect(['x', 'floating']).not.toContain(groupOf(back, 'f'));
      expect(checkLayoutInvariants(back)).toEqual([]);
    });

  it('allowDocking: false does not hold the panels of the group itself', () => {
    const s = makeState({ b: { allowDocking: false } });
    expect(canDrop(s, 'a', 'x')).toBe(true);
    expect(groupOf(dockReducer(s, { type: 'MOVE_PANEL', panelId: 'b', targetGroupId: 'y', position: 'center' }), 'b')).toBe('y');
  });

  it('pins a panel beside its group if that was locked meanwhile', () => {
    let s = dockReducer(makeState(), { type: 'UNPIN_PANEL', panelId: 'a' });
    s = dockReducer(s, { type: 'SET_TAB_GROUP_LOCKED', groupId: 'x', locked: true });
    s = dockReducer(s, { type: 'PIN_PANEL', panelId: 'a' });
    expect(groupOf(s, 'a')).not.toBe('x');
    expect(s.placements.get('a')?.type).toBe('docked');
  });

  it('an undockable floating panel does not dock to an edge', () => {
    const s = makeState({ f: { dockable: false } });
    expect(dockReducer(s, { type: 'DOCK_TO_EDGE', panelId: 'f', edge: 'left' })).toBe(s);
  });
});

describe('docking rules on screen', () => {
  let host: HTMLElement, dock: DockviewComponent;
  const start = (state = makeState(), options: Partial<DockviewComponentOptions> = {}) => {
    dock = new DockviewComponent(host, { initialState: state, strictMode: true, createContent: () => ({ dispose() {} }), ...options });
    return host.querySelector<HTMLElement>('.dock-manager-root')!;
  };
  const mouse = (el: EventTarget, type: string, x: number, y: number) =>
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
  const press = (root: HTMLElement, init: KeyboardEventInit) => root.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  const targets = () => Array.from(document.querySelectorAll('[data-indicator-target]'), (e) => e.getAttribute('data-indicator-target'));
  const edges = () => document.querySelectorAll('[data-edge-pos]').length;
  const dragOut = (root: HTMLElement, id: string) => {
    mouse(root.querySelector(`[role="tab"][data-tab-id="${id}"]`)!, 'mousedown', 5, 5);
    mouse(document, 'mousemove', 400, 400);
  };
  const drop = () => mouse(document, 'mouseup', 400, 400);

  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return (this.hasAttribute('data-dock-target') ? new DOMRect(0, 0, 300, 300) : new DOMRect(0, 0, 10, 10));
    });
    host = document.createElement('div'); document.body.appendChild(host);
  });
  afterEach(() => { dock.dispose(); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('shows edge targets only while allowRootDock is on', () => {
    const root = start(undefined, { allowRootDock: false });
    dragOut(root, 'a'); expect(edges()).toBe(0); expect(targets()).toEqual(['x', 'y']);
    press(document as any, { key: 'Escape' });
    dock.updateOptions({ allowRootDock: undefined });
    dragOut(root, 'a'); expect(edges()).toBe(4);
  });

  it('shows no target on closed groups, and none at all from a locked group', () => {
    let root = start(makeState({ c: { allowDocking: false } }));
    dragOut(root, 'a'); expect(targets()).toEqual(['x']);
    dock.dispose();
    root = start(makeState({}, { locked: true }));
    dragOut(root, 'a'); expect([targets(), edges()]).toEqual([[], 0]);
  });

  it('neither drags a disabled panel nor floats one that may not float', () => {
    const root = start(makeState({ a: { disabled: true }, b: { floatable: false } }));
    for (const id of ['a', 'b']) { dragOut(root, id); drop(); expect(groupOf(dock.getState(), id)).toBe('x'); }
    dragOut(root, 'c'); drop();
    expect(groupOf(dock.getState(), 'c')).toBe('floating');
  });

  it('offers no float button to a panel that may not float', () => {
    const root = start(makeState({ a: { floatable: false } }));
    expect(root.querySelector('[data-action="float"][data-panel-id="a"]')).toBeNull();
    expect(root.querySelector('[data-action="float"][data-panel-id="c"]')).not.toBeNull();
  });

  it('a disabled floating panel cannot be moved or closed', () => {
    const root = start(makeState({ f: { disabled: true } }));
    const win = root.querySelector<HTMLElement>('.dock-floating-window')!;
    mouse(win.querySelector('.dock-floating-titlebar')!, 'mousedown', 5, 5);
    mouse(document, 'mousemove', 200, 200); mouse(document, 'mouseup', 200, 200);
    mouse(win.querySelector('[data-action="close"]')!, 'mousedown', 5, 5);
    expect(dock.getState().placements.get('f')).toMatchObject({ x: 10, y: 10 });
  });

  it('Ctrl+W closes one panel, and asks first', () => {
    const onWillClose = vi.fn();
    const root = start(undefined, { onWillClose });
    press(root, { key: 'w', ctrlKey: true });
    expect([...dock.getState().panels.keys()]).toEqual(['b', 'c', 'd', 'f']);
    expect(onWillClose).toHaveBeenCalledTimes(1);
    onWillClose.mockImplementation((e) => e.preventDefault());
    press(root, { key: 'w', ctrlKey: true });
    expect(dock.getState().panels.size).toBe(4);
  });

  it('Ctrl+Shift+Arrow docks the active panel, not its neighbour', () => {
    press(start(), { key: 'ArrowRight', ctrlKey: true, shiftKey: true });
    expect(dock.getState().activePaneId).toBe('a');
    expect(dock.getState().layout).toMatchObject({ children: [{ panels: ['b'] }, { panels: ['c', 'd'] }, { panels: ['a'] }] });
  });

  describe('pane navigator', () => {
    const nav = () => document.querySelector('.dock-pane-navigator');
    const selected = () => document.querySelector('.dock-pane-navigator-item.active')?.getAttribute('data-panel-id');
    const release = (key: string) => document.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));

    it.each([['Control', { key: 'Tab', ctrlKey: true }], ['Alt', { key: 'F7', altKey: true }]])('steps while %s is held, then goes to the panel', (held, init) => {
      const root = start();
      press(root, init);
      expect(selected()).toBe('b');
      press(root, init);
      expect(selected()).toBe('c');
      expect(dock.getState().activePaneId).toBe('a');
      release(held);
      expect(nav()).toBeNull();
      expect(dock.getState().activePaneId).toBe('c');
    });

    it('is cancelled by Escape, leaving the window or dispose, and takes a click', () => {
      const root = start();
      press(root, { key: 'Tab', ctrlKey: true }); press(root, { key: 'Escape' });
      press(root, { key: 'Tab', ctrlKey: true }); window.dispatchEvent(new Event('blur'));
      expect(nav()).toBeNull();
      expect(dock.getState().activePaneId).toBe('a');
      press(root, { key: 'Tab', ctrlKey: true });
      mouse(document.querySelector('.dock-pane-navigator-item[data-panel-id="d"]')!, 'mousedown', 0, 0);
      expect(dock.getState().activePaneId).toBe('d');
      press(root, { key: 'Tab', ctrlKey: true });
      dock.dispose();
      expect(dock.getState().activePaneId).toBe('d');
    });
  });
});
