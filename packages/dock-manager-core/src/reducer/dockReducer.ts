import type {
  DockManagerState, DockPosition, DockEdge, PanelConfig,
  HeaderPosition, LayoutNode, TabGroupNode, Placement,
} from '../types/dock';
import {
  LayoutTree, findTabGroupForPanel, collectAllPanelsOrdered,
  findNextPanel, findPreviousPanel, detectPanelEdge, insertAtEdge, genId,
  captureReturnPoint, restoreAtReturnPoint,
} from '../layout/LayoutTree';

export type DockAction =
  | { type: 'ADD_PANEL'; panelId: string; config: PanelConfig; target?: string; position?: DockPosition }
  | { type: 'CLOSE_PANEL'; panelId: string }
  | { type: 'MOVE_PANEL'; panelId: string; targetGroupId: string; position: DockPosition }
  | { type: 'FLOAT_PANEL'; panelId: string; x: number; y: number; width: number; height: number }
  | { type: 'DOCK_FLOATING'; panelId: string; targetGroupId: string; position: DockPosition }
  | { type: 'UPDATE_FLOATING'; panelId: string; x?: number; y?: number; width?: number; height?: number }
  /** On a pinned side it folds the whole side, whose width or height is `size`. */
  | { type: 'UNPIN_PANEL'; panelId: string; size?: number }
  /** On a folded side it opens the whole side. `room`: the layout's width or height, to give the side its size in pixels back. */
  | { type: 'PIN_PANEL'; panelId: string; room?: number }
  | { type: 'PIN_TO_SIDE'; panelId: string; edge: DockEdge; size?: number; room?: number }
  | { type: 'POPOUT_PANEL'; panelId: string; windowName: string; x: number; y: number; width: number; height: number }
  | { type: 'DOCK_POPOUT'; panelId: string; targetGroupId: string; position: DockPosition }
  | { type: 'SET_ACTIVE_PANEL'; groupId: string; panelId: string }
  | { type: 'MAXIMIZE_PANEL'; panelId: string }
  | { type: 'RESTORE_PANEL'; panelId: string }
  | { type: 'RESIZE_SPLIT'; splitId: string; sizes: number[] }
  | { type: 'REORDER_TABS'; groupId: string; panels: string[] }
  | { type: 'DOCK_TO_EDGE'; panelId: string; edge: DockEdge }
  | { type: 'LOAD_STATE'; state: DockManagerState }
  | { type: 'SET_ACTIVE_PANE'; panelId: string }
  | { type: 'UPDATE_PANEL_CONFIG'; panelId: string; config: Partial<PanelConfig> }
  | { type: 'SET_HEADER_POSITION'; groupId: string; position: HeaderPosition | undefined }
  | { type: 'SET_HEADER_COLLAPSED'; groupId: string; collapsed: boolean }
  | { type: 'SET_TAB_GROUP_LOCKED'; groupId: string; locked: boolean }
  | { type: 'NAVIGATE'; direction: 'next' | 'previous' }
  | { type: 'ACTIVATE_OVERFLOW_TAB'; groupId: string; panelId: string }
  | { type: 'BRING_TO_FRONT'; panelId: string }
  | { type: 'RESIZE_UNPINNED'; panelId: string; size: number }
  | { type: 'UPDATE_POPOUT'; panelId: string; x?: number; y?: number; width?: number; height?: number };

// ─── Helpers ────────────────────────────────────────────────────────
const tree = (layout: LayoutNode) => new LayoutTree(layout);
const safeRemove = (layout: LayoutNode, id: string) => tree(layout).removePanel(id).root;
const newRoot = (panelId: string): LayoutNode => ({ type: 'tabgroup', id: genId(), panels: [panelId], activePanel: panelId });

/** The first group that is not a pinned side: where a panel goes when no group is named. */
function mainGroup(layout: LayoutNode): TabGroupNode | undefined {
  return tree(layout).allGroups().find(g => !g.side);
}

