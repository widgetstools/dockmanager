import type { DockResourceStrings } from '../types/resourceStrings';

const KEY = 'data-dock-label';

/** Labels a button for sight and screen readers, and marks it so a later `relabel` finds it. */
export function setLabel(el: HTMLElement, key: keyof DockResourceStrings, strings: DockResourceStrings): void {
  el.setAttribute(KEY, key);
  el.title = strings[key];
  el.setAttribute('aria-label', strings[key]);
}

/** Updates labels in place, so focus and panel content are not disturbed. */
export function relabel(root: HTMLElement, strings: DockResourceStrings): void {
  for (const el of root.querySelectorAll<HTMLElement>(`[${KEY}]`))
    // A panel can hold a dock manager of its own, with its own labels.
    if (el.closest('.dock-manager-root') === root) setLabel(el, el.getAttribute(KEY) as keyof DockResourceStrings, strings);
}
