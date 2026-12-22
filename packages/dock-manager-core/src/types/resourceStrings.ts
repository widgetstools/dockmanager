export interface DockResourceStrings {
  close: string;
  closeOthers: string;
  closeAll: string;
  closeToRight: string;
  float: string;
  popout: string;
  pin: string;
  unpin: string;
  maximize: string;
  restore: string;
  dock: string;
  saveLayout: string;
  tabOverflowMenu: string;
  hideHeader: string;
  showHeader: string;
}

export const defaultResourceStrings: DockResourceStrings = {
  close: 'Close',
  closeOthers: 'Close Others',
  closeAll: 'Close All',
  closeToRight: 'Close to the Right',
  float: 'Float',
  popout: 'Open in New Window',
  pin: 'Pin',
  unpin: 'Unpin',
  maximize: 'Maximize',
  restore: 'Restore',
  dock: 'Dock',
  saveLayout: 'Save Layout',
  tabOverflowMenu: 'Show all tabs',
  hideHeader: 'Hide header',
  showHeader: 'Show header',
};

/** A full set of labels: the given ones, and the defaults for the rest. */
export function resolveResourceStrings(strings: Partial<DockResourceStrings> = {}): DockResourceStrings {
  const given = Object.entries(strings).filter(([, v]) => v !== undefined);
  return { ...defaultResourceStrings, ...Object.fromEntries(given) };
}