function pickActive(removedId: string, currentId: string, layout: LayoutNode, placements: Map<string, Placement>): string {
  if (currentId !== removedId) return currentId;
  const first = mainGroup(layout)?.panels[0] ?? collectAllPanelsOrdered(layout)[0];
  if (first) return first;
  for (const [pid, p] of placements) { if (p.type === 'floating') return pid; }
  return '';
}

function clonePlacements(p: Map<string, Placement>, id: string, val: Placement): Map<string, Placement> {
  const m = new Map(p); m.set(id, val); return m;
}

function resolveGroup(t: LayoutTree, layout: LayoutNode, groupId?: string | null): TabGroupNode | null {
  if (groupId) { const g = t.findGroup(groupId); if (g) return g; }
  return mainGroup(layout) ?? t.allGroups()[0] ?? null;
}

const UNPINNED_SIZE = 200;
const INWARD = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' } as const;

/** `named`: the caller asked for this group. One it did not ask for, that is a pinned side, is left as it is: the panel goes beside it. */
function insertOrCreate(t: LayoutTree, target: TabGroupNode | null, panelId: string, pos: DockPosition = 'center', named = false): LayoutTree {
  if (target?.side && !named && pos === 'center') pos = INWARD[target.side];
  return target ? t.insertPanel(target, panelId, pos) : new LayoutTree(newRoot(panelId));
}

function setDocked(placements: Map<string, Placement>, root: LayoutNode, panelId: string): Map<string, Placement> {
  const grp = tree(root).groupForPanel(panelId);
  return clonePlacements(placements, panelId, { type: 'docked', groupId: grp?.id || '' });
}

/** The folded side of an unpinned panel, open again with that panel in front. */
function openSide(state: DockManagerState, panelId: string, room?: number): DockManagerState {
  const at = getPlacement(state, panelId, 'unpinned');
  if (!at) return state;
  const { edge } = at, folded: string[] = [];
  let id = at.sourceGroupId;
  for (const [pid, p] of state.placements) if (p.type === 'unpinned' && p.side && p.edge === edge) { folded.push(pid); id ??= p.sourceGroupId; }
  let t = tree(state.layout);
  let group = t.allGroups().find(g => g.side === edge);
  if (group?.locked) return state;
  if (!group) {
    // Never so thin that it cannot be used, nor so wide that it hides the rest.
    const share = room ? Math.max(10, Math.min(60, (at.size / room) * 100)) : 20;
    t = tree(insertAtEdge(state.layout, panelId, edge, share));
    group = { ...t.groupForPanel(panelId)!, panels: [] };
    // Its own id again, which panels that left it know it by.
    if (!id || t.findGroup(id)) id = group.id;
    t = t.updateGroup(group.id, { id, side: edge });
    group = { ...group, id };
  }
  // A hidden header comes back, to show which panels are here.
  t = t.updateGroup(group.id, { panels: [...group.panels, ...folded], activePanel: panelId, headerCollapsed: undefined });
  const placements = new Map(state.placements);
  for (const pid of folded) placements.set(pid, { type: 'docked', groupId: group.id });
  return { ...state, layout: t.root, placements, activePaneId: panelId };
}

/** A pinned side folded to its strip, every panel of it. shortcut: its header position is not kept, store it in the placement if apps miss it. */
function foldSide(state: DockManagerState, group: TabGroupNode, size: number): DockManagerState {
  const placements = new Map(state.placements);
  let layout = state.layout;
  for (const id of group.panels) {
    layout = safeRemove(layout, id);
    placements.delete(id); // set again last, so that the strip has them in the order of the tabs
    placements.set(id, { type: 'unpinned', edge: group.side!, size, sourceGroupId: group.id, side: true });
  }
  const gone = group.panels.includes(state.activePaneId);
  return { ...state, layout, placements, activePaneId: gone ? pickActive(state.activePaneId, state.activePaneId, layout, placements) : state.activePaneId };
}

