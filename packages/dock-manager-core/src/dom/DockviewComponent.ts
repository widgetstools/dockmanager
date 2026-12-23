import type {
  DockManagerState, LayoutNode, TabGroupNode, SplitNode,
  FloatingPanel, DockPosition, PreventableDockEvent, DockEdge, Placement,
} from '../types/dock';
import { createPreventableEvent } from '../types/dock';
import { dockReducer, canPopout, canDrop, type DockAction } from '../reducer/dockReducer';
import { findTabGroupForPanel, findTabGroupById, syncIdCounter } from '../layout/LayoutTree';
import { checkLayoutInvariants, findLostPanels } from '../layout/layoutInvariants';
import { PanelApi } from '../api/PanelApi';
import { DockviewApi } from '../api/DockviewApi';
import { DragManager as DockDragManager } from './DragManager';
import { FocusManager } from './FocusManager';
import { KeyboardManager } from './KeyboardManager';
import { StateHistoryManager } from './StateHistoryManager';
import { PanelFinder, PaneNavigator } from './Overlays';
import { MaximizeOverlayView } from './Overlays';
import { TabGroupView, type TabGroupViewCallbacks } from './views/TabGroupView';
import { SplitView } from './views/SplitView';
import { FloatingWindowView, type FloatingWindowViewCallbacks } from './views/FloatingWindowView';
import { UnpinnedStripView } from './views/UnpinnedStripView';
import { type DockResourceStrings, resolveResourceStrings } from '../types/resourceStrings';
import { relabel } from './labels';
import { PopoutController, type PopoutOptions } from './PopoutController';
import { RenderContainerManager, moveInto } from './RenderContainerManager';
import type { DockTheme } from '../theme/DockTheme';
import { applyTheme, vsCodeLight, vsCodeDark } from '../theme/DockTheme';
import { ensureStyles, releaseStyles } from './styleInjector';
import { debugLog, isDockManagerDebugEnabled } from '../utils/debug';

export interface IDisposable {
  dispose(): void;
}

export interface DockviewComponentOptions extends PopoutOptions {
  initialState: DockManagerState;
  createContent: (panelId: string, container: HTMLElement, api: PanelApi) => IDisposable;
  createTab?: (panelId: string, container: HTMLElement, isActive: boolean) => IDisposable;
  createHeaderActions?: (slot: 'left' | 'right' | 'prefix', tabGroupId: string, container: HTMLElement) => IDisposable;
  createWatermark?: (container: HTMLElement) => IDisposable;
  onStateChange?: (state: DockManagerState) => void;
  onWillClose?: (event: PreventableDockEvent, panelId: string) => void;
  onWillDrop?: (event: PreventableDockEvent, sourceId: string, targetId: string, position: DockPosition) => void;
  onSaveLayout?: (state: DockManagerState) => void;
  theme?: 'light' | 'dark' | DockTheme;
  allowRootDock?: boolean;
  allowSplitterDock?: boolean;
  /** The dock's shortcuts (undo, close, panel finder, dock to an edge…). False leaves those keys to the app; the arrows along a tab strip still work. Default true. */
  keyboardShortcuts?: boolean;
  resourceStrings?: Partial<DockResourceStrings>;
  strictMode?: boolean;
}

export class DockviewComponent {
  private container: HTMLElement;
  private options: DockviewComponentOptions;
  private state: DockManagerState;
  private dragManager: DockDragManager;
  private focusManager: FocusManager;
  private keyboardManager: KeyboardManager;
  private historyManager: StateHistoryManager;
  private tabGroupViews = new Map<string, TabGroupView>();
  private splitViews = new Map<string, SplitView>();
  private floatingViews = new Map<string, FloatingWindowView>();
  private unpinnedStripViews = new Map<DockEdge, UnpinnedStripView>();
  private panelApis = new Map<string, PanelApi>();
  private renderManager!: RenderContainerManager;
  private popouts: PopoutController;
  /** One object for every view, changed in place when the option changes. */
  private readonly strings: DockResourceStrings;
  private _api: DockviewApi | null = null;
  private maximizeOverlay: MaximizeOverlayView | null = null;
  private maximizeOverlayPanelId: string | undefined;
  private panelFinder: PanelFinder | null = null;
  private paneNavigator: PaneNavigator;
  private debugOverlayEl: HTMLDivElement | null = null;
  private rootEl: HTMLDivElement;
  private layoutRowEl: HTMLDivElement;
  private topStripContainer: HTMLDivElement;
  private leftStripContainer: HTMLDivElement;
  private centerEl: HTMLDivElement;
  private rightStripContainer: HTMLDivElement;
  private bottomStripContainer: HTMLDivElement;
  private layoutContentEl: HTMLDivElement;

