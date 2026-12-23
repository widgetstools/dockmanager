import { PopoutStyleSync } from './PopoutStyleSync';

/** Why a popout window could not be used. */
export type PopoutFailureReason =
  /** `popoutUrl` is not same-origin with the page, or uses a scheme that runs script. */
  | 'invalid-url'
  /** No window was opened: a popup blocker, or the adapter returned nothing or threw. */
  | 'blocked'
  /** A window opened, but its document cannot be reached (another origin or process), or never loaded. */
  | 'unreachable'
  /** The window, or the dock manager, went away before the window was ready. */
  | 'closed';

export interface PopoutFailure {
  reason: PopoutFailureReason;
  error?: unknown;
}

export interface PopoutBounds { x: number; y: number; width: number; height: number; }

/** What an adapter is asked to open. Bounds are in screen coordinates. */
export interface PopoutWindowRequest extends PopoutBounds {
  windowName: string;
  title: string;
  /** `about:blank`, or the absolute form of the `popoutUrl` option. */
  url: string;
}

/** A window opened by an adapter. `window` must be same-origin and scriptable from this page. */
export interface PopoutWindowHost {
  window: Window;
  close(): void;
  focus?(): void;
  /** Native bounds events. Without it the window's position and size are polled. */
  onBoundsChanged?(listener: (bounds: PopoutBounds) => void): () => void;
  /** A native close event. `window.closed` is watched either way. */
  onClosed?(listener: () => void): () => void;
}

/** Opens popout windows. Replace it to use a desktop container's own windows. */
export interface PopoutWindowAdapter {
  open(request: PopoutWindowRequest): PopoutWindowHost | null | Promise<PopoutWindowHost | null>;
}

/** The default adapter: `window.open`. */
export const browserPopoutAdapter: PopoutWindowAdapter = {
  open({ url, windowName, x, y, width, height }) {
    const px = Math.round;
    const features = `popup=yes,left=${px(x)},top=${px(y)},width=${px(width)},height=${px(height)}`;
    const win = window.open(url, windowName, features);
    return win && { window: win, close: () => win.close() };
  },
};

export interface PopoutWindowHandle {
  readonly windowName: string;
  readonly window: Window;
  /** Lives as long as the handle, even if the window's page is reloaded. */
  readonly container: HTMLElement;
  setTitle(title: string): void;
  focus(): void;
  /** Closes the window without calling `onClosed`. */
  close(): void;
}

export interface PopoutWindowCallbacks {
  /** The window was closed by the user or its container, not through the handle. */
  onClosed?: () => void;
  onBoundsChanged?: (bounds: PopoutBounds) => void;
}

export type PopoutOpenResult = { handle: PopoutWindowHandle } | { failure: PopoutFailure };

export interface PopoutWindowManagerOptions {
  adapter?: () => PopoutWindowAdapter | undefined;
  url?: () => string | undefined;
  /** A node of the dock manager, to find the stylesheets of the shadow roots around it. */
  styleRoot?: Node;
}

const WATCH_INTERVAL_MS = 250;
const LOAD_POLL_MS = 50;
const LOAD_TIMEOUT_MS = 10_000;

/**
 * The absolute form of a popout url, or an error. Only a page of this origin can be filled with
 * panels, and a saved or host-supplied `javascript:`/`data:` url must never run.
 */
export function resolvePopoutUrl(url: string | undefined): { url: string } | { error: Error } {
  if (!url || url === 'about:blank') return { url: 'about:blank' };
  let resolved: URL;
  try { resolved = new URL(url, document.baseURI); }
  catch { return { error: new Error(`popoutUrl is not a valid URL: ${url}`) }; }
  if (!/^https?:$/.test(resolved.protocol) || resolved.origin !== location.origin)
    return { error: new Error(`popoutUrl must be same-origin with the page: ${url}`) };
  return { url: resolved.href };
}

function documentOf(win: Window): Document | null {
  try { return win.document?.body ? win.document : null; }
  catch { return null; }
}

function isReady(win: Window, url: string): boolean {
  const doc = documentOf(win);
  if (!doc) return false;
  return url === 'about:blank' || (doc.readyState === 'complete' && doc.URL !== 'about:blank');
}

class PopoutHandle implements PopoutWindowHandle {
  readonly container: HTMLElement;
  private mountedDoc: Document | null = null;
  private styles: PopoutStyleSync | null = null;
  private readonly timer: number;
  private readonly unlisten: Array<(() => void) | undefined> = [];
  private lastBounds = '';
  private done = false;

  constructor(
    readonly windowName: string,
    private title: string,
    private readonly url: string,
    private readonly host: PopoutWindowHost,
    private readonly callbacks: PopoutWindowCallbacks,
    private readonly styleRoot: Node | undefined,
    private readonly onDone: () => void,
  ) {
    this.container = document.createElement('div');
    this.container.className = 'dock-popout-root';
    this.container.style.cssText = 'position:fixed;inset:0;overflow:hidden;';
    this.mount();
    this.timer = window.setInterval(this.watch, WATCH_INTERVAL_MS);
    this.unlisten.push(host.onClosed?.(() => this.finish(true)), host.onBoundsChanged?.(this.reportBounds));
  }

  get window(): Window { return this.host.window; }

