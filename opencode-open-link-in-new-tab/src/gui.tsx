import { Plugin } from "@opencode/plugin/gui"
import { Browser } from "@opencode/plugin/gui/browser"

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
  } catch {
    return
  }
}

export default Plugin.define({
  os: ["windows"],
  async main(ctx) {
    const { Menu } = (await import("electron")) as unknown as { Menu: any }
    const originalBuildFromTemplate = Menu.buildFromTemplate
    type Params = { readonly linkURL?: string; readonly x: number; readonly y: number }
    type Listener = (event: unknown, params: Params) => unknown
    type DesktopWindow = ReturnType<typeof ctx.windows.list>[number]
    type WebContents = DesktopWindow["webContents"]
    const restorations: (() => void)[] = []

    const attach = (window: DesktopWindow) => {
      const webContents: WebContents = window.webContents
      const originals = webContents.listeners("context-menu") as Listener[]

      for (const original of originals) {
        webContents.removeListener("context-menu", original as never)
        const wrapped = async (event: unknown, params: Params) => {
          const url = webUrl(params.linkURL)
          if (!url) return original(event, params)

          Menu.buildFromTemplate = (template: { id?: string; type?: string; label?: string; click?: () => void }[]) => {
            const item = {
              id: `${ctx.id}.open-link-in-new-tab`,
              label: LABEL,
              click: () => {
                void webContents.executeJavaScript(
                  `globalThis[${JSON.stringify(EXTRACT_KEY)}]?.(${JSON.stringify(url)})`,
                ).catch(() => {})
              },
            }
            const copyLink = template.findIndex((entry) => entry.id === "copyLink")
            if (copyLink >= 0) template.splice(copyLink, 0, item)
            else template.unshift(item)
            return originalBuildFromTemplate.call(Menu, template)
          }

          try {
            return original(event, params)
          } finally {
            Menu.buildFromTemplate = originalBuildFromTemplate
          }
        }

        webContents.on("context-menu", wrapped as never)
        restorations.push(() => {
          webContents.removeListener("context-menu", wrapped as never)
          webContents.on("context-menu", original as never)
        })
      }
    }

    for (const window of ctx.windows.list()) attach(window)
    const stopOpen = ctx.windows.on("open", attach)
    ctx.onCleanup(() => {
      stopOpen()
      while (restorations.length > 0) restorations.pop()?.()
      Menu.buildFromTemplate = originalBuildFromTemplate
    })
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

    return () => {
      delete flags[EXTRACT_KEY]
    }
  },
})
