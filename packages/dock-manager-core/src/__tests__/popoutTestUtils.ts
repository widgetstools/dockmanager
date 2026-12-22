import { vi } from 'vitest';

export function fakeWindow() {
  const win = {
    document: document.implementation.createHTMLDocument(''),
    closed: false,
    close: vi.fn(() => { win.closed = true; }),
    focus: vi.fn(), addEventListener: vi.fn(),
    screenX: 10, screenY: 20, innerWidth: 400, innerHeight: 300,
  };
  // Detached documents have no window; the style sync takes that for a closed one.
  const withView = (doc: Document) => { Object.defineProperty(doc, 'defaultView', { value: win }); Object.defineProperty(doc, 'readyState', { value: 'complete' }); return doc; };
  withView(win.document);
  return win;
}

export const flush = (ms = 0) => new Promise((r) => setTimeout(r, ms));
