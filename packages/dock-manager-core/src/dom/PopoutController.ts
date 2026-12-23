import type { DockManagerState, PanelConfig, Placement } from '../types/dock';
import type { DockAction } from '../reducer/dockReducer';
import type { DockResourceStrings } from '../types/resourceStrings';
import type { PanelApi } from '../api/PanelApi';
import type { IDisposable } from '../utils/lifecycle';
import { genId } from '../layout/LayoutTree';
import { canPopout } from '../reducer/dockReducer';
import { relabel } from './labels';
import { KeyboardManager } from './KeyboardManager';
import { PopoutView } from './views/PopoutView';
import {
  PopoutWindowManager, type PopoutBounds, type PopoutFailure, type PopoutOpenResult,
  type PopoutWindowAdapter, type PopoutWindowHandle,
} from './PopoutWindowManager';

export interface PopoutPanelOptions extends Partial<PopoutBounds> {
  panelId: string;
}

export interface PopoutFailedEvent extends PopoutFailure {
  panelId: string;
  /** True when a saved or undone popout could not be reopened. The panel now floats instead. */
  restoring: boolean;
}

export interface PopoutOptions {
  /** Offer popout windows at all. Default true. Per panel: `PanelConfig.allowPopout`. */
  allowPopout?: boolean;
  /** Same-origin page to open popouts on, for a strict CSP or a container that needs one. Default `about:blank`. */
  popoutUrl?: string;
  /** Opens the windows. Default `window.open`; see `createOpenFinPopoutAdapter`. */
  popoutAdapter?: PopoutWindowAdapter;
  onPopoutOpened?: (panelId: string, window: Window) => void;
  onPopoutClosed?: (panelId: string) => void;
  onPopoutFailed?: (event: PopoutFailedEvent) => void;
}

export interface PopoutControllerHost {
  rootEl: HTMLElement;
  options: () => PopoutOptions & { keyboardShortcuts?: boolean };
  strings: DockResourceStrings;
  getState: () => DockManagerState;
  dispatch: (action: DockAction, undoable?: boolean) => void;
  /** For key presses: closing asks `onWillClose` first. */
  dispatchFromUser: (action: DockAction) => void;
  createContent: (panelId: string, container: HTMLElement) => IDisposable;
  getPanelApi: (panelId: string) => PanelApi;
  applyTheme: (el: HTMLElement) => void;
  undo: () => void;
  redo: () => void;
  togglePanelFinder: () => void;
}

interface Entry {
  handle?: PopoutWindowHandle;
  view?: PopoutView;
  keyboard?: KeyboardManager;
  opening?: Promise<boolean>;
}

type PopoutPlacement = Extract<Placement, { type: 'popout' }>;

/**
 * Keeps one window open for every panel the state places in a popout. A user's popout opens its
 * window first and changes the state only if that worked; a popout that arrives with the state
 * (a loaded layout, undo, redo, a dispatched action) opens its window after, or floats.
 */
export class PopoutController {
  private readonly entries = new Map<string, Entry>();
  private readonly windows: PopoutWindowManager;
  private disposed = false;

  constructor(private readonly host: PopoutControllerHost) {
    this.windows = new PopoutWindowManager({
      adapter: () => host.options().popoutAdapter,
      url: () => host.options().popoutUrl,
      styleRoot: host.rootEl,
    });
  }

  isAllowed(panelId: string): boolean {
    return this.host.options().allowPopout !== false && canPopout(this.host.getState(), panelId);
  }

  getWindow(panelId: string): Window | null { return this.entries.get(panelId)?.handle?.window ?? null; }

  focus(panelId: string): boolean {
    const handle = this.entries.get(panelId)?.handle;
    handle?.focus();
    return !!handle;
  }

  popout({ panelId, ...bounds }: PopoutPanelOptions): Promise<boolean> {
    const existing = this.entries.get(panelId);
    if (existing?.opening) return existing.opening;
    if (existing) { this.focus(panelId); return Promise.resolve(true); }
    if (this.disposed || !this.isAllowed(panelId)) return Promise.resolve(false);
    const placement: PopoutPlacement = { type: 'popout', windowName: `dock-popout-${genId()}`, ...this.defaultBounds(panelId), ...bounds };
    return this.open(panelId, placement, (entry, result) => {
      if ('failure' in result) { this.fail(panelId, result.failure, false); return false; }
      if (this.disposed || !this.isAllowed(panelId)) { result.handle.close(); this.entries.delete(panelId); return false; }
      entry.handle = result.handle;
      const { type: _, ...rest } = placement;
      this.host.dispatch({ type: 'POPOUT_PANEL', panelId, ...rest });
      if (this.placement(panelId)) return true;
      this.unmount(panelId, entry); // strictMode rolled it back
      return false;
    });
  }

  /** Brings windows in line with the state. Runs after the main layout has rendered. */
  reconcile(): void {
    if (this.disposed) return;
    for (const [panelId, entry] of [...this.entries]) if (entry.view && !this.placement(panelId)) this.unmount(panelId, entry);
    const state = this.host.getState();
    for (const [panelId, placement] of state.placements) {
      const panel = state.panels.get(panelId);
      if (placement.type !== 'popout' || !panel) continue;
      const entry = this.entries.get(panelId);
      if (!entry) this.restore(panelId, placement);
      else if (entry.view) { entry.view.update(panel); entry.handle!.setTitle(panel.title); }
      else if (entry.handle) this.mount(panelId, entry, panel);
    }
  }

  updateTheme(): void { for (const { view } of this.entries.values()) if (view) this.host.applyTheme(view.element); }

