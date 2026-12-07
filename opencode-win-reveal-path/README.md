# opencode-win-reveal-path

An OpenCode Desktop GUI plugin for Windows that adds **Open file location...** when you right-click a local file or folder path in a message.

## Layout

```text
src/gui.tsx      Plugin.define with main(ctx) and setup(ctx)
src/menu.css     Context-menu styling, built on the app's v2 theme tokens
vite.config.ts   @opencode/plugin/gui/vite gui() preset
dist/            Built gui-experimental.cjs
```

## Build

```powershell
npm install --legacy-peer-deps
npm run build
```

`gui()` writes the single CommonJS bundle to `dist/gui-experimental.cjs`, which `package.json` re-exports as `./gui-experimental`.

## How it works

- `main(ctx)` provides a typed `Ipc` with `pathExists` and `revealPath`. Both normalize the path and check it with `fs.existsSync`; `revealPath` calls Electron's `shell.showItemInFolder`.
- `setup(ctx)` exposes path-at-pointer extraction. It resolves the text under the pointer with `caretRangeFromPoint` (or `caretPositionFromPoint`), scans the surrounding text with the Windows path pattern, and verifies the candidate through IPC.
- `main(ctx)` adds **Open file location...** to OpenCode's native `electron-context-menu`, inserted before **Select All** when present. Local files and folders are revealed in Windows Explorer.
- `src/context-menu-coordinator.ts` uses one shared versioned coordinator per Electron process. The package works standalone or with `opencode-open-link-in-new-tab`; registration order does not remove native items or the other plugin.

## Why not MenuItem or LinkHandler?

In `@opencode/plugin/gui` 2.4.5, the `MenuItem` registry only supports `session.panel`, `server.add`, and `server.row`; it cannot inject a row into an arbitrary text context menu. `LinkHandler` routes link opens, not context menus. The plugin augments OpenCode Desktop's `electron-context-menu` registration while preserving all existing items.

## Register

The plugin is registered globally in `~/.config/opencode/opencode.json` (the existing config file; a `opencode.jsonc` was not present):

```jsonc
{
  "plugins": ["./plugins/opencode-win-reveal-path"]
}
```

Packages under `~/.config/opencode/plugins/` are also auto-discovered; the plugin guards against being installed twice.
