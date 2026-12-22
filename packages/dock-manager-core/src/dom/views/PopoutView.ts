import type { PanelConfig } from '../../types/dock';
import { type DockResourceStrings, defaultResourceStrings } from '../../types/resourceStrings';
import type { IDisposable } from '../../utils/lifecycle';
import { iconDockBack } from '../icons';

export interface PopoutViewCallbacks {
  onDockBack: () => void;
  onActivate: () => void;
  onResize: (width: number, height: number) => void;
  createContent: (container: HTMLElement) => IDisposable;
}

/** What a popout window shows: a slim title bar and one panel. */
export class PopoutView {
  readonly element: HTMLDivElement;
  private readonly titleEl: HTMLSpanElement;
  private readonly contentEl: HTMLDivElement;
  private readonly content: IDisposable;
  private observer: ResizeObserver | null = null;
  private observedWindow: Window | null = null;

  constructor(
    private readonly root: HTMLElement, panel: PanelConfig,
    private readonly callbacks: PopoutViewCallbacks, strings?: Partial<DockResourceStrings>,
  ) {
    const rs = { ...defaultResourceStrings, ...strings };
    const doc = root.ownerDocument;
    this.element = doc.createElement('div');
    this.element.className = 'dock-manager-root dock-popout-window dock-pane-active';
    this.element.setAttribute('data-panel-id', panel.id);
    this.element.tabIndex = -1;

    const bar = doc.createElement('div');
    bar.className = 'dock-floating-titlebar dock-popout-titlebar';
    this.titleEl = doc.createElement('span');
    this.titleEl.className = 'dock-floating-title';
    bar.appendChild(this.titleEl);
    if (panel.dockable !== false) {
      const btn = doc.createElement('button');
      btn.className = 'dock-floating-titlebar-btn';
      btn.title = rs.dock;
      btn.setAttribute('aria-label', rs.dock);
      btn.setAttribute('data-action', 'dock-popout');
      btn.innerHTML = iconDockBack();
      btn.addEventListener('click', () => callbacks.onDockBack());
      bar.appendChild(btn);
    }
    this.contentEl = doc.createElement('div');
    this.contentEl.className = 'dock-popout-content';
    this.element.append(bar, this.contentEl);
    this.element.addEventListener('mousedown', () => callbacks.onActivate());
    this.element.addEventListener('focusin', () => callbacks.onActivate());
    // In the document before the content is: content bound to a detached element waits for it.
    root.appendChild(this.element);
    this.content = callbacks.createContent(this.contentEl);
    this.update(panel);
  }

  update(panel: PanelConfig): void {
    this.titleEl.textContent = panel.title;
    this.observeSize();
  }

  /** A ResizeObserver of the main window stalls while that window is covered or minimized. */
  private observeSize(): void {
    const win = this.root.ownerDocument.defaultView as (Window & typeof globalThis) | null;
    if (!win || win === this.observedWindow || !win.ResizeObserver) return;
    this.observer?.disconnect();
    this.observedWindow = win;
    this.observer = new win.ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) this.callbacks.onResize(rect.width, rect.height);
    });
    this.observer.observe(this.contentEl);
  }

  dispose(): void {
    this.observer?.disconnect();
    this.content.dispose();
    this.element.remove();
  }
}
