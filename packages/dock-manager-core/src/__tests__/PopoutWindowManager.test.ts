// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  PopoutWindowManager, resolvePopoutUrl,
  type PopoutOpenResult, type PopoutWindowAdapter, type PopoutWindowHandle,
} from '../dom/PopoutWindowManager';
import { createOpenFinPopoutAdapter } from '../dom/openFinPopoutAdapter';
import { fakeWindow, flush } from './popoutTestUtils';

const request = { windowName: 'w', title: 'Chart', x: 10, y: 20, width: 400, height: 300 };

describe('PopoutWindowManager', () => {
  let win: ReturnType<typeof fakeWindow>;
  let manager: PopoutWindowManager;
  const open = (callbacks = {}, m = manager): PopoutOpenResult => {
    let result!: PopoutOpenResult;
    m.open(request, callbacks, (r) => { result = r; });
    return result;
  };
  const handleOf = (r: PopoutOpenResult): PopoutWindowHandle => { if ('failure' in r) throw new Error(r.failure.reason); return r.handle; };

  beforeEach(() => {
    vi.useFakeTimers();
    win = fakeWindow();
    vi.stubGlobal('open', vi.fn(() => win));
    manager = new PopoutWindowManager();
  });
  afterEach(() => { manager.dispose(); vi.unstubAllGlobals(); vi.useRealTimers(); document.head.innerHTML = ''; document.documentElement.className = ''; });

  it('opens synchronously, so the click still allows it', () => {
    const handle = handleOf(open());
    expect(window.open).toHaveBeenCalledWith('about:blank', 'w', 'popup=yes,left=10,top=20,width=400,height=300');
    expect(win.document.title).toBe('Chart');
    expect(handle.container.ownerDocument).toBe(win.document);
  });

  it('reports a blocked popup, and an adapter that throws', () => {
    vi.stubGlobal('open', () => null);
    expect(open()).toMatchObject({ failure: { reason: 'blocked' } });
    const throwing = new PopoutWindowManager({ adapter: () => ({ open() { throw new Error('no'); } }) });
    expect(open({}, throwing)).toMatchObject({ failure: { reason: 'blocked' } });
    throwing.dispose();
  });

  it('reports a window whose document cannot be reached, and closes it', () => {
    Object.defineProperty(win, 'document', { get() { throw new Error('cross-origin'); } });
    expect(open()).toMatchObject({ failure: { reason: 'unreachable' } });
    expect(win.close).toHaveBeenCalled();
  });

  it('tells a close by the user from a close by the dock manager', () => {
    const onClosed = vi.fn();
    handleOf(open({ onClosed })).close();
    vi.advanceTimersByTime(1000);
    expect(win.close).toHaveBeenCalled();
    expect(onClosed).not.toHaveBeenCalled();

    win = fakeWindow();
    open({ onClosed });
    win.closed = true;
    vi.advanceTimersByTime(1000);
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('reports bounds only when they change', () => {
    const onBoundsChanged = vi.fn();
    open({ onBoundsChanged });
    vi.advanceTimersByTime(1000);
    expect(onBoundsChanged).toHaveBeenCalledTimes(1);
    win.screenX = 500;
    vi.advanceTimersByTime(1000);
    expect(onBoundsChanged).toHaveBeenLastCalledWith({ x: 500, y: 20, width: 400, height: 300 });
    expect(onBoundsChanged).toHaveBeenCalledTimes(2);
  });

  it('moves the container into the new document when the window is reloaded', () => {
    const onClosed = vi.fn();
    const handle = handleOf(open({ onClosed }));
    win.document = fakeWindow().document;
    vi.advanceTimersByTime(300);
    expect(handle.container.ownerDocument).toBe(win.document);
    expect(win.document.title).toBe('Chart');
    expect(onClosed).not.toHaveBeenCalled();
  });

  it('takes the content out of a window as it unloads, before the browser removes its listeners', () => {
    const handle = handleOf(open());
    win.addEventListener.mock.calls.find(([type]) => type === 'pagehide')![1]();
    expect(handle.container.ownerDocument).toBe(document);
    expect(win.document.body.contains(handle.container)).toBe(false);
  });

  it('closes its windows when the page goes away, without reporting a close', () => {
    const onClosed = vi.fn();
    open({ onClosed });
    window.dispatchEvent(new Event('pagehide'));
    expect(win.close).toHaveBeenCalled();
    expect(onClosed).not.toHaveBeenCalled();
  });

  it('mirrors stylesheets and root classes, then follows changes', async () => {
    vi.useRealTimers();
    document.documentElement.className = 'dark';
    document.head.innerHTML = '<style>.a { color: red; }</style><link rel="stylesheet" href="/x.css">';
    open();
    const css = () => Array.from(win.document.head.querySelectorAll('style'), s => s.textContent);
    expect(css()).toEqual(['.a { color: red; }']);
    expect(win.document.head.querySelector('link')!.href).toMatch(/^http.*\/x\.css$/);
    expect(win.document.documentElement.className).toBe('dark');

    const late = document.createElement('style'); late.textContent = '.b {}';
    document.head.prepend(late);
    document.documentElement.className = 'light';
    await flush();
    expect(css()).toEqual(['.b {}', '.a { color: red; }']);
    expect(win.document.documentElement.className).toBe('light');
    late.remove();
    await flush();
    expect(css()).toEqual(['.a { color: red; }']);
  });

  it('copies rules that CSS-in-JS inserted into an empty <style>', () => {
    const style = document.createElement('style'); document.head.appendChild(style);
    style.sheet!.insertRule('.c { color: blue; }');
    open();
    expect(win.document.head.querySelector('style')!.textContent).toContain('.c');
  });
});

describe('resolvePopoutUrl', () => {
  it('allows same-origin pages only', () => {
    expect(resolvePopoutUrl(undefined)).toEqual({ url: 'about:blank' });
    expect(resolvePopoutUrl('/popout.html')).toEqual({ url: `${location.origin}/popout.html` });
    for (const bad of ['https://example.com/', 'javascript:alert(1)', 'data:text/html,x', 'vbscript:x', `blob:${location.origin}/x`, 'http://'])
      expect(resolvePopoutUrl(bad)).toHaveProperty('error');
  });
});

describe('createOpenFinPopoutAdapter', () => {
  function fakeFin() {
    const win = fakeWindow(), listeners = new Map<string, (e: any) => void>();
    const ofWin = {
      getWebWindow: () => win as unknown as Window, close: vi.fn(async () => {}), setAsForeground: vi.fn(async () => {}),
      on: vi.fn(async (e: string, l: (e: any) => void) => { listeners.set(e, l); }),
      removeListener: vi.fn(async (e: string) => { listeners.delete(e); }),
    };
    return { win, ofWin, listeners, fin: { Window: { create: vi.fn(async (_: Record<string, unknown>) => ofWin) } } };
  }
  const openWith = (adapter: PopoutWindowAdapter, callbacks = {}) => {
    const m = new PopoutWindowManager({ adapter: () => adapter });
    return new Promise<PopoutOpenResult>((resolve) => m.open(request, callbacks, resolve));
  };

  it('creates the window with the bounds and options, and follows its native events', async () => {
    const { fin, ofWin, listeners } = fakeFin();
    const onClosed = vi.fn(), onBoundsChanged = vi.fn();
    const result = await openWith(createOpenFinPopoutAdapter({ fin, windowOptions: { frame: false } }), { onClosed, onBoundsChanged });
    expect(result).toHaveProperty('handle');
    expect(fin.Window.create.mock.calls[0][0]).toMatchObject({
      frame: false, url: 'about:blank', saveWindowState: false, defaultLeft: 10, defaultTop: 20, defaultWidth: 400, defaultHeight: 300,
    });
    listeners.get('bounds-changed')!({ left: 1, top: 2, width: 3, height: 4 });
    expect(onBoundsChanged).toHaveBeenCalledWith({ x: 1, y: 2, width: 3, height: 4 });
    listeners.get('closed')!({});
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
    expect(ofWin.close).not.toHaveBeenCalled();
  });

  it('fails as blocked outside OpenFin', async () => {
    expect(await openWith(createOpenFinPopoutAdapter())).toMatchObject({ failure: { reason: 'blocked' } });
  });
});
