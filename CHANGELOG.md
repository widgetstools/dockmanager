# Changelog

All notable changes to the `@widgetstools/dock-manager` packages will be documented in this file.

This project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- **Pinned sides** — `api.pinToSide(id, 'left', 320)` pins a panel to a side of the dock, where it stays open with the others pinned there. The side folds to its strip and opens again as a whole, at the size it had, from the usual pin buttons, `unpinPanel()` and `pinPanel()`. New action `PIN_TO_SIDE`, and `TabGroupNode.side` in saved layouts
- **`keyboardShortcuts` option** (React prop, Angular input) — `false` leaves the dock's shortcuts to the app, in popout windows too. It can be changed at any time

### Changed
- **The drop markers, the drop preview and the drag ghost use the colours of the theme**; before, they were a fixed blue and grey

### Fixed
- A panel stopped answering clicks and keys after its popout window was closed with the window's own close button, or reloaded
- The left and right arrow keys along a tab strip moved the focus but did not show the tab
- The arrows in the outer drop markers were off-centre once a dragged tab had left its strip
- `fix-dts-default-cjs-exports`, a build tool, was installed with the React package, and Rollup with it

## [1.3.0] - 2026-12-22

### Changed
- **Quieter pane headers** — the header icons, and an app's own `right` header actions, show only while the header is hovered or has keyboard focus: faint, and in full under the pointer. Touch screens always show them. Set the CSS variable `--dock-header-icons-idle-opacity: 1` to keep them in view

## [1.2.0] - 2026-12-22

### Added
- **Popout windows** — a panel can move to its own browser window from its header, its tab's context menu or `api.popoutPanel()`, keeping its state, and returns to its exact place when the window closes. Popouts are saved with the layout. New options `allowPopout`, `popoutUrl`, `popoutAdapter`, `onPopoutOpened`, `onPopoutClosed`, `onPopoutFailed`, and `PanelConfig.allowPopout`
- `createOpenFinPopoutAdapter()` — opens popouts as OpenFin windows (not yet tested in an OpenFin runtime)
- **Hide the header of a group with several tabs** — before, only a group with one tab could. A small dropdown in the corner switches tabs while the header is hidden. `api.setHeaderCollapsed()` does it from code. The tab lists also work from the keyboard and mark the current tab

### Changed
- `TabGroupNode.headerCollapsed` is no longer ignored in groups with several tabs
- The popout button is shown by default; set `allowPopout: false` to hide it
- Ctrl+Tab (and Ctrl+Shift+Tab) opens the pane navigator, as documented, instead of switching panel at once. It opens on the next panel, and goes there when Ctrl is released

### Fixed
- `POPOUT_PANEL` hid the panel without opening a window
- **`resourceStrings` had no effect**: custom labels now reach every button and menu, including popout windows, and changing or clearing them applies at once. "Close to the Right" and the hide/show header labels can be translated too (`closeToRight`, `hideHeader`, `showHeader`), and the Angular component has a `resourceStrings` input
- **Ctrl+W closed two panels** when a tab or panel header had the focus, and closed them without calling `onWillClose`. It now closes one, and asks first
- Ctrl+Shift+Arrow docked the panel next to the active one instead of the active one
- **Docking rules that had no effect**: `allowRootDock: false` now removes the edge drop targets, `PanelConfig.allowDocking: false` keeps other panels out of the panel's group, and `disabled` and `floatable: false` panels can no longer be dragged out to float
- A locked group could be left by docking to an edge or splitting, and entered by dropping a floating panel. Groups that take no panels no longer show drop targets
- A floating panel could not be docked back if its group's header was hidden meanwhile
- Tab menus ignored the colours of a custom theme
- The pane navigator (Ctrl+Tab, Alt+F7) never opened
- Dropping a floating panel on an edge took two undo steps

## [1.1.0] - 2026-10-04

### Added
- **Panel content keeps its state across layout changes** — floating, docking back, maximizing, restoring and splitting no longer reload an iframe (or reset media, focus or scroll) in a panel. Content is moved with `Element.moveBefore()` where the browser has it (Chrome/Edge 133+, Firefox 144+, OpenFin), and is never left inside an element that is being removed: a panel whose new placeholder is not yet in the document waits in the render root, new split views are built in the document, and a replaced split is removed only after its children have moved out. Safari (no `moveBefore`) still reloads an iframe on a move.
- **Auto-inject CSS** — dock manager styles are automatically injected into `<head>` on first mount; no manual CSS import required for React or Angular consumers
- Unit tests for StateHistoryManager (undo/redo) — 15 test cases
- Unit tests for serialization round-trips — 28 test cases
- Regression test for maximize/restore content preservation

### Fixed
- **`invalidateContentSlot` leaked its content binding** and removed the slot with the panel's content still in it; the binding is now released first
- **Maximize/restore content loss** — panel content was lost after maximize then restore due to stale content slot not being reparented back
- **E2e test suite** — fixed port conflict causing all 38 Playwright tests to fail
- Increased icon opacity on panel headers, tab headers, and floating pane headers for better visibility

### Changed
- Default theme changed to Slate Dark in both React and Angular demo apps

## [0.1.4] - 2025-05-20

### Fixed
- Remove `@layer utilities` and inline core CSS for consumer compatibility
- Fix dependency and CSS packaging for React and Angular wrappers
- Fix Angular demo CSS import to use package name instead of relative path

## [0.1.3] - 2025-05-18

### Fixed
- Fix dependency and CSS packaging for wrapper packages

## [0.1.2] - 2025-05-16

### Fixed
- Fix pinned panel remaining in unpinned strip after re-pinning (core bug)
- Fix truncated tab headers for dynamically added panels in Angular demo
- Fix truncated custom tab renderer for dynamically added panels

### Added
- E2e tests for pin/unpin and add-panel scenarios

### Changed
- Replace `lucide-angular` with `@fortawesome/angular-fontawesome` in Angular demo
- Pin Tailwind CSS to 3.4.12 and Vite to 6.0.7 across monorepo

## [0.1.1] - 2025-05-14

### Changed
- Simplify API surface and unify icon system
- Pin Angular packages to published 21.0.0
- Make build scripts cross-platform (Windows compatible)
- Add `npm run setup` script to install dependencies and build all packages

### Fixed
- Fix build warnings in angular-demo and trading-app

## [0.1.0] - 2025-05-12

### Added
- Initial release of `@widgetstools/dock-manager-core`
- Initial release of `@widgetstools/react-dock-manager`
- Initial release of `@widgetstools/angular-dock-manager`
- Tabbed panel layout with drag-and-drop reordering
- Split panes (horizontal and vertical) with resizable splitters
- Floating windows with drag, resize, and dock-back
- Maximize/restore panels
- Pin/unpin (auto-hide) panels with edge strips and flyouts
- 14 built-in themes (7 light, 7 dark)
- Keyboard shortcuts (F11 maximize, Escape restore, arrow navigation)
- Undo/redo state history
- State serialization (JSON, localStorage, URL, file export/import)
- Context menu on tabs (Close, Close Others, Float, Auto Hide, Maximize)
- Custom tab renderers and header action slots
- Panel API (setTitle, setIcon, setBadge, setAttention, setHidden, updateProps)
- ARIA accessibility attributes (roles, labels, keyboard navigation)
- CI pipeline with unit tests (Vitest) and e2e tests (Playwright)
- React demo app and Angular demo app
- Trading app demo with real-world layout
