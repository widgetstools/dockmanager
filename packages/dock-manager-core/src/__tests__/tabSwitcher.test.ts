// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DockviewComponent } from '../dom/DockviewComponent';
import { dockReducer } from '../reducer/dockReducer';
import { findTabGroupById } from '../layout/LayoutTree';
import type { DockManagerState, Placement, TabGroupNode } from '../types/dock';

const makeState = (group: Partial<TabGroupNode> = {}): DockManagerState => {
  const panels = group.panels ?? ['a', 'b', 'c'];
  return {
    layout: { type: 'tabgroup', id: 'g', panels, activePanel: panels[0], ...group },
    panels: new Map(['a', 'b', 'c'].map((id) => [id, { id, title: `Panel ${id.toUpperCase()}` }])),
    placements: new Map<string, Placement>(panels.map((id) => [id, { type: 'docked', groupId: 'g' }])),
    activePaneId: panels[0], nextZIndex: 1,
  };
};

describe('hidden header with several tabs', () => {
  let host: HTMLElement, dock: DockviewComponent;
  const start = (group?: Partial<TabGroupNode>) => {
    dock = new DockviewComponent(host, { initialState: makeState(group), createContent: () => ({ dispose() {} }) });
  };
  const q = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel);
  const group = () => findTabGroupById(dock.getState().layout, 'g')!;
  const shown = (e: HTMLElement | null) => !!e && e.style.display !== 'none';
  const items = () => Array.from(document.querySelectorAll<HTMLElement>('.dock-tab-overflow-menu [role="menuitem"]'));
  const press = (key: string) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    host = document.createElement('div'); document.body.appendChild(host);
  });
  afterEach(() => { dock.dispose(); host.remove(); vi.unstubAllGlobals(); });

  it('hides the header, switches tabs from the dropdown, and brings the header back', () => {
    start();
    expect(q('.dock-tab-switcher')).toBeNull();
    q('.dock-header-collapse-pill')!.click();
    expect(group().headerCollapsed).toBe(true);
    expect(shown(q('.dock-panel-header'))).toBe(false);
    expect(q('.dock-tab-switcher')!.textContent).toBe('Panel A');

    q('.dock-tab-switcher')!.click();
    expect(items().map((i) => i.textContent)).toEqual(['Panel A', 'Panel B', 'Panel C', 'Show header']);
    expect(items()[0].getAttribute('aria-current')).toBe('true');
    items()[1].click();
    expect(group()).toMatchObject({ activePanel: 'b', headerCollapsed: true });
    expect(dock.getState().activePaneId).toBe('b');
    expect(q('.dock-tab-switcher')!.textContent).toBe('Panel B');
    expect(items()).toEqual([]);

    q('.dock-tab-switcher')!.click();
    items()[3].click();
    expect(group().headerCollapsed).toBeUndefined();
    expect(shown(q('.dock-panel-header'))).toBe(true);
    expect(q('.dock-tab-switcher')).toBeNull();
  });

  it('works from the keyboard', () => {
    start({ headerCollapsed: true });
    const btn = q('.dock-tab-switcher')!;
    btn.click();
    press('ArrowUp'); expect(document.activeElement!.textContent).toBe('Show header');
    press('ArrowDown'); press('ArrowDown'); press('Enter');
    expect(group().activePanel).toBe('b');
    expect(document.activeElement).toBe(btn);
    btn.click(); press('Escape');
    expect(items()).toEqual([]);
    expect(group().activePanel).toBe('b');
  });

  it('hides a tab strip at the bottom too', () => {
    start({ headerPosition: 'bottom', headerCollapsed: true });
    expect(shown(q('.dock-bottom-tab-strip'))).toBe(false);
    dock.api.setHeaderCollapsed('g', false);
    expect(shown(q('.dock-bottom-tab-strip'))).toBe(true);
  });

  it('stays hidden as tabs close, without a dropdown for the last one', () => {
    start({ headerCollapsed: true });
    dock.dispatch({ type: 'CLOSE_PANEL', panelId: 'b' });
    expect(q('.dock-tab-switcher')).not.toBeNull();
    dock.dispatch({ type: 'CLOSE_PANEL', panelId: 'c' });
    expect(group().headerCollapsed).toBe(true);
    expect(shown(q('.dock-panel-header'))).toBe(false);
    expect(q('.dock-tab-switcher')).toBeNull();
  });

  it('follows a changed title and label', () => {
    start({ headerCollapsed: true });
    dock.dispatch({ type: 'UPDATE_PANEL_CONFIG', panelId: 'a', config: { title: 'Renamed' } });
    expect(q('.dock-tab-switcher')!.textContent).toBe('Renamed');
    dock.updateOptions({ resourceStrings: { tabOverflowMenu: 'Tabs' } });
    expect(q('.dock-tab-switcher')!.getAttribute('aria-label')).toBe('Tabs');
  });
});

describe('a panel coming back to a group with a hidden header', () => {
  it.each([
    ['floating', { type: 'FLOAT_PANEL', panelId: 'c', x: 0, y: 0, width: 9, height: 9 }, { type: 'DOCK_FLOATING', panelId: 'c', targetGroupId: 'default', position: 'center' }],
    ['unpinned', { type: 'UNPIN_PANEL', panelId: 'c' }, { type: 'PIN_PANEL', panelId: 'c' }],
  ] as const)('%s: joins it and shows the header', (_, leave, back) => {
    let s = dockReducer(makeState(), leave);
    s = dockReducer(s, { type: 'SET_HEADER_COLLAPSED', groupId: 'g', collapsed: true });
    const g = findTabGroupById(dockReducer(s, back).layout, 'g')!;
    expect(g.panels).toContain('c');
    expect(g.headerCollapsed).toBeUndefined();
  });
});
