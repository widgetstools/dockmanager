type StyleSource = HTMLStyleElement | HTMLLinkElement | CSSStyleSheet;

function rulesOf(sheet: CSSStyleSheet | null | undefined): string {
  try { return sheet ? Array.from(sheet.cssRules, r => r.cssText).join('\n') : ''; }
  catch { return ''; } // a stylesheet of another origin
}

/**
 * Keeps a popout document styled like the page: its stylesheets, including ones added or changed
 * later, and the classes and attributes on <html> and <body> that themes hang off.
 *
 * Rules inserted into an existing sheet with `insertRule` raise no event: they are copied when
 * the window opens and whenever something else changes.
 */
export class PopoutStyleSync {
  private readonly clones = new Map<StyleSource, HTMLElement>();
  private readonly observer: MutationObserver | null = null;
  private readonly roots: Array<Document | ShadowRoot> = [document];

  constructor(private readonly target: Document, styleRoot?: Node) {
    // Out through every shadow host: each root the dock manager sits in may style it.
    for (let r = styleRoot?.getRootNode(); r && 'host' in r; r = (r as ShadowRoot).host.getRootNode()) this.roots.push(r as ShadowRoot);
    this.sync();
    if (typeof MutationObserver === 'undefined') return;
    this.observer = new MutationObserver(() => this.sync());
    const content = { childList: true, characterData: true, subtree: true };
    this.observer.observe(document.head, { ...content, attributes: true, attributeFilter: ['href', 'media', 'disabled', 'rel'] });
    for (const r of this.roots.slice(1)) this.observer.observe(r, { childList: true });
    this.observer.observe(document.documentElement, { attributes: true });
    this.observer.observe(document.body, { attributes: true });
  }

  dispose(): void { this.observer?.disconnect(); }

  private sync(): void {
    const { target } = this;
    if (!target.defaultView) return; // its window is closing
    const sources: StyleSource[] = this.roots.flatMap(r => [
      ...r.querySelectorAll<HTMLStyleElement | HTMLLinkElement>('style, link[rel~="stylesheet"]'),
      ...(r.adoptedStyleSheets ?? []),
    ]);
    const live = new Set(sources);
    for (const [source, clone] of this.clones) if (!live.has(source)) { clone.remove(); this.clones.delete(source); }
    let previous: Element | null = null;
    for (const source of sources) {
      let clone = this.clones.get(source);
      if (!clone) { clone = target.createElement('href' in source && 'rel' in source ? 'link' : 'style'); this.clones.set(source, clone); }
      this.copy(source, clone);
      // Placed only when out of order: moving a stylesheet reloads it.
      const next: ChildNode | null = previous ? previous.nextSibling : target.head.firstChild;
      if (next !== clone) target.head.insertBefore(clone, next);
      previous = clone;
    }
    this.copyAttributes(document.documentElement, target.documentElement);
    this.copyAttributes(document.body, target.body);
  }

  private copy(source: StyleSource, clone: HTMLElement): void {
    const set = (name: string, value: string | null | undefined) => {
      if (value) { if (clone.getAttribute(name) !== value) clone.setAttribute(name, value); }
      else clone.removeAttribute(name);
    };
    if ('rel' in source) {
      set('rel', 'stylesheet');
      set('href', source.href);
      set('media', source.media);
      set('crossorigin', source.crossOrigin);
      set('integrity', source.integrity);
      (clone as HTMLLinkElement).disabled = source.disabled;
      return;
    }
    const isElement = 'textContent' in source;
    // CSS-in-JS libraries fill an empty <style> through its sheet.
    const css = isElement && source.textContent?.trim() ? source.textContent : rulesOf(isElement ? source.sheet : source);
    if (isElement) { set('media', source.media); if (source.nonce) clone.nonce = source.nonce; }
    if (clone.textContent !== css) clone.textContent = css;
  }

  private copyAttributes(from: HTMLElement, to: HTMLElement): void {
    const copied = (name: string) => name === 'class' || name === 'lang' || name === 'dir' || name.startsWith('data-');
    for (const { name } of Array.from(to.attributes)) if (copied(name) && !from.hasAttribute(name)) to.removeAttribute(name);
    for (const { name, value } of Array.from(from.attributes)) if (copied(name) && to.getAttribute(name) !== value) to.setAttribute(name, value);
    if (from === document.documentElement) {
      // Custom properties set inline on :root.
      if (to.style.cssText !== from.style.cssText) to.style.cssText = from.style.cssText;
    }
  }
}
