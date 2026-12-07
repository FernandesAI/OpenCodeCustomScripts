import { Plugin } from "@opencode/plugin/gui"
import { Browser } from "@opencode/plugin/gui/browser"
import { registerContextMenuInjector } from "./context-menu-coordinator"
const LABEL = "Open link in a new tab"
const EXTRACT_KEY = "__opencodeOpenLinkInNewTab"
const flags = globalThis as Record<string, unknown>

function webUrl(raw: string | undefined): string | undefined {
  if (!raw) return
  try {
    const url = new URL(raw.trim())
    if (url.protocol !== "http:" && url.protocol !== "https:") return
    if (url.username || url.password) return
    return url.href
  } catch { return }
}

export default Plugin.define({
  os: ["windows"],
  async main(ctx) {
    const electron = (await import("electron")) as unknown as { Menu: any }
    const unregisterContextMenu = registerContextMenuInjector(
      ctx.id,
      (_event, params, webContents) => {
        const url = webUrl(params?.linkURL)
        if (!url) return
        return {
          item: {
            id: `${ctx.id}.open-link-in-new-tab`,
            label: LABEL,
            click: () => {
              void webContents.executeJavaScript(
                `globalThis[${JSON.stringify(EXTRACT_KEY)}]?.(${JSON.stringify(url)})`,
              ).catch(() => {})
            },
          },
          insertBefore: "copyLink",
        }
      },
      ctx.windows,
      electron.Menu,
    )
    ctx.onCleanup(unregisterContextMenu)
  },
  setup(ctx) {
    const browser = ctx.use(Browser)
    flags[EXTRACT_KEY] = async (raw: string) => {
      const url = webUrl(raw)
      const session = ctx.sessions.current()
      if (!url || !session) return
      const live = browser()
      if (live.status !== "active") return
      if (!live.value.canOpen(session, url)) return
      await live.value.experimental.open(session, url)
    }
    return () => { delete flags[EXTRACT_KEY] }
  },
})
