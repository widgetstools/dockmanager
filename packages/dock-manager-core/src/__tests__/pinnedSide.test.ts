// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { dockReducer, type DockAction } from '../reducer/dockReducer';
import { checkLayoutInvariants } from '../layout/layoutInvariants';
import { findAllTabGroups } from '../layout/LayoutTree';
import { serialize, deserialize } from '../serialization/serializer';
import { DockviewComponent } from '../dom/DockviewComponent';
import type { DockEdge, DockManagerState, PanelConfig, TabGroupNode } from '../types/dock';

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

/** One group of a, b and c. */
const start = (config: Record<string, Partial<PanelConfig>> = {}): DockManagerState => ({
  layout: { type: 'tabgroup', id: 'main', panels: ['a', 'b', 'c'], activePanel: 'a' },
  panels: new Map(['a', 'b', 'c'].map((id) => [id, { id, title: id, ...config[id] }])),
  placements: new Map(['a', 'b', 'c'].map((id) => [id, { type: 'docked', groupId: 'main' }])),
  activePaneId: 'a', nextZIndex: 1,
});
/** Each step must leave a sound state. */
const run = (state: DockManagerState, ...actions: DockAction[]) => actions.reduce((s, action) => {
  const next = dockReducer(s, action);
  expect(checkLayoutInvariants(next)).toEqual([]);
  return next;
}, state);
const pin = (panelId: string, edge: DockEdge = 'left', more: { size?: number; room?: number } = {}): DockAction => ({ type: 'PIN_TO_SIDE', panelId, edge, ...more });
const sideOf = (s: DockManagerState, edge: DockEdge) => findAllTabGroups(s.layout).find((g) => g.side === edge);
const widths = (s: DockManagerState) => (s.layout.type === 'split' ? s.layout.sizes.map(Math.round) : []);

describe('a pinned side', () => {
  it('stays open at its edge, at the size asked for, and takes the next panel as a tab', () => {
    const one = run(start(), pin('b', 'left', { size: 300, room: 1000 }));
    expect(widths(one)).toEqual([30, 70]);
    expect(sideOf(one, 'left')).toMatchObject({ panels: ['b'], activePanel: 'b' });
    const two = run(one, pin('a'));
    expect(sideOf(two, 'left')).toMatchObject({ panels: ['b', 'a'], activePanel: 'a' });
    expect(run(two, pin('a'))).toBe(two);
  });

  it('folds and opens as a whole, with its tabs in order, the one asked for in front and its size back', () => {
    const open = run(start(), pin('b', 'left', { size: 300, room: 1000 }), pin('a'));
    const folded = run(open, { type: 'UNPIN_PANEL', panelId: 'b', size: 250 });
    expect(sideOf(folded, 'left')).toBeUndefined();
    expect(['a', 'b'].map((id) => folded.placements.get(id))).toEqual(Array(2).fill(expect.objectContaining({ type: 'unpinned', edge: 'left', size: 250, side: true })));
    expect(folded.activePaneId).toBe('c');
    const again = run(folded, { type: 'PIN_PANEL', panelId: 'b', room: 1000 });
    expect(sideOf(again, 'left')).toEqual({ ...sideOf(open, 'left'), activePanel: 'b' });
    expect(widths(again)).toEqual([25, 75]);
  });

  it('opens with a panel pinned to it while it is folded', () => {
    const s = run(start(), pin('a'), { type: 'UNPIN_PANEL', panelId: 'a' }, pin('b'));
    expect(sideOf(s, 'left')).toMatchObject({ panels: ['a', 'b'], activePanel: 'b' });
  });

  it('is not where a panel goes that names no group, even when nothing else is open', () => {
    const add = (panelId: string): DockAction => ({ type: 'ADD_PANEL', panelId, config: { id: panelId, title: panelId } });
    expect(sideOf(run(start(), pin('a'), add('n')), 'left')!.panels).toEqual(['a']);
    const only = run(start(), pin('a'), { type: 'CLOSE_PANEL', panelId: 'b' }, { type: 'CLOSE_PANEL', panelId: 'c' });
    const s = run(only, add('n'));
    expect(sideOf(s, 'left')!.panels).toEqual(['a']);
    expect(findAllTabGroups(s.layout).map((g) => g.panels)).toEqual([['a'], ['n']]);
  });

  it('is one group a side: a panel back from its own window joins the one opened since', () => {
    const s = run(start(), pin('a'), { type: 'POPOUT_PANEL', panelId: 'a', windowName: 'w', x: 0, y: 0, width: 9, height: 9 }, pin('b'),
      { type: 'DOCK_POPOUT', panelId: 'a', targetGroupId: '', position: 'center' });
    expect(findAllTabGroups(s.layout).filter((g) => g.side === 'left').map((g) => g.panels)).toEqual([['b', 'a']]);
  });

  it('neither takes nor gives a panel while locked', () => {
    const open = run(start(), pin('a'));
    const s = run(open, { type: 'SET_TAB_GROUP_LOCKED', groupId: sideOf(open, 'left')!.id, locked: true });
    expect(run(s, pin('b'))).toBe(s);
    expect(run(s, pin('a', 'right'))).toBe(s);
    expect(run(s, { type: 'UNPIN_PANEL', panelId: 'a' })).toBe(s);
  });

  it('is kept in a saved layout, open and folded', () => {
    const open = run(start(), pin('a'), pin('b', 'bottom'), { type: 'UNPIN_PANEL', panelId: 'b' });
    const { state, warnings } = deserialize(serialize(open));
    expect(warnings).toEqual([]);
    expect(sideOf(state, 'left')!.panels).toEqual(['a']);
    expect(sideOf(run(state, { type: 'PIN_PANEL', panelId: 'b' }), 'bottom')!.panels).toEqual(['b']);
  });

  it('leaves the pin of a panel that is in no side as it was', () => {
    const s = run(start(), { type: 'UNPIN_PANEL', panelId: 'a' });
    expect(s.placements.get('a')).toEqual({ type: 'unpinned', edge: 'left', size: 200, sourceGroupId: 'main' });
    expect((run(s, { type: 'PIN_PANEL', panelId: 'a' }).layout as TabGroupNode).panels).toEqual(['b', 'c', 'a']);
  });

  it('is measured by the component, so that it opens at the size it had', () => {
    const el = document.body.appendChild(document.createElement('div'));
    const dock = new DockviewComponent(el, { initialState: start(), createContent: () => ({ dispose() {} }) });
    // A strip is 28 wide while it is shown, and the room for the layout that much less.
    const strip = () => dock.getState().placements.get('a')!.type === 'unpinned';
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.style.display === 'none' ? 0 : this.style.width === '100%' ? 1000 - (strip() ? 28 : 0) : 28;
    });
    dock.api.pinToSide('a', 'left', 400);
    expect(widths(dock.getState())).toEqual([40, 60]);
    dock.dispatch({ type: 'RESIZE_SPLIT', splitId: dock.getState().layout.id, sizes: [35, 65] });
    dock.api.unpinPanel('a');
    expect(dock.getState().placements.get('a')).toMatchObject({ type: 'unpinned', size: 350 });
    dock.api.pinPanel('a');
    expect(widths(dock.getState())).toEqual([35, 65]);
    width.mockRestore(); dock.dispose(); el.remove();
  });
});
