# @widgetstools/dock-manager

Zero-dependency layout manager for React and Angular. Tabbed panels, split panes, floating windows, auto-hide strips, drag-and-drop, theming, undo/redo, and full state serialization -- all in under 30 KB gzipped.

## Upgrading to v0.2 (Breaking Changes)

Version 0.2 is a ground-up rewrite of `dock-manager-core` (12.7K → 5.4K lines). The public API surface is preserved, but the **state shape** has changed. All existing features, look and feel, and behavior are retained.

### What Changed

| Area | Before (v0.1) | After (v0.2) |
|------|---------------|--------------|
| **`state.panels`** | `Record<string, PanelConfig>` | `Map<string, PanelConfig>` |
| **Panel placement** | `state.floatingPanels[]`, `state.unpinnedPanels[]`, `state.popoutPanels[]` | `state.placements: Map<string, Placement>` |
| **Node IDs** | Sequential counters (`tg_1`, `split_2`) | `crypto.randomUUID()` |
| **Serialization** | `serialize()` returned object, `deserialize()` returned state | `serialize()` returns JSON string, `deserialize()` returns `{ state, warnings }` |
| **Serialization format** | v2 | v3 (auto-migrates v1/v2 on deserialize) |
| **Reducer actions** | Wrapped in `{ type, payload }` | Flat: `{ type: 'CLOSE_PANEL', panelId }` |
| **`strictMode` option** | N/A | New — auto-rollback on panel loss or invariant violation |

### Migration Guide

#### 1. Convert `panels` from Record to Map

```ts
// Before
const state: DockManagerState = {
  panels: {
    explorer: { id: 'explorer', title: 'Explorer', closable: true },
    doc1: { id: 'doc1', title: 'Document 1', closable: true },
  },
  // ...
};

// After
const state: DockManagerState = {
  panels: new Map([
    ['explorer', { id: 'explorer', title: 'Explorer', closable: true }],
    ['doc1', { id: 'doc1', title: 'Document 1', closable: true }],
  ]),
  // ...
};
```

#### 2. Replace `floatingPanels` / `unpinnedPanels` / `popoutPanels` with `placements`

```ts
// Before
const state = {
  layout: { type: 'tabgroup', id: 'tg1', panels: ['p1'], activePanel: 'p1' },
  panels: { p1: {...}, p2: {...}, p3: {...} },
  floatingPanels: [{ panelId: 'p2', x: 100, y: 100, width: 300, height: 200, zIndex: 1 }],
  unpinnedPanels: [{ panelId: 'p3', edge: 'left', size: 200 }],
  popoutPanels: [],
  nextZIndex: 2,
  activePaneId: 'p1',
};

// After
const state = {
  layout: { type: 'tabgroup', id: 'tg1', panels: ['p1'], activePanel: 'p1' },
  panels: new Map([['p1', {...}], ['p2', {...}], ['p3', {...}]]),
  placements: new Map([
    ['p1', { type: 'docked', groupId: 'tg1' }],
    ['p2', { type: 'floating', x: 100, y: 100, width: 300, height: 200, zIndex: 1 }],
    ['p3', { type: 'unpinned', edge: 'left', size: 200 }],
  ]),
  nextZIndex: 2,
  activePaneId: 'p1',
};
```

#### 3. Update panel access from bracket notation to `.get()`

```ts
// Before
const panel = state.panels[panelId];

// After
const panel = state.panels.get(panelId);
```

#### 4. Update serialization calls

```ts
// Before
const obj = serialize(state);      // returned object
const state = deserialize(obj);    // returned DockManagerState

// After
const json = serialize(state);                     // returns JSON string
const { state, warnings } = deserialize(json);     // returns { state, warnings }
```

Saved layouts from v1/v2 are automatically migrated when `deserialize()` is called — no manual conversion needed.

#### 5. Enable `strictMode` (recommended)

```tsx
<DockManagerCore
  initialState={state}
  strictMode={true}   // auto-rollback on panel loss or invariant violation
  // ...
/>
```

### What You DON'T Need to Change

- **DockviewApi methods** — all method signatures are identical
- **React/Angular wrapper props** — same component API
- **PanelConfig fields** — same shape
- **Theming** — same CSS custom properties and theme objects
- **Keyboard shortcuts** — same bindings
- **Layout tree structure** — `TabGroupNode` and `SplitNode` are the same
- **Serialized layouts** — old formats auto-migrate on load

---

## Features at a Glance