  setTitle(title: string): void {
    this.title = title;
    if (this.mountedDoc) this.mountedDoc.title = title;
  }

  focus(): void { if (this.host.focus) this.host.focus(); else this.window.focus(); }

  close(): void {
    if (this.done) return;
    this.finish(false);
    this.closeWindow();
  }

  /** Closes the window as the page goes away, without touching the layout. */
  closeWindow(): void { try { this.host.close(); } catch { /* already gone */ } }

  private mount(): void {
    const doc = documentOf(this.window)!;
    this.styles?.dispose();
    this.mountedDoc = doc;
    doc.title = this.title;
    this.styles = new PopoutStyleSync(doc, this.styleRoot);
    Object.assign(doc.body.style, { margin: '0', padding: '0', overflow: 'hidden' });
    doc.body.appendChild(this.container);
    this.window.addEventListener('pagehide', () => {
      // Out before the page unloads: the browser removes the listeners of everything still in it.
      document.adoptNode(this.container);
      // Closed or reloaded is for the watcher to tell: `closed` is not yet set.
      setTimeout(this.watch, 0);
      setTimeout(this.watch, 50);
    });
  }

  private watch = (): void => {
    if (this.done) return;
    if (this.window.closed) { this.finish(true); return; }
    let doc: Document | null;
    try { doc = this.window.document; }
    catch { this.finish(true); this.closeWindow(); return; } // navigated to another origin
    // Reloaded, or its initial blank page was replaced: the panel moves into the new document.
    if (doc !== this.mountedDoc && isReady(this.window, this.url) && doc.readyState === 'complete') this.mount();
    if (!this.host.onBoundsChanged) {
      const w = this.window;
      this.reportBounds({ x: w.screenX, y: w.screenY, width: w.innerWidth, height: w.innerHeight });
    }
  };

  private reportBounds = (b: PopoutBounds): void => {
    const key = `${b.x},${b.y},${b.width},${b.height}`;
    // A minimized or not yet painted window reports no size.
    if (this.done || key === this.lastBounds || !(b.width > 0 && b.height > 0)) return;
    this.lastBounds = key;
    this.callbacks.onBoundsChanged?.(b);
  };

  private finish(notify: boolean): void {
    if (this.done) return;
    this.done = true;
    window.clearInterval(this.timer);
    this.styles?.dispose();
    for (const u of this.unlisten) u?.();
    this.onDone();
    if (notify) this.callbacks.onClosed?.();
  }
}

export class PopoutWindowManager {
  private readonly handles = new Set<PopoutHandle>();
  private disposed = false;

  constructor(private readonly options: PopoutWindowManagerOptions = {}) {
    window.addEventListener('pagehide', this.onPageHide);
  }

  /**
   * Opens a window and reports it through `done`, in the same call when the adapter answers at
   * once and the window needs no loading, so a click's permission to open a popup is not lost.
   */
  open(request: Omit<PopoutWindowRequest, 'url'>, callbacks: PopoutWindowCallbacks, done: (result: PopoutOpenResult) => void): void {
    const fail = (reason: PopoutFailureReason, error?: unknown) => done({ failure: { reason, error } });
    const resolved = resolvePopoutUrl(this.options.url?.());
    if ('error' in resolved) { fail('invalid-url', resolved.error); return; }
    const { url } = resolved;
    const connect = (host: PopoutWindowHost | null) => {
      if (!host) { fail('blocked'); return; }
      this.whenReady(host, url, (failure) => {
        if (failure) { try { host.close(); } catch { /* not ours to close */ } done({ failure }); return; }
        let handle: PopoutHandle;
        try {
          handle = new PopoutHandle(request.windowName, request.title, url, host, callbacks, this.options.styleRoot, () => this.handles.delete(handle));
        } catch (error) { try { host.close(); } catch { /* gone */ } fail('unreachable', error); return; }
        this.handles.add(handle);
        done({ handle });
      });
    };
    let opened: PopoutWindowHost | null | Promise<PopoutWindowHost | null>;
    try { opened = (this.options.adapter?.() ?? browserPopoutAdapter).open({ ...request, url }); }
    catch (error) { fail('blocked', error); return; }
    if (opened && 'then' in opened) opened.then(connect, (error) => fail('blocked', error));
    else connect(opened);
  }

  dispose(): void {
    this.disposed = true;
    window.removeEventListener('pagehide', this.onPageHide);
    for (const h of [...this.handles]) h.close();
  }

  private whenReady(host: PopoutWindowHost, url: string, done: (failure?: PopoutFailure) => void): void {
    const deadline = Date.now() + LOAD_TIMEOUT_MS;
    const check = (): void => {
      if (this.disposed || host.window.closed) { done({ reason: 'closed' }); return; }
      try { void host.window.document; }
      catch (error) { done({ reason: 'unreachable', error }); return; }
      if (isReady(host.window, url)) { done(); return; }
      if (Date.now() > deadline) { done({ reason: 'unreachable', error: new Error(`The popout window did not load ${url}`) }); return; }
      setTimeout(check, LOAD_POLL_MS);
    };
    check();
  }

  // The panels' code runs in this page, so their windows cannot outlive it. The layout is left
  // as it is, to be saved and restored with its popouts.
  private onPageHide = (): void => { for (const h of this.handles) h.closeWindow(); };
}