  constructor(element: HTMLElement, options: DockviewComponentOptions) {
    ensureStyles();
    this.container = element;
    this.options = options;
    this.state = options.initialState;
    syncIdCounter(this.state.layout);
    this.historyManager = new StateHistoryManager();

    // Build root DOM
    this.rootEl = document.createElement('div');
    this.rootEl.className = 'dock-manager-root';
    this.rootEl.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden;display:flex;flex-direction:column;background:hsl(var(--dock-bg));';
    this.rootEl.tabIndex = -1;
    this.applyThemeTo(this.rootEl);
    this.applyPopoutOption();

    const mkDiv = (css: string) => { const d = document.createElement('div'); d.style.cssText = css; return d; };
    const stripCss = 'position:relative;display:none;';
    this.layoutRowEl = mkDiv('flex:1;display:flex;flex-direction:row;overflow:hidden;position:relative;');
    this.leftStripContainer = mkDiv(stripCss);
    this.centerEl = mkDiv('flex:1;overflow:hidden;position:relative;');
    this.rightStripContainer = mkDiv(stripCss);
    this.layoutRowEl.append(this.leftStripContainer, this.centerEl, this.rightStripContainer);
    this.topStripContainer = mkDiv(stripCss);
    this.bottomStripContainer = mkDiv(stripCss);
    this.rootEl.append(this.topStripContainer, this.layoutRowEl, this.bottomStripContainer);
    this.layoutContentEl = mkDiv('width:100%;height:100%;');
    this.centerEl.appendChild(this.layoutContentEl);
    this.container.appendChild(this.rootEl);

    // Render container manager
    this.renderManager = new RenderContainerManager(this.rootEl, (panelId, container) => {
      const api = this.getPanelApi(panelId);
      let ro: ResizeObserver | null = null;
      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(entries => {
          const rect = entries[0]?.contentRect;
          if (rect) api._setDimensions({ width: rect.width, height: rect.height });
        });
        ro.observe(container);
      }
      const inner = this.options.createContent(panelId, container, api);
      return { dispose: () => { ro?.disconnect(); inner.dispose(); } };
    });

    this.rootEl.addEventListener('mousedown', this.onActionClick);
    this.rootEl.addEventListener('click', this.onKeyboardClick);

    this.strings = resolveResourceStrings(options.resourceStrings);
    this.popouts = new PopoutController({
      strings: this.strings,
      rootEl: this.rootEl,
      options: () => this.options,
      getState: () => this.state,
      dispatch: (action, undoable) => this.dispatch(action, undoable),
      dispatchFromUser: (action) => this.dispatchFromUser(action),
      createContent: (panelId, container) => this.getOrCreateContent(panelId, container),
      getPanelApi: (panelId) => this.getPanelApi(panelId),
      applyTheme: (el) => this.applyThemeTo(el),
      undo: () => this.undo(),
      redo: () => this.redo(),
      togglePanelFinder: () => this.panelFinder?.toggle(),
    });

    this.dragManager = new DockDragManager({
      containerElement: this.rootEl,
      onDrop: (sourceId, targetId, position) => {
        const isFloating = this.state.placements.get(sourceId)?.type === 'floating';
        debugLog('DOCK_DROP', { sourceId, targetId, position, isFloating });
        if (targetId === '__root__') {
          this.dispatch({ type: 'DOCK_TO_EDGE', panelId: sourceId, edge: position as DockEdge });
        } else if (isFloating) {
          this.dispatch({ type: 'DOCK_FLOATING', panelId: sourceId, targetGroupId: targetId, position });
        } else {
          this.dispatch({ type: 'MOVE_PANEL', panelId: sourceId, targetGroupId: targetId, position });
        }
      },
      onFloat: (sourceId, x, y) => {
        debugLog('DOCK_DROP_FLOAT', { sourceId, x, y });
        if (this.state.panels.get(sourceId)?.floatable === false) return;
        this.dispatch({ type: 'FLOAT_PANEL', panelId: sourceId, x, y, width: 400, height: 300 });
      },
      onSelect: (sourceId) => {
        const tabGroupId = findTabGroupForPanel(this.state.layout, sourceId);
        if (tabGroupId) this.dispatch({ type: 'SET_ACTIVE_PANEL', groupId: tabGroupId, panelId: sourceId });
        this.dispatch({ type: 'SET_ACTIVE_PANE', panelId: sourceId });
      },
      onReorderTab: (tabGroupId, panelId, newIndex) => {
        const group = findTabGroupById(this.state.layout, tabGroupId);
        if (group) {
          const panels = group.panels.filter(p => p !== panelId);
          panels.splice(newIndex, 0, panelId);
          this.dispatch({ type: 'REORDER_TABS', groupId: tabGroupId, panels });
        }
      },
      onWillDrop: this.options.onWillDrop
        ? (event, sourceId, targetId, position) => { this.options.onWillDrop?.(event, sourceId, targetId, position); }
        : undefined,
      getPanelConfig: (panelId) => this.state.panels.get(panelId),
      canDrop: (sourceId, targetId) => canDrop(this.state, sourceId, targetId),
      allowRootDock: options.allowRootDock,
    });

