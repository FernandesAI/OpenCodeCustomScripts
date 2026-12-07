# OpenCode Open Link in a New Tab

Standalone **OpenCode Desktop GUI** plugin for Windows. On a rendered web link, its native context menu gains **Open link in a new tab**. The link opens in a new in-app browser tab for the current session using OpenCode's built-in `Browser` contract (`experimental.open`).

Only absolute `http:` / `https:` links are accepted; links containing embedded credentials are ignored.

## Build

```powershell
npm install --legacy-peer-deps
npm run build
```

This uses `@opencode/plugin`, `@opencode/plugin/gui`, `@opencode/plugin/gui/browser`, and `@opencode/plugin/gui/vite`. The `gui()` preset builds one CommonJS bundle at `dist/gui-experimental.cjs`, re-exported as `./gui-experimental`. The package targets `os: ["windows"]`.

## Register

Add the absolute directory to `plugins` in `~/.config/opencode/opencode.json` or `opencode.jsonc`:

```jsonc
{
  "plugins": ["C:\\Users\\<user>\\.config\\opencode\\plugins\\opencode-open-link-in-new-tab"]
}
```

A package directory under `~/.config/opencode/plugins/` is auto-discovered. Reload or restart OpenCode Desktop. Browser availability and `canOpen` are checked before opening; no menu action is attempted when no current session or browser pane can accept the URL.


## Shared coordinator

Works standalone or with opencode-win-reveal-path. Both packages ship identical src/context-menu-coordinator.ts; at runtime the first loaded copy shares one versioned coordinator. Original and third-party listeners and menu items are preserved, injected items are ordered before copyLink when present, injection errors leave the ordinary menu intact, and originals are restored after the last registration unloads. Public plugin APIs are unchanged.

