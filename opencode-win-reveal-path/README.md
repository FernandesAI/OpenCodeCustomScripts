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

## Why not MenuItem or LinkHandler?

In `@opencode/plugin/gui` 2.4.5, the `MenuItem` registry only supports `session.panel`, `server.add`, and `server.row`; it cannot inject a row into an arbitrary text context menu. `LinkHandler` routes link opens, not context menus. The plugin augments OpenCode Desktop's `electron-context-menu` registration while preserving all existing items.

## Register

Add the absolute plugin directory to `plugins` in `~/.config/opencode/opencode.json` (or `opencode.jsonc`):

```jsonc
{
  "plugins": ["C:\\Users\\<user>\\.config\\opencode\\plugins\\opencode-win-reveal-path"]
}
```

A package directory under `~/.config/opencode/plugins/` is also auto-discovered; the plugin guards against being installed twice.

## Use on a new computer

Clone `https://github.com/FernandesAI/OpenCodeCustomScripts.git`, then:

```powershell
cd OpenCodeCustomScripts\opencode-win-reveal-path
npm install --legacy-peer-deps
npm run build
```

Register that directory in the global OpenCode config on Windows. Reload/restart OpenCode Desktop.