    // First, so that FocusManager leaves alone the keys it handles.
    this.keyboardManager = new KeyboardManager({
      containerElement: this.rootEl,
      dispatch: (action) => this.dispatchFromUser(action),
      getState: () => this.state,
      onUndo: () => this.undo(),
      onRedo: () => this.redo(),
      onPanelFinder: () => this.panelFinder?.toggle(),
      isEnabled: () => this.options.keyboardShortcuts !== false,
    });
    this.focusManager = new FocusManager({
      containerElement: this.rootEl,
      shortcutsEnabled: () => this.options.keyboardShortcuts !== false,
      onFocusChanged: (panelId) => { if (panelId) this.dispatch({ type: 'SET_ACTIVE_PANE', panelId }); },
      onNavigate: (direction) => { this.dispatch({ type: 'NAVIGATE', direction }); },
      onCloseActivePanel: () => {
        const id = this.state.activePaneId;
        if (id && this.state.panels.get(id)?.closable !== false) this.closePanel(id);
      },
      onNavigateTabGroup: (direction) => { this.dispatch({ type: 'NAVIGATE', direction }); },
    });
    this.panelFinder = new PanelFinder({
      containerElement: this.rootEl,
      getState: () => this.state,
      onActivatePanel: (panelId) => this.goToPanel(panelId),
    });
    this.paneNavigator = new PaneNavigator({
      containerElement: this.rootEl,
      getState: () => this.state,
      onActivate: (panelId) => this.goToPanel(panelId),
    });
    this.keyboardManager.setPaneNavigatorHandler((direction) => this.paneNavigator.show(direction));
    this.render();
    // Saved popouts wait for the host to be ready, and for React StrictMode to discard its first mount.
    setTimeout(() => { this.popoutsStarted = true; this.popouts.reconcile(); }, 0);
  }

  private popoutsStarted = false;

  private goToPanel(panelId: string): void {
    const tabGroupId = findTabGroupForPanel(this.state.layout, panelId);
    if (tabGroupId) this.dispatch({ type: 'SET_ACTIVE_PANEL', groupId: tabGroupId, panelId });
    if (this.state.placements.get(panelId)?.type === 'floating') this.dispatch({ type: 'BRING_TO_FRONT', panelId });
    this.dispatch({ type: 'SET_ACTIVE_PANE', panelId });
    this.popouts.focus(panelId);
  }

  private dispatchFromUser(action: DockAction): void {
    if (action.type === 'CLOSE_PANEL') this.closePanel(action.panelId);
    else this.dispatch(action);
  }

  private static readonly NON_UNDOABLE_ACTIONS = new Set([
    'SET_ACTIVE_PANEL', 'SET_ACTIVE_PANE', 'NAVIGATE', 'BRING_TO_FRONT',
    'UPDATE_FLOATING', 'UPDATE_POPOUT', 'ACTIVATE_OVERFLOW_TAB', 'RESIZE_SPLIT',
  ]);

  /** The sizes in pixels that folding and opening a pinned side go by, which the state does not hold. */
  private measured(action: DockAction): DockAction {
    const along = (edge: DockEdge, el?: HTMLElement) => (edge === 'left' || edge === 'right' ? el?.offsetWidth : el?.offsetHeight) || undefined;
    if (action.type === 'UNPIN_PANEL' && action.size === undefined) {
      const group = findTabGroupById(this.state.layout, findTabGroupForPanel(this.state.layout, action.panelId) ?? '');
      if (!group?.side) return action;
      // By its share where it has one of the whole layout: measured, it would lose the splitter's width at each fold.
      const { layout } = this.state, i = layout.type === 'split' ? layout.children.indexOf(group) : -1;
      const across = layout.type === 'split' && (layout.direction === 'horizontal') === (group.side === 'left' || group.side === 'right');
      const room = along(group.side, this.layoutContentEl);
      const share = across && i >= 0 && room ? Math.round(layout.sizes[i] / layout.sizes.reduce((a, b) => a + b, 0) * room) : undefined;
      return { ...action, size: share ?? along(group.side, this.tabGroupViews.get(group.id)?.element) };
    }
    if ((action.type === 'PIN_PANEL' || action.type === 'PIN_TO_SIDE') && action.room === undefined) {
      const at = this.state.placements.get(action.panelId);
      const edge = action.type === 'PIN_TO_SIDE' ? action.edge : at?.type === 'unpinned' ? at.edge : undefined;
      const room = edge && along(edge, this.layoutContentEl);
      if (!room) return action;
      // The strip goes when all it held is in the side: the side then has its room too.
      const goes = [...this.state.placements.values()].every(p => p.type !== 'unpinned' || p.edge !== edge || p.side);
      return { ...action, room: room + (goes && along(edge, this.getStripContainer(edge)) || 0) };
    }
    return action;
  }

  dispatch(action: DockAction, undoable = true): void {
    action = this.measured(action);
    const prevState = this.state;
    if (isDockManagerDebugEnabled()) debugLog('DOCK_ACTION', action.type, action);
    if (undoable && !DockviewComponent.NON_UNDOABLE_ACTIONS.has(action.type)) this.historyManager.push(prevState);
    try { this.state = dockReducer(this.state, action); }
    catch (err) { console.error('[DockviewComponent] Reducer error for', action.type, err); return; }
    if (this.state !== prevState) {
      const lost = findLostPanels(prevState, this.state);
      if (lost.length > 0) {
        console.error('[DockManager] PANEL LOST after', action.type, 'panels=', lost,
          { action, prevLayout: prevState.layout, nextLayout: this.state.layout });
        if (this.options.strictMode) {
          console.warn('[DockManager] strictMode: rolling back to previous state');
          this.state = prevState;
          return;
        }
      }
      if (isDockManagerDebugEnabled() || this.options.strictMode) {
        const violations = checkLayoutInvariants(this.state);
        if (violations.length > 0) {
          const summary = violations.map(v => `[${v.kind}] ${v.detail}`).join('\n  ');
          console.warn(`[DockManager] ${violations.length} invariant violation(s) after ${action.type}:\n  ${summary}`);
          if (isDockManagerDebugEnabled()) {
            const byType = (s: DockManagerState, t: string) => [...s.placements.entries()].filter(([, p]) => p.type === t).map(([id]) => id);
            console.warn('[DockManager] violation context', {
              action, violations,
              prevLayout: prevState.layout, nextLayout: this.state.layout,
              floating: [byType(prevState, 'floating'), byType(this.state, 'floating')],
              unpinned: [byType(prevState, 'unpinned'), byType(this.state, 'unpinned')],
              popout: [byType(prevState, 'popout'), byType(this.state, 'popout')],
            });
          }
          if (this.options.strictMode) {
            console.warn('[DockManager] strictMode: rolling back due to invariant violation(s)');
            this.state = prevState;
            return;
          }
        }
      }
      try { this.render(); } catch (e) { console.error('[DockviewComponent] Render error after', action.type, e); }
      try { this.options.onStateChange?.(this.state); } catch (e) { console.error('[DockviewComponent] onStateChange error:', e); }
    }
  }

  undo(): void {
    const s = this.historyManager.undo(this.state);
    if (s) { this.state = s; this.render(); this.options.onStateChange?.(this.state); }
  }

  redo(): void {
    const s = this.historyManager.redo(this.state);
    if (s) { this.state = s; this.render(); this.options.onStateChange?.(this.state); }
  }

  getState(): DockManagerState { return this.state; }

  get api(): DockviewApi {
    if (!this._api) {
      this._api = new DockviewApi(
        () => this.state,
        (action: DockAction) => this.dispatch(action),
        () => this.undo(),
        () => this.redo(),
      );
      this._api._setPopoutHandler(this.popouts);
      this._api._setDebugOverlayHandler((enabled) => this.setDebugOverlay(enabled));
    }
    return this._api;
  }

  private resolveThemeMode(theme?: 'light' | 'dark' | DockTheme): 'light' | 'dark' {
    if (!theme) return 'light';
    if (typeof theme === 'string') return theme;
    return theme.mode;
  }

  private applyThemeOption(theme?: 'light' | 'dark' | DockTheme): void {
    this.applyThemeTo(this.rootEl, theme);
    this.popouts.updateTheme();
  }

  private applyThemeTo(el: HTMLElement, theme = this.options.theme): void {
    const mode = this.resolveThemeMode(theme);
    el.classList.toggle('dark', mode === 'dark');
    applyTheme(el, typeof theme === 'object' && theme !== null ? theme : mode === 'dark' ? vsCodeDark : vsCodeLight);
  }

  /** Hides the buttons by class: rebuilding them on every host render would drop keyboard focus. */
  private applyPopoutOption(): void {
    this.rootEl.classList.toggle('dock-popout-off', this.options.allowPopout === false);
  }

  updateOptions(options: Partial<DockviewComponentOptions>): void {
    Object.assign(this.options, options);
    if (options.theme !== undefined) this.applyThemeOption(options.theme);
    this.applyPopoutOption();
    if ('allowRootDock' in options) this.dragManager.setAllowRootDock(options.allowRootDock);
    if ('resourceStrings' in options) {
      Object.assign(this.strings, resolveResourceStrings(options.resourceStrings));
      relabel(this.rootEl, this.strings);
      this.popouts.relabel();
    }
    if (options.onWillDrop !== undefined) {
      this.dragManager.setOnWillDrop(options.onWillDrop
        ? (event, sourceId, targetId, position) => { options.onWillDrop?.(event, sourceId, targetId, position); }
        : undefined);
    }
  }

  getPanelApi(panelId: string): PanelApi {
    let api = this.panelApis.get(panelId);
    if (!api) {
      api = new PanelApi(panelId);
      api._setConfigAccessor(() => this.state.panels.get(panelId));
      api._setUpdateHandler((id, updates) => { this.dispatch({ type: 'UPDATE_PANEL_CONFIG', panelId: id, config: updates }); });
      api._setAttentionHandler((id, attention) => {
        this.rootEl.querySelector(`[data-tab-id="${id}"]`)?.classList.toggle('dock-tab-attention', attention);
      });
      this.panelApis.set(panelId, api);
    }
    return api;
  }

  private computeNodeMinSize(node: LayoutNode, axis: 'horizontal' | 'vertical'): number {
    if (node.type === 'tabgroup') {
      let maxMin = 0;
      for (const pid of node.panels) {
        const p = this.state.panels.get(pid);
        if (!p) continue;
        const m = axis === 'horizontal' ? (p.minimumWidth ?? p.minimumSize ?? 0) : (p.minimumHeight ?? p.minimumSize ?? 0);
        if (m > maxMin) maxMin = m;
      }
      return maxMin;
    }
    if (node.direction === axis) return node.children.reduce((sum, c) => sum + this.computeNodeMinSize(c, axis), 0);
    return node.children.reduce((m, c) => Math.max(m, this.computeNodeMinSize(c, axis)), 0);
  }

  private computeNodeMaxSize(node: LayoutNode, axis: 'horizontal' | 'vertical'): number {
    if (node.type === 'tabgroup') {
      let minMax = Infinity;
      for (const pid of node.panels) {
        const p = this.state.panels.get(pid);
        if (!p) continue;
        const m = axis === 'horizontal' ? p.maximumWidth : p.maximumHeight;
        if (m !== undefined && m < minMax) minMax = m;
      }
      return minMax;
    }
    if (node.direction === axis) return node.children.reduce((sum, c) => sum + this.computeNodeMaxSize(c, axis), 0);
    return node.children.reduce((m, c) => Math.min(m, this.computeNodeMaxSize(c, axis)), Infinity);
  }

  private propagatePanelApiState(): void {
    const visible = new Set<string>();
    const walk = (node: LayoutNode): void => {
      if (node.type === 'tabgroup') { if (node.activePanel) visible.add(node.activePanel); }
      else { for (const c of node.children) walk(c); }
    };
    walk(this.state.layout);
    for (const [panelId, placement] of this.state.placements) {
      if (placement.type === 'floating' || placement.type === 'popout') visible.add(panelId);
    }
    const activeId = this.state.activePaneId;
    for (const [panelId, api] of this.panelApis) {
      api._setVisible(visible.has(panelId));
      api._setActive(panelId === activeId);
    }
  }

  private cleanupPanelApis(): void {
    for (const [panelId, api] of this.panelApis) {
      if (!this.state.panels.has(panelId)) { api._dispose(); this.panelApis.delete(panelId); this.destroyContent(panelId); }
    }
    for (const panelId of Array.from(this.renderManager.panelIds())) {
      if (!this.state.panels.has(panelId)) this.destroyContent(panelId);
    }
  }

  private setDebugOverlay(enabled: boolean): void {
    if (!enabled) { this.debugOverlayEl?.remove(); this.debugOverlayEl = null; return; }
    if (!this.debugOverlayEl) {
      this.debugOverlayEl = document.createElement('div');
      this.debugOverlayEl.className = 'dock-debug-overlay';
      this.debugOverlayEl.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:10030;';
      this.rootEl.appendChild(this.debugOverlayEl);
    }
    this.debugOverlayEl.innerHTML = '';
    const rootRect = this.rootEl.getBoundingClientRect();
    const addLabel = (el: HTMLElement, text: string, bg: string) => {
      const rect = el.getBoundingClientRect();
      const label = document.createElement('div');
      label.style.cssText = `position:absolute;left:${rect.left - rootRect.left}px;top:${rect.top - rootRect.top}px;background:${bg};color:#fff;font-size:9px;padding:1px 4px;border-radius:2px;font-family:monospace;`;
      label.textContent = text;
      this.debugOverlayEl!.appendChild(label);
    };
    this.rootEl.querySelectorAll<HTMLElement>('[data-dock-target]').forEach(el => {
      addLabel(el, `${el.getAttribute('data-dock-target')} | ${el.getAttribute('data-panel-id') || ''}`, 'rgba(0,0,0,0.6)');
    });
    this.rootEl.querySelectorAll<HTMLElement>('.dock-splitter').forEach(el => {
      const val = el.getAttribute('aria-valuenow');
      if (val) addLabel(el, `${val}%`, 'rgba(128,0,255,0.7)');
    });
  }

  dispose(): void {
    for (const m of [this.dragManager, this.focusManager, this.keyboardManager]) m.dispose();
    this.panelFinder?.dispose();
    this.paneNavigator.dispose();
    this.popouts.dispose();
    const disposeMap = (map: Map<unknown, { dispose(): void }>) => { for (const [, v] of map) v.dispose(); map.clear(); };
    for (const [, api] of this.panelApis) api._dispose();
    this.panelApis.clear();
    disposeMap(this.tabGroupViews);
    disposeMap(this.splitViews);
    disposeMap(this.floatingViews);
    disposeMap(this.unpinnedStripViews);
    if (this.maximizeOverlay) { this.maximizeOverlay.dispose(); this.maximizeOverlay = null; }
    this.renderManager.dispose();
    this.rootEl.removeEventListener('mousedown', this.onActionClick);
    this.rootEl.removeEventListener('click', this.onKeyboardClick);
    this.rootEl.parentNode?.removeChild(this.rootEl);
    releaseStyles();
  }

  /** A click with no mouse press before it: Enter or Space on the popout button, or an arrow key's on the next tab. */
  private onKeyboardClick = (e: MouseEvent): void => {
    if (e.detail !== 0) return;
    const tabId = (e.target as HTMLElement).getAttribute('data-tab-id');
    if (tabId && !this.state.panels.get(tabId)?.disabled) this.goToPanel(tabId);
    const btn = (e.target as HTMLElement).closest<HTMLElement>('button[data-action="popout"]');
    if (btn) void this.popouts.popout({ panelId: btn.getAttribute('data-panel-id') || '' });
  };

  private onActionClick = (e: MouseEvent): void => {
    if (e.button !== 0) return;
    const btn = (e.target as HTMLElement).closest<HTMLElement>('button[data-action]');
    if (!btn) return;
    e.stopPropagation();
    const action = btn.getAttribute('data-action');
    const panelId = btn.getAttribute('data-panel-id') || '';
    if (this.state.panels.get(panelId)?.disabled && action !== 'restore') return;
    switch (action) {
      case 'close': this.closePanel(panelId); break;
      case 'maximize': this.dispatch({ type: 'MAXIMIZE_PANEL', panelId }); break;
      case 'restore': this.dispatch({ type: 'RESTORE_PANEL', panelId }); break;
      case 'float': {
        const rect = btn.closest('.dock-tab-group')?.getBoundingClientRect();
        const rootRect = this.rootEl.getBoundingClientRect();
        const fw = 400, fh = 300;
        const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));
        const fx = clamp(rect ? rect.left + 40 : 200, rootRect.left, rootRect.right - fw - 20) - rootRect.left;
        const fy = clamp(rect ? rect.top + 40 : 200, rootRect.top, rootRect.bottom - fh - 20) - rootRect.top;
        this.dispatch({ type: 'FLOAT_PANEL', panelId, x: fx, y: fy, width: fw, height: fh });
        break;
      }
      case 'popout': void this.popouts.popout({ panelId }); break;
      case 'unpin': this.dispatch({ type: 'UNPIN_PANEL', panelId }); break;
      case 'dock-back': {
        if (this.state.panels.get(panelId)?.dockable === false) break;
        this.dispatch({ type: 'DOCK_FLOATING', panelId, targetGroupId: 'default', position: 'center' });
        break;
      }
      case 'pin': this.dispatch({ type: 'PIN_PANEL', panelId }); break;
    }
  };

  /** Closes a panel for the user; `api.closePanel` is not held to these rules. */
  private closePanel(panelId: string): void {
    if (this.state.panels.get(panelId)?.disabled) return;
    if (this.options.onWillClose) {
      const event = createPreventableEvent('willClose', panelId);
      this.options.onWillClose(event, panelId);
      if (event.defaultPrevented) return;
    }
    this.dispatch({ type: 'CLOSE_PANEL', panelId });
  }

  private getOrCreateContent(panelId: string, parentContainer: HTMLElement): IDisposable {
    return this.renderManager.bindPlaceholder(panelId, parentContainer);
  }

  private destroyContent(panelId: string): void {
    this.renderManager.destroyContainer(panelId);
  }

  private render(): void {
    try {
      this.renderLayout();
      this.renderFloatingPanels();
      this.renderUnpinnedStrips();
      if (this.popoutsStarted) this.popouts.reconcile();
      this.renderMaximizeOverlay();
      this.propagatePanelApiState();
    } catch (err) { console.error('[DockviewComponent] Render error:', err); }
  }

  private renderLayout(): void {
    const layoutEl = this.renderLayoutNode(this.state.layout);
    // Moved, never detached and re-inserted: panel content inside (an iframe) keeps its state.
    if (this.layoutContentEl.firstChild !== layoutEl) moveInto(this.layoutContentEl, layoutEl);
    for (const child of Array.from(this.layoutContentEl.childNodes)) if (child !== layoutEl) this.layoutContentEl.removeChild(child);
    this.cleanupStaleViews();
    this.cleanupPanelApis();
  }

  private renderLayoutNode(node: LayoutNode): HTMLElement {
    return node.type === 'tabgroup' ? this.renderTabGroup(node) : this.renderSplit(node);
  }

  private renderTabGroup(node: TabGroupNode): HTMLElement {
    const existing = this.tabGroupViews.get(node.id);
    if (existing) {
      existing.update(node, this.state.panels, this.state.activePaneId, this.state.maximizedPanelId);
      return existing.element;
    }
    const callbacks: TabGroupViewCallbacks = {
      onClosePanel: (panelId) => { this.closePanel(panelId); },
      onFloatPanel: (panelId) => { this.dispatch({ type: 'FLOAT_PANEL', panelId, x: 200, y: 200, width: 400, height: 300 }); },
      canPopout: (panelId) => canPopout(this.state, panelId),
      onPopoutPanel: (panelId) => { void this.popouts.popout({ panelId }); },
      isPopoutAllowed: (panelId) => this.popouts.isAllowed(panelId),
      onMaximizePanel: (panelId) => { this.dispatch({ type: 'MAXIMIZE_PANEL', panelId }); },
      onRestorePanel: (panelId) => { this.dispatch({ type: 'RESTORE_PANEL', panelId }); },
      onUnpinPanel: (panelId) => { this.dispatch({ type: 'UNPIN_PANEL', panelId }); },
      onSetActivePanel: (tabGroupId, panelId) => { this.dispatch({ type: 'SET_ACTIVE_PANEL', groupId: tabGroupId, panelId }); },
      onSetActivePane: (panelId) => { this.dispatch({ type: 'SET_ACTIVE_PANE', panelId }); },
      onSaveLayout: this.options.onSaveLayout ? () => this.options.onSaveLayout!(this.state) : undefined,
      onSetHeaderCollapsed: (tabGroupId, collapsed) => { this.dispatch({ type: 'SET_HEADER_COLLAPSED', groupId: tabGroupId, collapsed }); },
      onToggleMaximize: (panelId) => {
        this.dispatch({ type: this.state.maximizedPanelId === panelId ? 'RESTORE_PANEL' : 'MAXIMIZE_PANEL', panelId });
      },
      createContent: (panelId, container) => this.getOrCreateContent(panelId, container),
      createTab: this.options.createTab,
      createHeaderActions: this.options.createHeaderActions,
      createWatermark: this.options.createWatermark,
    };
    const view = new TabGroupView(node, this.state.panels, this.state.activePaneId, this.state.maximizedPanelId, callbacks, this.strings);
    this.tabGroupViews.set(node.id, view);
    return view.element;
  }

  private renderSplit(node: SplitNode): HTMLElement {
    const existing = this.splitViews.get(node.id);
    if (existing) {
      const containers = existing.getChildContainers();
      if (containers.length === node.children.length) {
        const childEls: HTMLElement[] = [];
        let cycle = false;
        for (let i = 0; i < node.children.length; i++) {
          const childEl = this.renderLayoutNode(node.children[i]);
          if (childEl === existing.element || childEl.contains(containers[i])) { cycle = true; break; }
          childEls.push(childEl);
        }
        if (!cycle) {
          existing.updateSizes(node.sizes);
          for (let i = 0; i < node.children.length; i++) {
            if (containers[i].firstChild !== childEls[i]) {
              moveInto(containers[i], childEls[i]);
              for (const child of Array.from(containers[i].childNodes)) if (child !== childEls[i]) containers[i].removeChild(child);
            }
          }
          return existing.element;
        }
      }
      this.splitViews.delete(node.id);
    }
    const view = new SplitView(node, {
      onResizeSplit: (splitId, sizes) => { this.dispatch({ type: 'RESIZE_SPLIT', splitId, sizes }); },
      createChildView: (childNode) => this.renderLayoutNode(childNode),
      getChildMinSize: (childNode, axis) => this.computeNodeMinSize(childNode, axis),
      getChildMaxSize: (childNode, axis) => this.computeNodeMaxSize(childNode, axis),
      // Built in the document (limbo), so the views it takes keep their content.
      stage: (element) => moveInto(this.renderManager.element, element),
    });
    // The view it replaces goes only now, once the new one has taken the children it keeps.
    if (existing) {
      existing.element.parentNode?.removeChild(existing.element);
      existing.dispose();
    }
    this.splitViews.set(node.id, view);
    return view.element;
  }

  private renderFloatingPanels(): void {
    const floatingPlacements = new Map<string, Placement & { type: 'floating' }>();
    for (const [panelId, placement] of this.state.placements) {
      if (placement.type === 'floating') floatingPlacements.set(panelId, placement as Placement & { type: 'floating' });
    }
    for (const [id, view] of this.floatingViews) {
      if (!floatingPlacements.has(id)) {
        view.dispose();
        this.floatingViews.delete(id);
        if (this.state.panels.has(id)) {
          for (const [, tgView] of this.tabGroupViews) {
            if (tgView.containsPanel(id)) { tgView.invalidateContentSlot(id); break; }
          }
        }
      }
    }
    for (const [fpId, placement] of floatingPlacements) {
      const panel = this.state.panels.get(fpId);
      if (!panel) continue;
      const fp: FloatingPanel = { panelId: fpId, x: placement.x, y: placement.y, width: placement.width, height: placement.height, zIndex: placement.zIndex };
      const existing = this.floatingViews.get(fpId);
      if (existing) {
        existing.update(fp, panel, this.state.activePaneId);
      } else {
        const callbacks: FloatingWindowViewCallbacks = {
          onUpdateFloating: (panelId, updates) => { this.dispatch({ type: 'UPDATE_FLOATING', panelId, ...updates }); },
          onBringToFront: (panelId) => { this.dispatch({ type: 'BRING_TO_FRONT', panelId }); },
          onDockBack: (panelId) => {
            this.dispatch({ type: 'DOCK_FLOATING', panelId, targetGroupId: '', position: 'center' });
          },
          onClosePanel: (panelId) => { this.closePanel(panelId); },
          onSetActivePane: (panelId) => { this.dispatch({ type: 'SET_ACTIVE_PANE', panelId }); },
          onDockToTarget: (panelId, targetId, position) => { this.dispatch({ type: 'DOCK_FLOATING', panelId, targetGroupId: targetId, position }); },
          canPopout: (panelId) => canPopout(this.state, panelId),
          getDragManager: () => this.dragManager,
          createContent: (panelId, container) => this.getOrCreateContent(panelId, container),
        };
        const view = new FloatingWindowView(fp, panel, this.state.activePaneId, callbacks, this.strings);
        this.floatingViews.set(fpId, view);
        this.rootEl.appendChild(view.element);
      }
    }
  }

  private getStripContainer(edge: DockEdge): HTMLDivElement {
    return edge === 'left' ? this.leftStripContainer : edge === 'right' ? this.rightStripContainer
      : edge === 'top' ? this.topStripContainer : this.bottomStripContainer;
  }

  private renderUnpinnedStrips(): void {
    const edges: DockEdge[] = ['left', 'right', 'top', 'bottom'];
    const unpinnedPanels: import('../types/dock').UnpinnedPanel[] = [];
    for (const [panelId, placement] of this.state.placements) {
      if (placement.type === 'unpinned') unpinnedPanels.push({ panelId, edge: placement.edge, size: placement.size });
    }
    for (const edge of edges) {
      const edgePanels = unpinnedPanels.filter((p) => p.edge === edge);
      const container = this.getStripContainer(edge);
      if (edgePanels.length === 0) {
        const existing = this.unpinnedStripViews.get(edge);
        if (existing) { existing.dispose(); this.unpinnedStripViews.delete(edge); }
        container.style.display = 'none';
        continue;
      }
      container.style.display = '';
      const existing = this.unpinnedStripViews.get(edge);
      if (existing) {
        existing.update(edgePanels, this.state.panels);
      } else {
        const view = new UnpinnedStripView(edge, edgePanels, this.state.panels, {
          onPinPanel: (panelId) => { this.dispatch({ type: 'PIN_PANEL', panelId }); },
          onClosePanel: (panelId) => { this.closePanel(panelId); },
          onResizeUnpinned: (panelId, size) => { this.dispatch({ type: 'RESIZE_UNPINNED', panelId, size }); },
          createContent: (panelId, cont) => this.getOrCreateContent(panelId, cont),
        }, this.strings);
        this.unpinnedStripViews.set(edge, view);
        container.appendChild(view.stripEl);
      }
    }
  }

  private renderMaximizeOverlay(): void {
    if (this.state.maximizedPanelId) {
      const panel = this.state.panels.get(this.state.maximizedPanelId);
      if (panel) {
        if (this.maximizeOverlay && this.maximizeOverlayPanelId !== this.state.maximizedPanelId) {
          this.maximizeOverlay.dispose();
          this.maximizeOverlay = null;
        }
        if (!this.maximizeOverlay) {
          this.maximizeOverlayPanelId = this.state.maximizedPanelId;
          this.maximizeOverlay = new MaximizeOverlayView(this.state.maximizedPanelId, panel, {
            onRestorePanel: (panelId) => { this.dispatch({ type: 'RESTORE_PANEL', panelId }); },
            createContent: (panelId, container) => this.getOrCreateContent(panelId, container),
          }, this.strings);
          this.rootEl.appendChild(this.maximizeOverlay.element);
        }
      }
    } else if (this.maximizeOverlay) {
      const restoredPanelId = this.maximizeOverlayPanelId;
      this.maximizeOverlay.dispose();
      this.maximizeOverlay = null;
      this.maximizeOverlayPanelId = undefined;
      if (restoredPanelId) {
        for (const [, view] of this.tabGroupViews) {
          if (view.containsPanel(restoredPanelId)) { view.invalidateContentSlot(restoredPanelId); break; }
        }
      }
    }
  }

  private cleanupStaleViews(): void {
    const tgIds = new Set<string>();
    const splitIds = new Set<string>();
    this.collectNodeIds(this.state.layout, tgIds, splitIds);
    const prune = <V extends { dispose(): void }>(map: Map<string, V>, live: Set<string>) => {
      for (const [id, v] of map) { if (!live.has(id)) { v.dispose(); map.delete(id); } }
    };
    prune(this.tabGroupViews, tgIds);
    prune(this.splitViews, splitIds);
  }

  private collectNodeIds(node: LayoutNode, tabGroupIds: Set<string>, splitIds: Set<string>): void {
    if (node.type === 'tabgroup') { tabGroupIds.add(node.id); }
    else { splitIds.add(node.id); for (const c of node.children) this.collectNodeIds(c, tabGroupIds, splitIds); }
  }
}