function withActive(state: DockManagerState, groupId: string, panelId: string): DockManagerState {
  return { ...state, layout: tree(state.layout).setActivePanel(groupId, panelId).root, activePaneId: panelId };
}

function updateGroup(state: DockManagerState, groupId: string, props: Record<string, unknown>): DockManagerState {
  const t = tree(state.layout);
  return t.findGroup(groupId) ? { ...state, layout: t.updateGroup(groupId, props).root } : state;
}

function getPlacement<T extends Placement['type']>(state: DockManagerState, panelId: string, type: T) {
  const p = state.placements.get(panelId);
  return p?.type === type ? p as Extract<Placement, { type: T }> : null;
}

function bumpZ(state: DockManagerState, panelId: string, patch: Partial<Placement>): DockManagerState {
  const p = state.placements.get(panelId)!;
  return { ...state, placements: clonePlacements(state.placements, panelId, { ...p, ...patch, zIndex: state.nextZIndex } as Placement), nextZIndex: state.nextZIndex + 1 };
}

export function canPopout(state: DockManagerState, panelId: string): boolean {
  const panel = state.panels.get(panelId);
  return !!panel && panel.allowPopout !== false && !panel.disabled && !tree(state.layout).groupForPanel(panelId)?.locked;
}

/** Groups that take no panels from elsewhere, neither as a tab nor beside them. */
function isClosedToDrops(state: DockManagerState, group: TabGroupNode): boolean {
  return !!group.locked || group.panels.some(id => state.panels.get(id)?.allowDocking === false);
}

/** Whether a panel may be dropped on a group, or on the outer edge when `groupId` is null. */
export function canDrop(state: DockManagerState, panelId: string, groupId: string | null): boolean {
  const t = tree(state.layout), source = t.groupForPanel(panelId);
  if (source?.locked) return false;
  if (groupId === null) return true;
  const target = t.findGroup(groupId);
  return !!target && !target.headerCollapsed && (target.id === source?.id || !isClosedToDrops(state, target));
}