| Category | Highlights |
|----------|-----------|
| **Layout** | Horizontal/vertical splits, tab groups, floating windows, unpinned auto-hide strips, popout windows, document host areas |
| **Drag & Drop** | Tab reorder, cross-group moves, float-by-drop, edge docking indicators, pane dock indicators, touch support (long-press) |
| **Panel Management** | Close, maximize/restore, pin/unpin, disable, hide, documentOnly restriction, size constraints |
| **Theming** | 14 built-in themes (7 light + 7 dark), scoped CSS custom properties, extend or create custom themes |
| **Keyboard Shortcuts** | Undo, redo, panel finder, close, navigate, maximize, dock-to-edge, pane navigator |
| **Context Menus** | Right-click tab operations (close, float, maximize, pin/unpin) |
| **Undo / Redo** | Full state history with Ctrl+Z / Ctrl+Shift+Z |
| **Serialization** | localStorage, JSON file export/import, clipboard, URL-safe base64 encoding |
| **PanelApi** | Per-panel runtime control: title, icon, badge, attention animation, hidden state, widget props |
| **Accessibility** | ARIA roles on tab groups and panels, keyboard navigation, focus indicators |
| **Developer Tools** | Debug overlay showing group IDs, panel IDs, and split ratios |
| **Mobile/Touch** | Long-press drag (300 ms), touch move/end handling |
| **Locked Groups** | Freeze a tab group — blocks close/float/unpin/maximize and all drag in/out |
| **Watermark** | Host-supplied placeholder rendered in empty tab groups |
| **Tab Overflow Menu** | Dropdown listing tabs that don't fit, theme-aware (light/dark) |
| **Split Constraints** | Per-panel `minimumWidth`/`maximumWidth`/`minimumHeight`/`maximumHeight` honored by the splitter |

---

## Live Demos

| Demo | URL |
|------|-----|
| React Demo | https://widgetstools.github.io/dockmanager/ |
| Angular Demo | https://widgetstools.github.io/dockmanager/angular/ |
| Trading App | https://widgetstools.github.io/dockmanager/trading/ |

---

## Quick Start

### React

```bash
npm install @widgetstools/react-dock-manager @widgetstools/dock-manager-core
```

```tsx
import { useState } from 'react';
import { DockManagerCore } from '@widgetstools/react-dock-manager';
import { themes, createDefaultState } from '@widgetstools/dock-manager-core';
import type { DockviewApi } from '@widgetstools/dock-manager-core';

// Define widget components (receive panelId, panel, api as props)
function MyWidget({ panel }) {
  return <div>{panel.title}</div>;
}

function App() {
  const [api, setApi] = useState<DockviewApi | null>(null);

  return (
    <DockManagerCore
      initialState={createDefaultState()}
      widgets={{ myWidget: MyWidget }}
      onReady={setApi}
      theme={themes.vsCodeLight}
      onStateChange={(state) => console.log('State changed')}
    />
  );
  // Use api?.addPanel(), api?.undo(), etc. for programmatic control
}
```

### Angular

```bash
npm install @widgetstools/angular-dock-manager @widgetstools/dock-manager-core
```

```typescript
import { Component } from '@angular/core';
import { DockManagerCoreComponent } from '@widgetstools/angular-dock-manager';
import type { DockManagerState, DockviewApi } from '@widgetstools/dock-manager-core';
import { themes } from '@widgetstools/dock-manager-core';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [DockManagerCoreComponent],
  template: `
    <div style="width:100vw;height:100vh">
      <dock-manager-core
        [initialState]="state"
        [widgets]="widgets"
        [theme]="selectedTheme"
        (ready)="onReady($event)"
        (stateChange)="onStateChange($event)">
      </dock-manager-core>
    </div>
  `,
})
export class AppComponent {
  state: DockManagerState = { /* your layout state */ };
  selectedTheme = themes.vsCodeLight;
  api: DockviewApi | null = null;

  // Widget registry — maps panel.widgetType to Angular component classes
  widgets = {
    'myWidget': MyWidgetComponent,
  };

  onReady(api: DockviewApi) { this.api = api; }
  onStateChange(state: DockManagerState) { this.state = state; }
  // Use this.api?.addPanel(), this.api?.undo(), etc. for programmatic control
}
```

---

## Features

### Layout System

The layout is a tree of **split nodes** and **tab group nodes**. Split nodes divide space horizontally or vertically among children. Tab group nodes display one or more panels as tabs.

