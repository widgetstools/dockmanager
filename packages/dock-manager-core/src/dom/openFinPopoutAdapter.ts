import type { PopoutBounds, PopoutWindowAdapter } from './PopoutWindowManager';

/** The part of an OpenFin window this adapter uses, so the package needs no OpenFin dependency. */
export interface OpenFinWindowLike {
  getWebWindow(): Window;
  close(force?: boolean): Promise<unknown>;
  setAsForeground(): Promise<unknown>;
  on(event: string, listener: (event: any) => void): Promise<unknown> | unknown;
  removeListener(event: string, listener: (event: any) => void): Promise<unknown> | unknown;
}

export interface OpenFinLike {
  Window: { create(options: Record<string, unknown>): Promise<OpenFinWindowLike> };
}

export interface OpenFinPopoutAdapterOptions {
  /** Defaults to the global `fin`. */
  fin?: OpenFinLike;
  /** OpenFin window options for every popout, such as `frame`, `icon` or `alwaysOnTop`. */
  windowOptions?: Record<string, unknown>;
}

const swallow = (p: unknown) => { if (p && typeof (p as Promise<unknown>).catch === 'function') (p as Promise<unknown>).catch(() => {}); };

/**
 * Opens popouts with `fin.Window.create`, which needs no click, so saved popouts reopen by
 * themselves. The windows belong to the current application, as `getWebWindow` requires.
 */
export function createOpenFinPopoutAdapter(options: OpenFinPopoutAdapterOptions = {}): PopoutWindowAdapter {
  return {
    async open({ windowName, url, x, y, width, height }) {
      const fin = options.fin ?? (globalThis as { fin?: OpenFinLike }).fin;
      if (!fin?.Window) throw new Error('OpenFin is not available: `fin.Window` was not found');
      const win = await fin.Window.create({
        autoShow: true,
        // The layout holds the bounds; OpenFin's own copy would override them.
        saveWindowState: false,
        ...options.windowOptions,
        // Window names are unique in an application, and one just closed may still be held.
        name: `${windowName}-${Math.random().toString(36).slice(2, 8)}`,
        url,
        defaultLeft: Math.round(x), defaultTop: Math.round(y),
        defaultWidth: Math.round(width), defaultHeight: Math.round(height),
      });
      const listen = (event: string, listener: (e: any) => void) => {
        swallow(win.on(event, listener));
        return () => swallow(win.removeListener(event, listener));
      };
      return {
        window: win.getWebWindow(),
        close: () => swallow(win.close(true)),
        focus: () => swallow(win.setAsForeground()),
        onClosed: (listener) => listen('closed', () => listener()),
        onBoundsChanged: (listener: (bounds: PopoutBounds) => void) =>
          listen('bounds-changed', (e) => listener({ x: e.left, y: e.top, width: e.width, height: e.height })),
      };
    },
  };
}