// ─── Reducer ────────────────────────────────────────────────────────
export function dockReducer(state: DockManagerState, action: DockAction): DockManagerState {
  switch (action.type) {
    case 'ADD_PANEL': {
      const { panelId, config, target, position } = action;
      if (state.panels.has(panelId)) return state;
      const panels = new Map(state.panels); panels.set(panelId, config);
      const t = tree(state.layout), resolved = resolveGroup(t, state.layout, target);
      const nt = insertOrCreate(t, resolved, panelId, position, resolved?.id === target);
      return { ...state, panels, layout: nt.root, placements: setDocked(state.placements, nt.root, panelId), activePaneId: panelId };
    }
    case 'CLOSE_PANEL': {
      const { panelId } = action;
      if (!state.panels.has(panelId)) return state;
      if (tree(state.layout).groupForPanel(panelId)?.locked) return state;
      const layout = safeRemove(state.layout, panelId);
      const panels = new Map(state.panels); panels.delete(panelId);
      const placements = new Map(state.placements); placements.delete(panelId);
      return { ...state, layout, panels, placements, maximizedPanelId: state.maximizedPanelId === panelId ? undefined : state.maximizedPanelId, activePaneId: pickActive(panelId, state.activePaneId, layout, placements) };
    }
    case 'MOVE_PANEL': {
      const { panelId, targetGroupId, position } = action;
      if (!state.panels.has(panelId)) return state;
      const t = tree(state.layout), tg = t.findGroup(targetGroupId);
      if (!tg) return state;
      const sg = t.groupForPanel(panelId);
      if (sg?.id === targetGroupId && (position === 'center' || sg.panels.length === 1)) return state;
      if (!canDrop(state, panelId, targetGroupId)) return state;
      const cfg = state.panels.get(panelId);
      if (cfg?.documentOnly && position === 'center' && !tg.panels.some(pid => state.panels.get(pid)?.documentOnly)) return state;
      const nt = t.movePanel(panelId, tg, position);
      const ng = tree(nt.root).groupForPanel(panelId);
      return { ...state, layout: nt.root, placements: clonePlacements(state.placements, panelId, { type: 'docked', groupId: ng?.id || targetGroupId }), activePaneId: panelId };
    }
    case 'FLOAT_PANEL': {
      const { panelId, x, y, width, height } = action;
      if (!state.panels.has(panelId)) return state;
      const sg = tree(state.layout).groupForPanel(panelId);
      if (sg?.locked) return state;
      const layout = safeRemove(state.layout, panelId);
      return { ...state, layout, placements: clonePlacements(state.placements, panelId, { type: 'floating', x, y, width, height, zIndex: state.nextZIndex, sourceGroupId: sg?.id }), nextZIndex: state.nextZIndex + 1, activePaneId: panelId };
    }
    case 'DOCK_FLOATING': {
      const { panelId, targetGroupId, position } = action;
      const pl = getPlacement(state, panelId, 'floating');
      if (!pl) return state;
      if (state.panels.get(panelId)?.dockable === false) return state;
      const t = tree(state.layout);
      let tg = targetGroupId ? t.findGroup(targetGroupId) : null;
      if (tg && (tg.headerCollapsed || isClosedToDrops(state, tg))) return state;
      if (!tg && pl.sourceGroupId) tg = t.findGroup(pl.sourceGroupId);
      if (!tg) tg = resolveGroup(t, state.layout);
      // Docking back with no group named must work, so it goes beside a group that is closed.
      const nt = insertOrCreate(t, tg, panelId, tg && isClosedToDrops(state, tg) ? 'right' : position || 'center', tg?.id === targetGroupId || tg?.id === pl.sourceGroupId);
      return { ...state, layout: nt.root, placements: setDocked(state.placements, nt.root, panelId), activePaneId: panelId };
    }
    case 'UPDATE_FLOATING': {
      const { panelId, ...u } = action;
      if (!getPlacement(state, panelId, 'floating')) return state;
      return bumpZ(state, panelId, { ...u, type: 'floating' });
    }
    case 'UNPIN_PANEL': {
      const { panelId, size = UNPINNED_SIZE } = action;
      if (!state.panels.has(panelId)) return state;
      const t = tree(state.layout), sg = t.groupForPanel(panelId);
      if (sg?.locked) return state;
      if (sg?.side) return foldSide(state, sg, size);
      const edge = detectPanelEdge(state.layout, panelId), layout = safeRemove(state.layout, panelId);
      const placements = clonePlacements(state.placements, panelId, { type: 'unpinned', edge, size, sourceGroupId: sg?.id });
      return { ...state, layout, placements, activePaneId: pickActive(panelId, state.activePaneId, layout, placements) };
    }
    case 'PIN_PANEL': {
      const { panelId } = action;
      const pl = getPlacement(state, panelId, 'unpinned');
      if (!pl) return state;
      if (pl.side) return openSide(state, panelId, action.room);
      const t = tree(state.layout), sg = pl.sourceGroupId ? t.findGroup(pl.sourceGroupId) : null;
      const nt = sg && !sg.locked ? t.insertPanel(sg, panelId, 'center') : new LayoutTree(insertAtEdge(state.layout, panelId, pl.edge || 'left'));
      return { ...state, layout: nt.root, placements: setDocked(state.placements, nt.root, panelId), activePaneId: panelId };
    }
    case 'PIN_TO_SIDE': {
      const { panelId, edge, size = UNPINNED_SIZE, room } = action;
      const from = state.placements.get(panelId), t = tree(state.layout), group = t.groupForPanel(panelId);
      if (!from || group?.locked || (group?.side === edge)) return state;
      if (from.type !== 'docked' && state.panels.get(panelId)?.dockable === false) return state;
      const open = t.allGroups().find(g => g.side === edge);
      if (open && isClosedToDrops(state, open)) return state;
      // As if it were folded there after the rest, and then opened.
      const placements = new Map(state.placements); placements.delete(panelId);
      placements.set(panelId, { type: 'unpinned', edge, size, side: true });
      return openSide({ ...state, layout: safeRemove(state.layout, panelId), placements }, panelId, room);
    }
    case 'POPOUT_PANEL': {
      const { panelId, windowName, x, y, width, height } = action;
      if (!canPopout(state, panelId) || getPlacement(state, panelId, 'popout')) return state;
      const from = state.placements.get(panelId);
      const sourceGroupId = from?.type === 'floating' || from?.type === 'unpinned' ? from.sourceGroupId : undefined;
      const returnTo = captureReturnPoint(state.layout, panelId)
        ?? (sourceGroupId ? { type: 'tab' as const, groupId: sourceGroupId, index: Number.MAX_SAFE_INTEGER } : undefined);
      return {
        ...state, layout: safeRemove(state.layout, panelId), activePaneId: panelId,
        maximizedPanelId: state.maximizedPanelId === panelId ? undefined : state.maximizedPanelId,
        placements: clonePlacements(state.placements, panelId, { type: 'popout', windowName, x, y, width, height, ...(returnTo && { returnTo }) }),
      };
    }
    case 'DOCK_POPOUT': {
      const { panelId, targetGroupId, position } = action;
      const pl = getPlacement(state, panelId, 'popout');
      if (!pl || state.panels.get(panelId)?.dockable === false) return state;
      const t = tree(state.layout);
      // Without a target it goes back where it came from.
      const back = !targetGroupId && pl.returnTo ? restoreAtReturnPoint(state.layout, panelId, pl.returnTo) : null;
      if (back) return { ...state, layout: back, placements: setDocked(state.placements, back, panelId), activePaneId: panelId };
      const tg = resolveGroup(t, state.layout, targetGroupId);
      // The window is closing, so it must land somewhere: beside a group that takes no tabs.
      const closed = tg && (isClosedToDrops(state, tg) || tg.headerCollapsed);
      const nt = insertOrCreate(t, tg, panelId, closed && (position || 'center') === 'center' ? 'right' : position || 'center', tg?.id === targetGroupId);
      return { ...state, layout: nt.root, placements: setDocked(state.placements, nt.root, panelId), activePaneId: panelId };
    }
    case 'SET_ACTIVE_PANEL':
    case 'ACTIVATE_OVERFLOW_TAB': {
      const { groupId, panelId } = action;
      const g = tree(state.layout).findGroup(groupId);
      if (!g || !g.panels.includes(panelId)) return state;
      return withActive(state, groupId, panelId);
    }
    case 'MAXIMIZE_PANEL':
      // A panel in its own window is maximized by that window.
      return state.panels.has(action.panelId) && !getPlacement(state, action.panelId, 'popout') ? { ...state, maximizedPanelId: action.panelId, activePaneId: action.panelId } : state;
    case 'RESTORE_PANEL':
      return { ...state, maximizedPanelId: undefined };
    case 'RESIZE_SPLIT': {
      const t = tree(state.layout), s = t.findSplit(action.splitId);
      return s ? { ...state, layout: t.resizeSplit(s, action.sizes).root } : state;
    }
    case 'REORDER_TABS': {
      const { groupId, panels } = action;
      const t = tree(state.layout), g = t.findGroup(groupId);
      if (!g) return state;
      if (g.panels.length === panels.length && g.panels.every((p, i) => p === panels[i])) return state;
      return { ...state, layout: t.reorderTabs(g, panels).root };
    }
    case 'DOCK_TO_EDGE': {
      const { panelId, edge } = action;
      if (!state.panels.has(panelId) || !canDrop(state, panelId, null)) return state;
      if (state.panels.get(panelId)?.dockable === false && !getPlacement(state, panelId, 'docked')) return state;
      const nl = insertAtEdge(safeRemove(state.layout, panelId), panelId, edge);
      return { ...state, layout: nl, placements: setDocked(state.placements, nl, panelId), activePaneId: panelId };
    }
    case 'LOAD_STATE':
      return action.state;
    case 'SET_ACTIVE_PANE': {
      const { panelId } = action;
      if (!state.panels.has(panelId)) return state;
      const gid = findTabGroupForPanel(state.layout, panelId);
      return gid ? withActive(state, gid, panelId) : { ...state, activePaneId: panelId };
    }
    case 'UPDATE_PANEL_CONFIG': {
      const { panelId, config } = action;
      if (!state.panels.has(panelId)) return state;
      const panels = new Map(state.panels); panels.set(panelId, { ...panels.get(panelId)!, ...config });
      return { ...state, panels };
    }
    case 'SET_HEADER_POSITION':
      return updateGroup(state, action.groupId, { headerPosition: action.position });
    case 'SET_HEADER_COLLAPSED':
      return updateGroup(state, action.groupId, { headerCollapsed: action.collapsed || undefined });
    case 'SET_TAB_GROUP_LOCKED':
      return updateGroup(state, action.groupId, { locked: action.locked || undefined });
    case 'NAVIGATE': {
      if (!state.activePaneId) return state;
      const nid = action.direction === 'next' ? findNextPanel(state.layout, state.activePaneId) : findPreviousPanel(state.layout, state.activePaneId);
      if (!nid || nid === state.activePaneId) return state;
      const gid = findTabGroupForPanel(state.layout, nid);
      return gid ? withActive(state, gid, nid) : state;
    }
    case 'BRING_TO_FRONT': {
      if (!getPlacement(state, action.panelId, 'floating')) return state;
      return { ...bumpZ(state, action.panelId, {}), activePaneId: action.panelId };
    }
    case 'RESIZE_UNPINNED': {
      const pl = getPlacement(state, action.panelId, 'unpinned');
      return pl ? { ...state, placements: clonePlacements(state.placements, action.panelId, { ...pl, size: action.size }) } : state;
    }
    case 'UPDATE_POPOUT': {
      const { panelId, ...u } = action;
      const pl = getPlacement(state, panelId, 'popout');
      return pl ? { ...state, placements: clonePlacements(state.placements, panelId, { ...pl, ...u, type: 'popout' }) } : state;
    }
    default:
      return state;
  }
}