- **Horizontal/vertical splits** with draggable splitters
- **Tab groups** with configurable header position (`top`, `bottom`, `left`, `right`)
- **Floating windows** -- draggable, resizable overlays with z-index stacking
- **Unpinned panels** -- auto-hide strips along the left, right, or bottom edge
- **Popout windows** -- move a panel to its own browser or OpenFin window ([details](#popout-windows))
- **Document host** -- restrict panels to a specific area with `documentOnly: true`
- **Size constraints** -- `minimumWidth`, `maximumWidth`, `minimumHeight`, `maximumHeight` per panel

### Drag & Drop

All drag interactions use **event delegation** -- mark elements with `data-tab-id` and `data-dock-target` attributes. The core handles the full lifecycle:

- **Click** (< 5 px movement) selects the tab
- **Drag** (>= 5 px) activates ghost preview + dock indicators
- **Tab reorder** within a tab strip (detected automatically)
- **Cross-group docking** via pane indicators (center, left, right, top, bottom)
- **Edge docking** via root-level indicators at container edges
- **Float by dropping** outside any dock target
- **Touch support** via long-press (300 ms hold) to initiate drag
- **Preventable drops** via `onWillDrop` event
- **Escape** cancels any in-progress drag

### Panel Management

| PanelConfig Field | Type | Description |
|-------------------|------|-------------|
| `id` | `string` | Unique panel identifier |
| `title` | `string` | Tab header display text |
| `icon` | `string?` | Icon key or URL beside the title |
| `closable` | `boolean` | Whether the user can close this panel (default: `true`) |
| `floatable` | `boolean` | Whether the user can float the panel (default: `true`); `api.floatPanel()` still can |
| `disabled` | `boolean` | Prevents ALL user interactions (drag, close, resize) |
| `hidden` | `boolean` | Invisible but retains position in layout tree |
| `documentOnly` | `boolean` | Restricts panel to document host groups only |
| `allowDocking` | `boolean` | Whether other panels can be docked into or beside this panel's group (default: `true`) |
| `allowMaximize` | `boolean` | Whether maximize button is shown (default: `true`) |
| `allowPinning` | `boolean` | Whether pin/unpin button is shown (default: `true`) |
| `allowPopout` | `boolean` | Whether the panel can move to its own window (default: `true`) |
| `minimumSize` | `number?` | Min size in pixels (both dimensions) |
| `minimumWidth` | `number?` | Min width in pixels |
| `maximumWidth` | `number?` | Max width in pixels |
| `minimumHeight` | `number?` | Min height in pixels |
| `maximumHeight` | `number?` | Max height in pixels |
| `widgetType` | `string?` | Widget registry key for content resolution |
| `widgetProps` | `Record?` | JSON-serializable widget configuration |
| `badge` | `string?` | Badge text shown after the title |
| `tabComponent` | `string?` | Custom tab renderer key |

### Keyboard Shortcuts

All shortcuts are platform-aware (Ctrl on Windows/Linux, Cmd on macOS). Shortcuts are suppressed inside text inputs.

| Shortcut | Action |
|----------|--------|
| `Ctrl+Z` | Undo last state change |
| `Ctrl+Shift+Z` | Redo |
| `Ctrl+P` | Open panel finder |
| `Ctrl+W` | Close active panel |
| `Ctrl+Tab` | Open pane navigator (next); release Ctrl to go to the panel, Escape to cancel |
| `Ctrl+Shift+Tab` | Pane navigator (previous) |
| `Ctrl+F6` | Next tab in current group |
| `Ctrl+Shift+F6` | Previous tab in current group |
| `Alt+F6` | Next pane (across groups) |
| `Alt+Shift+F6` | Previous pane (across groups) |
| `Alt+F7` | Open pane navigator (release Alt to go to the panel, Escape to cancel) |
| `Ctrl+Shift+Arrow` | Dock active panel to edge |
| `F11` | Toggle maximize |
| `Escape` | Restore maximized panel / dock floating panel |

Set `keyboardShortcuts={false}` (Angular: `[keyboardShortcuts]="false"`) to leave all of these to your app, in popout windows too. The left and right arrows along a tab strip still work.

### Context Menus

Right-click on any tab to access operations: close, float, maximize, pin/unpin, and more. The context menu is fully styled using CSS custom properties and automatically tracks the dock's light/dark theme (the `.dark` class is propagated onto the portaled menu so CSS variables resolve correctly).

### Locked Tab Groups

Lock a tab group to freeze its contents. While a group is locked:

- The per-tab close (×) button is hidden (both default renderer and any custom `createTab`)
- Close / Float / Unpin / Maximize context menu items are disabled
- Panels cannot be dragged **out** of the group, or docked to an edge from it
- Panels from other groups cannot be dropped **into** it
- The group root carries a `data-locked-group="true"` attribute for CSS hooks

```ts
// Toggle lock on whichever tab group contains the active panel
api.setTabGroupLocked(groupId, true);   // lock
api.setTabGroupLocked(groupId, false);  // unlock
```

The locked state is serialized as `TabGroupNode.locked?: boolean` and round-trips through `saveToLocalStorage` / `exportToFile`.

### Popout Windows

The button in a panel's header, its tab's context menu, or `api.popoutPanel('chart')` moves the panel to its own window. The panel is moved, not recreated: its React or Angular state, data and subscriptions carry on. Closing the window, or its dock button, puts the panel back where it was.

| Option (React prop / Angular input) | Description |
|---|---|
| `allowPopout` | Offer popouts at all (default `true`). Per panel: `PanelConfig.allowPopout` |
| `popoutUrl` | Same-origin page to open popouts on (default `about:blank`) |
| `popoutAdapter` | Opens the windows (default `window.open`) |
| `onPopoutOpened`, `onPopoutClosed`, `onPopoutFailed` | Angular: `(popoutOpened)`, `(popoutClosed)`, `(popoutFailed)` |

Things to know:

- **Popup blockers.** Browsers only open windows from a click or key press, so call `popoutPanel` directly from one. If a window is blocked, the panel stays where it was and `onPopoutFailed` is called. Popouts in a saved layout open when it loads; if they are blocked, those panels float instead.
- **Your code still runs in the main page**, so closing or leaving it closes its popouts. Use `element.ownerDocument` rather than the global `document` for code that must work in a popout. Menus and dialogs that a library attaches to `document.body` open in the main window unless you give it a container inside the panel.
- **Styles** are copied from the main page and kept up to date, including those added later. CSS variables set on elements between `<html>` and the dock manager are not inherited; set them on `:root`.
- **Iframes reload** when they move between windows. Browsers offer no way around it.
- Each window holds one panel, and panels cannot be dragged between windows.

#### OpenFin

```ts
import { createOpenFinPopoutAdapter } from '@widgetstools/react-dock-manager';

const popoutAdapter = 'fin' in window
  ? createOpenFinPopoutAdapter({ windowOptions: { frame: false } }) // any OpenFin window options
  : undefined; // window.open in a browser

<DockManagerCore popoutAdapter={popoutAdapter} popoutUrl="/popout.html" /* ... */ />
```

Windows are created with `fin.Window.create`, so they need no click and saved popouts reopen by themselves. With `frame: false` the panel's title bar drags the window. `popoutUrl` can be an empty HTML page of your own site; it must be same-origin with the dock manager.

> The OpenFin adapter is written against OpenFin's documented API and tested with a stand-in for `fin`, not yet in an OpenFin runtime.

For another desktop container, implement `PopoutWindowAdapter`: return `{ window, close }` for a same-origin window.

### Watermark (Empty Group Placeholder)

Supply a `createWatermark` callback to render custom content inside an empty tab group (e.g. a branded "Drag a panel here" message). The group remains a valid drop target, so dragging any panel onto the watermark docks it in and disposes the watermark.

```tsx
<DockManagerCore
  initialState={state}
  widgets={widgets}
  createWatermark={(container) => {
    const el = document.createElement('div');
    el.className = 'dock-watermark';
    el.textContent = 'Drag a panel here';
    container.appendChild(el);
    return { dispose: () => el.remove() };
  }}
/>
```

Without a `createWatermark` callback, a minimal built-in placeholder is used.

### Tab Overflow Menu

When the tab strip is narrower than the sum of its tabs, a ▾ chevron appears on the right edge of the header. Clicking it opens a dropdown listing the hidden tabs; selecting one activates the tab and scrolls it into view. The menu is portaled to `document.body` and inherits the dock's theme.

### Header Icons

Pane header icons, including your own `right` header actions, stay out of sight until the header is hovered or has keyboard focus. They then show faintly, and in full under the pointer. Touch screens always show them. To keep them in view, set a CSS variable:

```css
.dock-manager-root { --dock-header-icons-idle-opacity: 1; }
```

### Hidden Headers

Hover a group's header and click the ⌃ button to hide it (and its tab strip). Hover the top edge of the panel and click to bring it back.

When the group has several tabs, a faint ▾ stays in the top-right corner. It shows the current tab's name on hover, and opens a list for switching tabs or showing the header again. The list works from the keyboard with the arrow keys, Enter and Escape.

From code, call `api.setHeaderCollapsed(groupId, true)`. The state is saved with the layout as `TabGroupNode.headerCollapsed`. A panel added to, or docked back into, the group shows the header again. Other panels cannot be dragged into a group while its header is hidden.

### Split Size Constraints

Splitters honor per-child aggregated constraints derived from each panel's `minimumWidth` / `maximumWidth` / `minimumHeight` / `maximumHeight`:

- **Tab group:** the max across the group's panels on the splitter axis
- **Split node:** the sum on the same axis, max on the perpendicular axis

A child with an explicit min size will not collapse to zero during drag.

### Strict Mode

Enable `strictMode` to guarantee zero orphan panels in production. When enabled, the dock manager runs invariant checks after every state mutation and automatically rolls back to the previous state if:

- Any panel disappears (lost from all placements)
- Any layout invariant is violated (empty nested groups, duplicate IDs, orphan panels)

```tsx
<DockManagerCore
  initialState={state}
  strictMode={true}
  widgets={widgets}
/>
```

Rollbacks are logged to the console as `[DockManager] strictMode: rolling back` for debugging.

### Undo / Redo

The `StateHistoryManager` maintains a stack of state snapshots. Use `DockviewApi.undo()` and `DockviewApi.redo()` or the keyboard shortcuts.

### Layout Presets

Save and restore named layout presets programmatically:

```ts
// React: use onReady callback
const [api, setApi] = useState<DockviewApi | null>(null);
<DockManagerCore onReady={setApi} ... />

api?.savePreset('my-workspace');
api?.loadPreset(api.getPresets()[0]);
api?.resetLayout(defaultState);
```

### Serialization

| Function | Description |
|----------|-------------|
| `serialize(state)` | Convert state to a JSON string (v3 format) |
| `serializeToObject(state)` | Convert state to a plain object (for custom serialization) |
| `deserialize(data)` | Parse JSON string or object → `{ state, warnings }`. Auto-migrates v1/v2 formats. |
| `validateIntegrity(state)` | Check state for orphan panels, missing placements. Returns warning strings. |
| `saveToLocalStorage(state, key?)` | Persist state to `localStorage` |
| `loadFromLocalStorage(key?)` | Restore from `localStorage` → `{ state, warnings }` or `null` |
| `clearLocalStorage(key?)` | Remove saved state |
| `exportToFile(state)` | Download state as a `.json` file (triggers browser download) |
| `importFromFile()` | Upload and parse a `.json` file (opens file picker) → `{ state, warnings }` |
| `exportAsUrl(state)` | Encode state as base64 URL-safe string |
| `importFromUrl(encoded)` | Decode base64 string → `{ state, warnings }` |

### Developer Tools

Enable debug mode to show an overlay with group IDs, panel IDs, and split ratios:

```ts
api.setDebugMode(true);
```

---

## API Reference

### DockviewApi

High-level programmatic API. Wraps the reducer with validated, documented methods.

#### State Queries

| Property / Method | Return Type | Description |
|-------------------|-------------|-------------|
| `state` | `DockManagerState` | Current state snapshot (read-only) |
| `activePanelId` | `string` | Currently focused panel ID |
| `maximizedPanelId` | `string?` | Currently maximized panel ID |
| `panelCount` | `number` | Total number of panels |
| `layout` | `LayoutNode` | The layout tree root |
| `getPanel(id)` | `PanelConfig?` | Get panel config by ID |
| `hasPanel(id)` | `boolean` | Check if a panel exists |
| `isPanelPlaced(id)` | `boolean` | Check if a panel is visible in the UI |
| `isFloating(id)` | `boolean` | Check if a panel is floating |
| `isActive(id)` | `boolean` | Check if a panel is the active pane |
| `isMaximized(id)` | `boolean` | Check if a panel is maximized |
| `getAllPanelIds()` | `string[]` | All registered panel IDs |
| `getLayoutPanelIds()` | `string[]` | Panel IDs in the docked layout (depth-first) |
| `getGroupForPanel(id)` | `string?` | Tab group containing the panel |
| `getGroup(id)` | `TabGroupNode?` | Get a tab group by ID |
| `getAllGroups()` | `TabGroupNode[]` | All tab groups |
| `getFloatingPanels()` | `FloatingPanel[]` | All floating panels |

#### Panel Operations

| Method | Description |
|--------|-------------|
| `addPanel(options)` | Add a new panel to the layout |
| `closePanel(panelId)` | Remove a panel entirely |
| `movePanel(options)` | Move a panel to a different group/position |
| `updatePanel(id, updates)` | Merge partial config updates |
| `setActivePanel(groupId, panelId)` | Switch the visible tab in a group |
| `setActivePane(panelId)` | Set the globally focused pane |
| `closeAllPanels()` | Remove all panels |

#### Floating Operations

| Method | Description |
|--------|-------------|
| `floatPanel(options)` | Detach a panel into a floating window |
| `dockFloatingPanel(id, targetGroupId?, position?)` | Dock a floating panel back |
| `updateFloatingPanel(id, updates)` | Update floating position/size |
| `bringToFront(id)` | Assign highest z-index |
| `dockAllFloating()` | Dock all floating panels back |

#### Popout Operations

| Method | Description |
|--------|-------------|
| `popoutPanel(options)` | Move a panel to its own window. Takes a panel id or `{ panelId, x?, y?, width?, height? }`; resolves `false` if no window could be opened |
| `dockPopoutPanel(id, targetGroupId?, position?)` | Dock it again; without a target, where it was before |
| `getPopoutPanels()` | List popped-out panels |
| `getPopoutWindow(id)` | The panel's `Window`, or `null` |

#### Maximize / Restore

| Method | Description |
|--------|-------------|
| `maximizePanel(id)` | Fill container with a panel |
| `restorePanel()` | Restore the maximized panel |
| `toggleMaximize(id)` | Toggle maximize state |

#### Pin / Unpin

| Method | Description |
|--------|-------------|
| `unpinPanel(id)` | Collapse panel to auto-hide strip |
| `pinPanel(id)` | Restore unpinned panel to layout |
| `pinToSide(id, edge, size?)` | Pin a panel to a side of the dock. `size`: width or height in pixels of a side that is new (default 200) |

A **pinned side** stays open at its edge, one tab group a side. `unpinPanel` on any of its panels (or their unpin button) folds the whole side to its strip, and `pinPanel` opens it again at the size it had, with that panel in front. A panel dragged into the side joins it, and one dragged out leaves it. Panels added without a target go beside a pinned side, never into it.

#### Navigation

| Method | Description |
|--------|-------------|
| `navigateNext()` | Move focus to the next panel |
| `navigatePrevious()` | Move focus to the previous panel |

#### Layout

| Method | Description |
|--------|-------------|
| `resizeSplit(splitId, sizes)` | Resize split children (sizes must sum to 100) |
| `setHeaderPosition(groupId, position)` | Set tab bar position (`top`/`bottom`/`left`/`right`) |
| `setTabGroupLocked(groupId, locked)` | Lock/unlock a tab group (see [Locked Tab Groups](#locked-tab-groups)) |

#### State Management

| Method | Description |
|--------|-------------|
| `loadState(state)` | Replace the entire state |
| `resetLayout(defaultState)` | Reset to a default state |
| `savePreset(name)` | Save current state as a named preset |
| `loadPreset(preset)` | Restore a saved preset |
| `getPresets()` | Get all saved presets |
| `undo()` | Undo last state change |
| `redo()` | Redo previously undone change |
| `exportAsUrl()` | Encode state as base64 string |
| `importFromUrl(encoded)` | Decode and load base64 state |

#### Developer Experience

| Method | Description |
|--------|-------------|
| `setDebugMode(enabled)` | Toggle debug overlay |
| `debugMode` | Whether debug mode is on |

### PanelApi

Per-panel API passed to every widget. Allows widgets to control their own tab header at runtime.

| Property / Method | Description |
|-------------------|-------------|
| `panelId` | Panel identity (read-only) |
| `widgetType` | Widget type string |
| `widgetProps` | Widget props object |
| `getTitle()` | Get current title |
| `setTitle(title)` | Update tab header text |
| `setIcon(icon)` | Set tab icon (prefix before title) |
| `setBadge(badge)` | Set badge text (e.g. `"3"`, `"!"`) or `null` to clear |
| `setAttention(attention)` | Trigger/clear CSS pulse animation on tab |
| `setHidden(hidden)` | Hide panel without removing from layout |
| `isHidden` | Whether the panel is hidden |
| `updateProps(props)` | Merge partial widget props into state |
| `isVisible` | Whether panel content is currently visible |
| `onDidDispose(callback)` | Register cleanup callback for panel close |
| `onDidChangeVisibility(callback)` | Listen for visibility changes |
| `isActive` | Whether this panel is the globally focused pane |
| `onDidChangeActive(callback)` | Listen for active-pane transitions (`(active: boolean) => void`) |
| `dimensions` | `{ width, height }` of the panel's content container |
| `onDidChangeDimensions(callback)` | Listen for resize events (ResizeObserver-backed) |

```ts
// Inside a widget
const offActive = api.onDidChangeActive(active => {
  if (active) startPolling();
  else stopPolling();
});
const offResize = api.onDidChangeDimensions(({ width, height }) => {
  chart.resize(width, height);
});
api.onDidDispose(() => { offActive(); offResize(); });
```

---

## Theming

### Built-in Themes

#### Light Themes

| Key | Name | Accent |
|-----|------|--------|
| `vsCodeLight` | VS Code Light | Blue |
| `githubLight` | GitHub Light | Blue |
| `warmLight` | Warm Light | Amber |
| `solarizedLight` | Solarized Light | Teal |
| `sepiaLight` | Sepia | Brown |
| `mintLight` | Mint | Green |
| `lavenderLight` | Lavender | Purple |

#### Dark Themes

| Key | Name | Accent |
|-----|------|--------|
| `vsCodeDark` | VS Code Dark | Blue |
| `draculaDark` | Dracula Dark | Purple |
| `nordDark` | Nord Dark | Cyan |
| `solarizedDark` | Solarized Dark | Teal |
| `midnightDark` | Midnight Blue | Blue |
| `forestDark` | Forest Dark | Emerald |
| `slateDark` | Slate Dark | Steel blue |

### Custom Themes

```ts
import { themes, type DockTheme } from '@widgetstools/dock-manager-core';

// Extend a built-in theme
const myTheme: DockTheme = {
  ...themes.vsCodeDark,
  name: 'My Custom Dark',
  colors: { ...themes.vsCodeDark.colors, primary: '340 80% 55%' },
};

// Or create from scratch
const brandTheme: DockTheme = {
  name: 'Brand',
  mode: 'light',
  colors: {
    bg: '0 0% 98%',
    surface: '0 0% 100%',
    surfaceAlt: '0 0% 96%',
    panelHeader: '0 0% 94%',
    tabBar: '0 0% 95%',
    tabActive: '0 0% 100%',
    tabText: '0 0% 40%',
    tabTextActive: '210 100% 50%',
    text: '0 0% 10%',
    textSecondary: '0 0% 35%',
    textMuted: '0 0% 55%',
    border: '0 0% 85%',
    splitter: '0 0% 88%',
    splitterHover: '210 100% 60%',
    hover: '0 0% 94%',
    primary: '210 100% 50%',
    floatShadow: '0 0% 0%',
  },
};
```

Theme color values use HSL components (`hue saturation% lightness%`) without the `hsl()` wrapper. The CSS applies them as `hsl(var(--dock-primary))`.

### Helper Functions

| Function | Description |
|----------|-------------|
| `applyTheme(container, theme)` | Apply theme as CSS custom properties on an element |
| `getThemeByName(name)` | Look up a built-in theme by display name |
| `getThemesByMode(mode)` | Get all themes for `'light'` or `'dark'` |

---

## CSS

Styles are **automatically injected** into `<head>` when the dock manager component mounts — no CSS import needed. Just use the component and it works.

If you prefer manual control (e.g., for SSR or to avoid FOUC), you can still import the CSS explicitly and the auto-injector will detect it and skip:

```tsx
// Optional — only if you want explicit control
import '@widgetstools/dock-manager-core/styles.css';
```

### Custom Properties

All visual properties are controlled via CSS custom properties scoped to the dock container. Override these for fine-grained control.

| Variable | Description |
|----------|-------------|
| `--dock-bg` | Main background |
| `--dock-surface` | Panel content surface |
| `--dock-surface-alt` | Alternate surface (sidebars) |
| `--dock-panel-header` | Panel header / tab bar background |
| `--dock-tab-bar` | Tab bar background |
| `--dock-tab-active` | Active/selected tab background |
| `--dock-tab-text` | Unselected tab text color |
| `--dock-tab-text-active` | Active tab text color |
| `--dock-text` | Primary content text |
| `--dock-text-secondary` | Secondary text (labels) |
| `--dock-text-muted` | Muted text (placeholders) |
| `--dock-border` | Border color for panels, tabs, splitters |
| `--dock-splitter` | Splitter bar color |
| `--dock-splitter-hover` | Splitter bar hover color |
| `--dock-hover` | Hover state background |
| `--dock-primary` | Primary accent color |
| `--dock-float-shadow` | Floating window shadow color |
| `--dock-unpinned-bg` | Unpinned strip background |
| `--dock-maximize-overlay-bg` | Maximize overlay background |
| `--dock-tab-overflow-bg` | Tab overflow dropdown background |
| `--dock-tab-overflow-hover` | Tab overflow item hover |
| `--dock-scrollbar-thumb` | Scrollbar thumb color |
| `--dock-scrollbar-track` | Scrollbar track color |
| `--dock-scrollbar-width` | Scrollbar width |

---

## Configuration

### DockManagerState

The single source of truth for the entire dock layout. Serializable via `serialize()` / `deserialize()`.

| Field | Type | Description |
|-------|------|-------------|
| `layout` | `LayoutNode` | Root of the layout tree (split or tab group) |
| `panels` | `Map<string, PanelConfig>` | All panel configurations keyed by ID |
| `placements` | `Map<string, Placement>` | Where each panel lives (docked, floating, unpinned, or popout) |
| `nextZIndex` | `number` | Counter for floating panel z-index |
| `activePaneId` | `string` | Currently focused panel ID |
| `maximizedPanelId` | `string?` | Maximized panel ID, if any |

### Placement Types

Every registered panel has exactly one entry in the `placements` map:

| Placement Type | Fields | Description |
|----------------|--------|-------------|
| `docked` | `groupId` | Panel is in a tab group in the layout tree |
| `floating` | `x, y, width, height, zIndex` | Panel is in a draggable floating window |
| `unpinned` | `edge, size, side?` | Panel is collapsed to an auto-hide strip; `side`: as part of a folded pinned side |
| `popout` | `windowName, x, y, width, height, returnTo?` | Panel is in its own window; `returnTo` is where it docks again |

### Layout Tree Nodes

**TabGroupNode** (leaf):
| Field | Type | Description |
|-------|------|-------------|
| `type` | `'tabgroup'` | Node discriminator |
| `id` | `string` | Unique group ID |
| `panels` | `string[]` | Ordered panel IDs |
| `activePanel` | `string` | Currently visible tab |
| `headerPosition` | `HeaderPosition?` | Tab bar position (`top`/`bottom`/`left`/`right`) |
| `side` | `DockEdge?` | The group is pinned to this side — see [Pin / Unpin](#pin--unpin) |
| `locked` | `boolean?` | When `true`, the group is frozen — see [Locked Tab Groups](#locked-tab-groups) |

**SplitNode** (branch):
| Field | Type | Description |
|-------|------|-------------|
| `type` | `'split'` | Node discriminator |
| `id` | `string` | Unique split ID |
| `direction` | `SplitDirection` | `'horizontal'` or `'vertical'` |
| `children` | `LayoutNode[]` | Child nodes (min 2) |
| `sizes` | `number[]` | Percentage sizes (must sum to 100) |

---

## Reducer Actions

All state mutations go through the reducer. Use `DockviewApi` for a typed wrapper, or dispatch raw actions.

| Action Type | Description |
|-------------|-------------|
| `ADD_PANEL` | Register a new panel and add to first tab group |
| `CLOSE_PANEL` | Remove a panel from layout and registry |
| `MOVE_PANEL` | Move a panel to a target group/position |
| `UPDATE_PANEL_CONFIG` | Merge partial updates into panel config |
| `FLOAT_PANEL` | Detach a panel into a floating window |
| `DOCK_FLOATING` | Dock a floating panel back into layout |
| `UPDATE_FLOATING` | Update floating panel position/size |
| `BRING_TO_FRONT` | Assign highest z-index to a floating panel |
| `UNPIN_PANEL` | Collapse a panel to an auto-hide strip |
| `PIN_PANEL` | Restore an unpinned panel to the layout, or open its folded pinned side |
| `PIN_TO_SIDE` | Pin a panel to a side that stays open |
| `POPOUT_PANEL` | Move a panel to a separate browser window |
| `DOCK_POPOUT` | Return a popout panel to the layout |
| `UPDATE_POPOUT` | Update popout window position/size |
| `SET_ACTIVE_PANEL` | Switch the visible tab in a group |
| `SET_ACTIVE_PANE` | Set the globally focused pane |
| `MAXIMIZE_PANEL` | Expand a panel to fill the container |
| `RESTORE_PANEL` | Restore the maximized panel |
| `RESIZE_SPLIT` | Resize split node children |
| `SET_HEADER_POSITION` | Change tab bar position for a group |
| `NAVIGATE` | Move focus to next/previous panel |
| `DOCK_TO_EDGE` | Dock a panel to a root-level edge |
| `REORDER_TABS` | Reorder tabs within a group |
| `ACTIVATE_OVERFLOW_TAB` | Activate a tab from the overflow menu |
| `LOAD_STATE` | Replace the entire state |
| `SET_TAB_GROUP_LOCKED` | Toggle the `locked` flag on a tab group |

---

## Architecture

```
@widgetstools/dock-manager-core    (zero dependencies, owns the DOM)
    |
    +-- @widgetstools/react-dock-manager      (thin React wrapper)
    +-- @widgetstools/angular-dock-manager    (thin Angular wrapper)
```

The **core package** contains:
- Pure reducer for immutable state management
- Layout tree operations (insert, remove, move, split)
- DOM renderer (`DockviewComponent`) that owns the entire DOM tree
- Drag manager with event delegation and dock indicators
- Keyboard manager with comprehensive shortcut handling
- Theme system with scoped CSS custom properties
- Context menu, pane navigator, panel finder, and debug overlay
- Serialization utilities for persistence

**Framework packages** are thin wrappers that:
- Mount the core `DockviewComponent` in a framework-managed element
- Bridge framework lifecycle to core lifecycle (mount, update, dispose)
- Provide framework-idiomatic APIs (React hooks, Angular inputs/outputs)
- Delegate all rendering to the core via callbacks (`renderPanel` / `createContent`)

---

## Browser Support

- Chrome / Edge 90+
- Firefox 90+
- Safari 15+
- Touch devices (iOS Safari, Android Chrome)

---

## Development Setup

```bash
# Clone and set up everything (install + build all packages and demo apps)
git clone https://github.com/widgetstools/dockmanager.git
cd dockmanager
npm run setup

# Start the React demo
npm run dev

# Start the Angular demo
npm run dev:angular
```

### Available Scripts

| Script | Description |
|--------|-------------|
| `npm run setup` | Install dependencies and build all packages + demo apps |
| `npm run build:all` | Build everything (core → react → angular → demo → angular-demo → trading-app) |
| `npm run build:core` | Build the core package only |
| `npm run build` | Build the React wrapper only |
| `npm run build:angular` | Build the Angular wrapper only |
| `npm run dev` | Start the React demo dev server |
| `npm run dev:angular` | Start the Angular demo dev server |
| `npm run test` | Run unit tests (Vitest) |
| `npm run clean` | Clean all build outputs |

### Running E2E Tests

```bash
npx playwright install chromium   # first time only
npx playwright test
```

Build scripts are cross-platform (Windows, macOS, Linux).

---

## Contributing

1. Clone the repository
2. `npm run setup` to install and build everything
3. `npm run dev` to start the React demo
4. `npm run test` to run unit tests
5. `npx playwright test` to run e2e tests

---

## License

MIT
