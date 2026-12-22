// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DockviewComponent, type DockviewComponentOptions } from '../dom/DockviewComponent';
import { dockReducer } from '../reducer/dockReducer';
import { checkLayoutInvariants } from '../layout/layoutInvariants';
import { deserialize, serialize } from '../serialization/serializer';
import type { DockManagerState, LayoutNode, PanelConfig } from '../types/dock';
import { fakeWindow, flush } from './popoutTestUtils';

const group = (id: string, ...panels: string[]): LayoutNode => ({ type: 'tabgroup', id, panels, activePanel: panels[0] });
function makeState(layout: LayoutNode, config: Record<string, Partial<PanelConfig>> = {}): DockManagerState {
  const state: DockManagerState = { layout, panels: new Map(), placements: new Map(), activePaneId: '', nextZIndex: 1 };
  const visit = (n: LayoutNode): void => {
    if (n.type === 'split') { n.children.forEach(visit); return; }
    for (const id of n.panels) {
      state.panels.set(id, { id, title: id.toUpperCase(), ...config[id] });
      state.placements.set(id, { type: 'docked', groupId: n.id });
    }
  };
  visit(layout);
  return state;
}
const row = (sizes: number[], ...children: LayoutNode[]): LayoutNode => ({ type: 'split', id: 'row', direction: 'horizontal', children, sizes });
const popout = (s: DockManagerState, panelId: string) => dockReducer(s, { type: 'POPOUT_PANEL', panelId, windowName: 'w', x: 0, y: 0, width: 400, height: 300 });
const dock = (s: DockManagerState, panelId: string) => dockReducer(s, { type: 'DOCK_POPOUT', panelId, targetGroupId: '', position: 'center' });

describe('popout state', () => {
  it('returns a tab to its group and position', () => {
    const s = makeState(row([50, 50], group('x', 'a'), group('y', 'b', 'c', 'd')));
    expect(dock(popout(s, 'c'), 'c').layout).toMatchObject({ children: [{}, { id: 'y', panels: ['b', 'c', 'd'], activePanel: 'c' }] });
  });

  it.each(['a', 'b', 'c'])('restores the exact split for a panel that was alone: %s of three', (id) => {
    const s = makeState(row([20, 50, 30], group('ga', 'a'), group('gb', 'b'), group('gc', 'c')));
    const back = dock(popout(s, id), id).layout as Extract<LayoutNode, { type: 'split' }>;
    expect(back.children.map(c => c.id)).toEqual(['ga', 'gb', 'gc']);
    back.sizes.forEach((v, i) => expect(v).toBeCloseTo([20, 50, 30][i]));
  });

  it('restores a split that collapsed when the panel left, also through a saved layout', () => {
    const s = makeState(row([25, 75], group('ga', 'a'), group('gb', 'b')));
    const saved = deserialize(serialize(popout(s, 'a'))).state;
    expect(saved.layout.type).toBe('tabgroup');
    expect(dock(saved, 'a').layout).toMatchObject({ type: 'split', direction: 'horizontal', sizes: [25, 75], children: [{ id: 'ga' }, { id: 'gb' }] });
  });

  it('still lands somewhere when its place is gone or locked', () => {
    let s = popout(makeState(row([50, 50], group('x', 'a'), group('y', 'b', 'c'))), 'c');
    const gone = dock(dockReducer(s, { type: 'CLOSE_PANEL', panelId: 'b' }), 'c');
    expect(gone.placements.get('c')?.type).toBe('docked');
    s = dockReducer(s, { type: 'SET_TAB_GROUP_LOCKED', groupId: 'y', locked: true });
    const locked = dock(s, 'c');
    expect(checkLayoutInvariants(locked)).toEqual([]);
    expect(locked.placements.get('c')?.type).toBe('docked');
  });

  it('refuses locked groups, disabled panels and allowPopout: false', () => {
    const s = makeState(group('g', 'a', 'b', 'c'), { a: { allowPopout: false }, b: { disabled: true } });
    expect(popout(s, 'a')).toBe(s);
    expect(popout(s, 'b')).toBe(s);
    const locked = dockReducer(s, { type: 'SET_TAB_GROUP_LOCKED', groupId: 'g', locked: true });
    expect(popout(locked, 'c')).toBe(locked);
  });

  it('is not maximized in the main window', () => {
    const s = popout(dockReducer(makeState(group('g', 'a', 'b')), { type: 'MAXIMIZE_PANEL', panelId: 'a' }), 'a');
    expect(s.maximizedPanelId).toBeUndefined();
    expect(dockReducer(s, { type: 'MAXIMIZE_PANEL', panelId: 'a' })).toBe(s);
  });
});