  relabel(): void { for (const { view } of this.entries.values()) if (view) relabel(view.element, this.host.strings); }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const { view, keyboard } of this.entries.values()) { keyboard?.dispose(); view?.dispose(); }
    this.entries.clear();
    this.windows.dispose();
  }

  private placement(panelId: string): PopoutPlacement | null {
    const p = this.host.getState().placements.get(panelId);
    return p?.type === 'popout' ? p : null;
  }

  private open(panelId: string, p: PopoutPlacement, settle: (entry: Entry, result: PopoutOpenResult) => boolean): Promise<boolean> {
    const entry: Entry = {};
    this.entries.set(panelId, entry);
    const title = this.host.getState().panels.get(panelId)?.title ?? panelId;
    let settled = false;
    const opening = new Promise<boolean>((resolve) => {
      this.windows.open(
        { windowName: p.windowName, title, x: p.x, y: p.y, width: p.width, height: p.height },
        { onClosed: () => this.onWindowClosed(panelId), onBoundsChanged: (b) => this.onBoundsChanged(panelId, b) },
        (result) => {
          settled = true;
          entry.opening = undefined;
          resolve(settle(entry, result));
        },
      );
    });
    if (!settled) entry.opening = opening;
    return opening;
  }

  private restore(panelId: string, placement: PopoutPlacement): void {
    void this.open(panelId, placement, (entry, result) => {
      const wanted = !this.disposed && this.host.getState().panels.has(panelId) && !!this.placement(panelId);
      if ('failure' in result) {
        // Not from inside the render that asked for the window.
        queueMicrotask(() => { this.fail(panelId, result.failure, wanted); });
        return false;
      }
      if (!wanted) { result.handle.close(); this.entries.delete(panelId); return false; }
      entry.handle = result.handle;
      this.mount(panelId, entry, this.host.getState().panels.get(panelId)!);
      return true;
    });
  }

  private fail(panelId: string, failure: PopoutFailure, restoring: boolean): void {
    this.entries.delete(panelId);
    if (this.disposed) return;
    const p = restoring && this.placement(panelId);
    if (p) {
      const root = this.host.rootEl;
      const width = Math.min(p.width, Math.max(200, root.clientWidth - 80)), height = Math.min(p.height, Math.max(150, root.clientHeight - 80));
      // Not an undo step: undoing it would only try the same window again.
      this.host.dispatch({ type: 'FLOAT_PANEL', panelId, x: 40, y: 40, width, height }, false);
    }
    const { onPopoutFailed } = this.host.options();
    if (onPopoutFailed) onPopoutFailed({ panelId, restoring, ...failure });
    else console.warn(`[DockManager] could not open a popout window for "${panelId}" (${failure.reason})`, failure.error ?? '');
  }

  private mount(panelId: string, entry: Entry, panel: PanelConfig): void {
    const { host } = this, handle = entry.handle!;
    const view = entry.view = new PopoutView(handle.container, panel, {
      onDockBack: () => this.dockBack(panelId),
      onActivate: () => { if (host.getState().activePaneId !== panelId) host.dispatch({ type: 'SET_ACTIVE_PANE', panelId }); },
      onResize: (width, height) => host.getPanelApi(panelId)._setDimensions({ width, height }),
      createContent: (container) => host.createContent(panelId, container),
    }, host.strings);
    host.applyTheme(view.element);
    entry.keyboard = new KeyboardManager({
      containerElement: view.element, dispatch: host.dispatchFromUser, getState: host.getState,
      onUndo: host.undo, onRedo: host.redo,
      onPanelFinder: () => { window.focus(); host.togglePanelFinder(); },
      isEnabled: () => host.options().keyboardShortcuts !== false,
    });
    host.options().onPopoutOpened?.(panelId, handle.window);
  }

  private unmount(panelId: string, entry: Entry): void {
    this.entries.delete(panelId);
    entry.keyboard?.dispose();
    entry.view?.dispose(); // its content goes back to the main document before the window does
    entry.handle?.close();
    if (entry.view) this.host.options().onPopoutClosed?.(panelId);
  }

  private onWindowClosed(panelId: string): void { if (!this.disposed && this.placement(panelId)) this.dockBack(panelId); }

  private dockBack(panelId: string): void {
    const p = this.placement(panelId);
    if (!p) return;
    if (this.host.getState().panels.get(panelId)?.dockable === false)
      this.host.dispatch({ type: 'FLOAT_PANEL', panelId, x: 40, y: 40, width: p.width, height: p.height });
    else this.host.dispatch({ type: 'DOCK_POPOUT', panelId, targetGroupId: '', position: 'center' });
  }

  private onBoundsChanged(panelId: string, b: PopoutBounds): void {
    const p = this.placement(panelId);
    if (p && (p.x !== b.x || p.y !== b.y || p.width !== b.width || p.height !== b.height))
      this.host.dispatch({ type: 'UPDATE_POPOUT', panelId, ...b });
  }

  /** Over the panel where it is now. */
  private defaultBounds(panelId: string): PopoutBounds {
    const root = this.host.rootEl;
    const visible = root.querySelector(`[data-panel-container-id="${CSS.escape(panelId)}"]`)?.getBoundingClientRect();
    const rect = visible && visible.width >= 100 && visible.height >= 60 ? visible : null;
    const from = rect ?? root.getBoundingClientRect();
    const frame = Math.max(0, (window.outerWidth - window.innerWidth) / 2);
    const chrome = Math.max(0, window.outerHeight - window.innerHeight - frame);
    return {
      x: Math.round(window.screenX + frame + from.left), y: Math.round(window.screenY + chrome + from.top),
      width: Math.round(rect?.width ?? 600), height: Math.round(rect?.height ?? 400),
    };
  }
}