// ─── State validation ───────────────────────────────────────────────
export function validateState(state: DockManagerState): Array<{ kind: string; detail: string }> {
  const errors: Array<{ kind: string; detail: string }> = [];
  const err = (kind: string, detail: string) => errors.push({ kind, detail });
  if (!state.layout) err('missing_layout', 'State has no layout tree');
  if (!(state.panels instanceof Map)) err('invalid_panels', 'panels must be a Map');
  if (!(state.placements instanceof Map)) err('invalid_placements', 'placements must be a Map');
  if (typeof state.nextZIndex !== 'number' || state.nextZIndex < 0) err('invalid_zindex', `nextZIndex is ${state.nextZIndex}`);
  if (state.panels instanceof Map && state.placements instanceof Map) {
    for (const id of state.panels.keys()) if (!state.placements.has(id)) err('orphan_panel', `Panel "${id}" has no placement`);
    for (const id of state.placements.keys()) if (!state.panels.has(id)) err('stale_placement', `Placement for "${id}" has no panel config`);
  }
  if (state.layout && state.placements instanceof Map)
    for (const [id, p] of state.placements)
      if (p.type === 'docked' && !findTabGroupForPanel(state.layout, id)) err('docked_not_in_layout', `Panel "${id}" is docked but not in layout tree`);
  if (state.maximizedPanelId && state.panels instanceof Map && !state.panels.has(state.maximizedPanelId))
    err('invalid_maximized', `maximizedPanelId "${state.maximizedPanelId}" not in panels`);
  return errors;
}

// ─── Default state factory ──────────────────────────────────────────
export function createDefaultState(): DockManagerState {
  return {
    layout: { type: 'tabgroup', id: genId(), panels: [], activePanel: '' },
    panels: new Map(), placements: new Map(), activePaneId: '', nextZIndex: 1,
  };
}