describe('popout windows', () => {
  let el: HTMLElement, dockView: DockviewComponent | null, wins: ReturnType<typeof fakeWindow>[];
  let created: string[], disposed: string[];
  const start = (state: DockManagerState, options: Partial<DockviewComponentOptions> = {}) => {
    dockView = new DockviewComponent(el, {
      initialState: state, strictMode: true,
      createContent: (id, c) => { created.push(id); c.textContent = `content ${id}`; return { dispose: () => { disposed.push(id); } }; },
      ...options,
    });
    return dockView;
  };
  const placement = (id: string) => dockView!.getState().placements.get(id)?.type;

  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal('CSS', { escape: (s: string) => s });
    wins = []; created = []; disposed = [];
    vi.stubGlobal('open', vi.fn(() => { const w = fakeWindow(); wins.push(w); return w; }));
    el = document.createElement('div'); document.body.appendChild(el);
  });
  afterEach(() => { dockView?.dispose(); dockView = null; el.remove(); vi.unstubAllGlobals(); });

  it('moves the live content to the window and back, never recreating it', async () => {
    const onPopoutOpened = vi.fn(), onPopoutClosed = vi.fn();
    const d = start(makeState(group('g', 'a', 'b')), { onPopoutOpened, onPopoutClosed });
    await flush();
    const container = el.querySelector('[data-panel-container-id="a"]')!;
    expect(await d.api.popoutPanel('a')).toBe(true);
    expect(placement('a')).toBe('popout');
    expect(wins[0].document.body.contains(container)).toBe(true);
    expect(wins[0].document.body.textContent).toContain('content a');
    expect(d.api.getPopoutPanels()).toHaveLength(1);
    expect(d.api.getPopoutWindow('a')).toBe(wins[0]);
    expect(onPopoutOpened).toHaveBeenCalledWith('a', wins[0]);

    wins[0].document.querySelector<HTMLElement>('[data-action="dock-popout"]')!.click();
    expect(placement('a')).toBe('docked');
    expect(wins[0].close).toHaveBeenCalled();
    expect(el.contains(container)).toBe(true);
    expect(onPopoutClosed).toHaveBeenCalledWith('a');
    expect(created.filter(id => id === 'a')).toHaveLength(1);
    expect(disposed).toEqual([]);
  });

  it('leaves the panel alone and says so when the popup is blocked', async () => {
    vi.stubGlobal('open', () => null);
    const onPopoutFailed = vi.fn();
    const d = start(makeState(group('g', 'a', 'b')), { onPopoutFailed });
    const before = d.getState();
    expect(await d.api.popoutPanel('a')).toBe(false);
    expect(d.getState()).toBe(before);
    expect(onPopoutFailed).toHaveBeenCalledWith(expect.objectContaining({ panelId: 'a', reason: 'blocked', restoring: false }));
  });

  it('opens within the mouse press on the header button', async () => {
    start(makeState(group('g', 'a', 'b')));
    await flush();
    el.querySelector('button[data-action="popout"]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    expect(window.open).toHaveBeenCalledTimes(1);
    expect(placement('a')).toBe('popout');
  });

  it('docks the panel when the user closes the window', async () => {
    const d = start(makeState(group('g', 'a', 'b')));
    await flush();
    await d.api.popoutPanel('a');
    wins[0].closed = true;
    await flush(600);
    expect(placement('a')).toBe('docked');
    expect(el.textContent).toContain('content a');
  });

  it('floats an undockable panel when its window closes', async () => {
    const d = start(makeState(group('g', 'a', 'b'), { a: { dockable: false } }));
    await flush();
    await d.api.popoutPanel('a');
    expect(wins[0].document.querySelector('[data-action="dock-popout"]')).toBeNull();
    wins[0].closed = true;
    await flush(600);
    expect(placement('a')).toBe('floating');
  });

  it('closes on undo and reopens on redo', async () => {
    const d = start(makeState(group('g', 'a', 'b')));
    await flush();
    await d.api.popoutPanel('a');
    d.undo();
    expect(placement('a')).toBe('docked');
    expect(wins[0].close).toHaveBeenCalled();
    d.redo();
    expect(wins).toHaveLength(2);
    expect(wins[1].document.body.textContent).toContain('content a');
  });

  it('reopens saved popouts, or floats them if blocked, without an undo step', async () => {
    const saved = popout(makeState(group('g', 'a', 'b')), 'a');
    start(saved);
    expect(window.open).not.toHaveBeenCalled(); // not inside the constructor
    await flush();
    expect(wins[0].document.body.textContent).toContain('content a');
    dockView!.dispose();

    vi.stubGlobal('open', () => null);
    const onPopoutFailed = vi.fn();
    const d = start(saved, { onPopoutFailed });
    await flush(5);
    expect(placement('a')).toBe('floating');
    expect(onPopoutFailed).toHaveBeenCalledWith(expect.objectContaining({ restoring: true }));
    d.undo();
    expect(placement('a')).toBe('floating');
  });

  it('closes a slow window that is no longer wanted', async () => {
    let answer!: (h: any) => void;
    const d = start(makeState(group('g', 'a', 'b')), { popoutAdapter: { open: () => new Promise((r) => { answer = r; }) } });
    await flush();
    const first = d.api.popoutPanel('a');
    expect(d.api.popoutPanel('a')).toBe(first);
    d.api.closePanel('a');
    const win = fakeWindow();
    answer({ window: win, close: win.close });
    expect(await first).toBe(false);
    expect(win.close).toHaveBeenCalled();
  });

  it('follows theme, title and close, and closes its windows on dispose', async () => {
    const d = start(makeState(group('g', 'a', 'b', 'c')), { theme: 'light' });
    await flush();
    await d.api.popoutPanel('a'); await d.api.popoutPanel('b');
    const root = wins[0].document.querySelector<HTMLElement>('.dock-popout-window')!;
    d.updateOptions({ theme: 'dark' });
    expect(root.classList.contains('dark')).toBe(true);
    d.getPanelApi('a').setTitle('Renamed');
    expect(wins[0].document.title).toBe('Renamed');
    d.api.closePanel('a');
    expect(wins[0].close).toHaveBeenCalled();
    d.dispose();
    expect(wins[1].close).toHaveBeenCalled();
  });

  it('follows allowPopout without rebuilding the buttons', async () => {
    const d = start(makeState(group('g', 'a', 'b')));
    const button = el.querySelector('button[data-action="popout"]');
    d.updateOptions({ allowPopout: false });
    expect(el.querySelector('.dock-manager-root')!.classList.contains('dock-popout-off')).toBe(true);
    expect(await d.api.popoutPanel('a')).toBe(false);
    d.updateOptions({ allowPopout: true, onPopoutOpened: () => {} });
    expect(el.querySelector('button[data-action="popout"]')).toBe(button);
    expect(await d.api.popoutPanel('a')).toBe(true);
  });

  it('labels buttons and menus with resourceStrings, and follows changes in place', async () => {
    const state = makeState(group('g', 'a', 'b', 'c'));
    state.panels.set('f', { id: 'f', title: 'F' });
    state.placements.set('f', { type: 'floating', x: 0, y: 0, width: 300, height: 200, zIndex: 1 });
    const d = start(state, { resourceStrings: { float: 'Flotar', dock: 'Acoplar', close: undefined } });
    await flush();
    await d.api.popoutPanel('b');
    const float = el.querySelector<HTMLElement>('button[data-action="float"]')!;
    const dockBack = el.querySelector<HTMLElement>('button[data-action="dock-back"]')!;
    const inPopout = wins[0].document.querySelector<HTMLElement>('[data-action="dock-popout"]')!;
    const menu = () => {
      el.querySelector('[data-tab-id="a"]')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
      return Array.from(document.querySelectorAll('.dock-context-menu-item'), (e) => e.textContent);
    };
    expect([float.title, dockBack.title, inPopout.title]).toEqual(['Flotar', 'Acoplar', 'Acoplar']);
    expect(menu()).toEqual(expect.arrayContaining(['Close', 'Flotar']));

    d.updateOptions({ resourceStrings: { float: 'Flutuar', closeToRight: 'Fechar à direita' } });
    expect([float.title, float.getAttribute('aria-label'), dockBack.title, inPopout.title]).toEqual(['Flutuar', 'Flutuar', 'Dock', 'Dock']);
    expect(float.isConnected).toBe(true);
    expect(menu()).toEqual(expect.arrayContaining(['Flutuar', 'Fechar à direita']));

    d.updateOptions({ resourceStrings: undefined });
    expect(float.title).toBe('Float');
    d.updateOptions({ theme: 'dark' });
    expect(float.title).toBe('Float');
  });
});
