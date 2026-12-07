import { Ipc, Plugin, Style } from "@opencode/plugin/gui"
import { Schema } from "effect"
import { Show, createSignal, onCleanup } from "solid-js"
import { render } from "solid-js/web"
import menuCss from "./menu.css?inline"

/**
 * A Windows absolute path. Text under the pointer is scanned with it; the
 * final segment may contain spaces, so callers trim sentence punctuation and
 * trailing words until a candidate exists on disk.
 */
const WINDOWS_PATH = String.raw`[A-Za-z]:\\(?:[^\\/:*?"<>|\r\n]+\\)*[^\\/:*?"<>|\r\n]*`
const WINDOWS_PATH_GLOBAL = new RegExp(WINDOWS_PATH, "g")
const WINDOWS_PATH_TEST = new RegExp(WINDOWS_PATH)

const MESSAGE = {
  "menu.aria": "File path actions",
  "menu.reveal": "Open file location...",
  "menu.copy": "Copy path",
  "menu.selectAll": "Select all",
  "error.reveal": "Could not open file location",
  "error.missing": "That path no longer exists",
} as const

/**
 * The IPC between the window entry and the main entry. Its id is derived from
 * `ctx.id`, because a GUI bundle does not declare an id of its own: the host
 * assigns the server plugin's id.
 */
const revealIpc = (pluginId: string) =>
  Ipc.define({
    id: `${pluginId}.reveal`,
    methods: {
      pathExists: { input: Schema.String, output: Schema.Boolean },
      revealPath: { input: Schema.String, output: Schema.Boolean },
    },
  })

const ipcTokens = new Map<string, ReturnType<typeof revealIpc>>()
const reveal = (pluginId: string) => {
  const cached = ipcTokens.get(pluginId)
  if (cached) return cached
  const token = revealIpc(pluginId)
  ipcTokens.set(pluginId, token)
  return token
}

type Point = { readonly node: Text; readonly offset: number }
type PathHit = { readonly path: string; readonly element: Element }
type MenuState =
  | { readonly open: false }
  | {
      readonly open: true
      readonly x: number
      readonly y: number
      readonly path: string
      readonly target: Element | null
    }

/** Candidate paths from a regex match, longest first: the match, then its trailing words and punctuation removed. */
function candidates(raw: string): readonly string[] {
  const found: string[] = []
  const push = (value: string) => {
    const path = value.trim()
    if (path.length > 3 && !found.includes(path)) found.push(path)
  }
  let value = raw.trim().replace(/^[`'"([{<]+/, "")
  push(value)
  value = value.replace(/[`'")\]}>]+$/, "")
  push(value)
  value = value.replace(/[.,;:!?]+$/, "")
  push(value)
  for (let i = 0; i < 12 && value.length > 4; i++) {
    const cut = Math.max(value.lastIndexOf(" "), value.lastIndexOf("\t"))
    const punctuation = Math.max(
      value.lastIndexOf(","),
      value.lastIndexOf(";"),
      value.lastIndexOf(":"),
      value.lastIndexOf("!"),
      value.lastIndexOf("?"),
    )
    const at = Math.max(cut, punctuation)
    if (at <= 2) break
    value = value.slice(0, at).replace(/[.,;:!?]+$/, "")
    push(value)
  }
  return found
}

function textAtPoint(x: number, y: number): Point | undefined {
  const doc = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
  }
  const range = doc.caretRangeFromPoint?.(x, y)
  if (range?.startContainer.nodeType === Node.TEXT_NODE) {
    return { node: range.startContainer as Text, offset: range.startOffset }
  }
  const position = doc.caretPositionFromPoint?.(x, y)
  if (position?.offsetNode.nodeType === Node.TEXT_NODE) {
    return { node: position.offsetNode as Text, offset: position.offset }
  }
  return undefined
}

/** The full path in a text node's surroundings that contains the caret offset. */
function pathFromPoint(point: Point): PathHit | undefined {
  let element = point.node.parentElement
  for (let depth = 0; element && depth < 8; depth++, element = element.parentElement) {
    if (element === document.body || element === document.documentElement) break
    const text = element.textContent ?? ""
    if (text.length === 0 || text.length > 20_000) continue
    const range = document.createRange()
    try {
      range.setStart(element, 0)
      range.setEnd(point.node, point.offset)
    } catch {
      continue
    }
    const offset = range.toString().length
    for (const match of text.matchAll(WINDOWS_PATH_GLOBAL)) {
      const start = match.index ?? 0
      const end = start + match[0].length
      if (offset >= start && offset <= end) {
        const path = match[0].trim()
        if (path.length > 3) return { path, element }
      }
    }
  }
  return undefined
}

function pathFromHref(href: string): string | undefined {
  if (href.startsWith("file://")) {
    try {
      const url = new URL(href)
      const path = decodeURIComponent(url.pathname).replace(/^\/(?=[A-Za-z]:)/, "").replace(/\//g, "\\")
      return WINDOWS_PATH_TEST.test(path) ? path : undefined
    } catch {
      return undefined
    }
  }
  if (/^[A-Za-z]:[\\/]/.test(href)) return href
  return undefined
}

function pathAtPoint(x: number, y: number, target: Element): PathHit | undefined {
  const anchor = target.closest("a[href]")
  if (anchor) {
    const path = pathFromHref(anchor.getAttribute("href") ?? "")
    if (path) return { path, element: anchor }
  }

  const tagged = target.closest<HTMLElement>("[data-local-path]")
  if (tagged?.dataset.localPath) return { path: tagged.dataset.localPath, element: tagged }

  const point = textAtPoint(x, y)
  if (point) {
    const hit = pathFromPoint(point)
    if (hit) return hit
  }

  // Right-clicks on padding can miss the text node. Use a small element's text
  // when it holds exactly one path.
  const nearby = target.closest("code, pre, a, [data-slot], span, div")
  if (nearby) {
    const text = nearby.textContent ?? ""
    if (text.length > 0 && text.length < 2_000) {
      const matches = [...text.matchAll(WINDOWS_PATH_GLOBAL)].map((match) => match[0].trim()).filter((path) => path.length > 3)
      if (matches.length === 1) return { path: matches[0], element: nearby }
    }
  }

  const selected = window.getSelection()?.toString().trim()
  if (selected && WINDOWS_PATH_TEST.test(selected)) return { path: selected, element: target }
  return undefined
}

function isEditable(element: Element): boolean {
  return !!element.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"]')
}

function Menu(props: {
  readonly state: () => MenuState
  readonly t: (key: string) => string
  readonly onPick: (action: "reveal" | "copy" | "selectAll", item: Extract<MenuState, { open: true }>) => void
}) {
  const current = () => (props.state().open ? (props.state() as Extract<MenuState, { open: true }>) : undefined)
  return (
    <Show when={current()}>
      {(item) => (
        <div
          class="owrp-menu"
          data-owrp-menu
          role="menu"
          aria-label={props.t("menu.aria")}
          style={{ left: `${item().x}px`, top: `${item().y}px` }}
          onContextMenu={(event) => {
            event.preventDefault()
            event.stopPropagation()
          }}
        >
          <div class="owrp-path" title={item().path}>
            {item().path}
          </div>
          <button class="owrp-item" data-owrp-item role="menuitem" onClick={() => props.onPick("reveal", item())}>
            <svg class="owrp-icon" viewBox="0 0 16 16" aria-hidden="true">
              <path
                fill="currentColor"
                d="M1.75 2.5A1.25 1.25 0 0 0 .5 3.75v8.5A1.25 1.25 0 0 0 1.75 13.5h12.5a1.25 1.25 0 0 0 1.25-1.25V5.75A1.25 1.25 0 0 0 14.25 4.5H8.31L6.9 3.09a1.25 1.25 0 0 0-.88-.37H1.75Z"
              />
            </svg>
            <span class="owrp-label">{props.t("menu.reveal")}</span>
          </button>
          <div class="owrp-separator" role="separator" />
          <button class="owrp-item" data-owrp-item role="menuitem" onClick={() => props.onPick("copy", item())}>
            <span class="owrp-label">{props.t("menu.copy")}</span>
          </button>
          <button class="owrp-item" data-owrp-item role="menuitem" onClick={() => props.onPick("selectAll", item())}>
            <span class="owrp-label">{props.t("menu.selectAll")}</span>
          </button>
        </div>
      )}
    </Show>
  )
}

// Two copies of the same bundle would otherwise attach two listeners and two
// menus. The flag lives on the realm's global object for as long as the first
// copy's setup, so separately evaluated copies still see it.
const WINDOW_INSTALLED = "__opencodeWinRevealPathWindow"
const MAIN_INSTALLED = "__opencodeWinRevealPathMain"
const EXTRACT_KEY = "__opencodeWinRevealPathExtract"
const flags = globalThis as Record<string, unknown>

export default Plugin.define({
  os: ["windows"],
  i18n: { en: MESSAGE },
  async main(ctx) {
    if (flags[MAIN_INSTALLED]) return
    flags[MAIN_INSTALLED] = true
    ctx.onCleanup(() => {
      delete flags[MAIN_INSTALLED]
    })

    const [electron, fs, path] = await Promise.all([
      import("electron"),
      import("node:fs"),
      import("node:path"),
    ])
    const { shell } = electron

    const resolve = (value: string) => {
      const normalized = path.normalize(value.trim().replace(/^["']|["']$/g, ""))
      return path.isAbsolute(normalized) && fs.existsSync(normalized) ? normalized : undefined
    }

    const revealPath = (value: string) => {
      const resolved = resolve(value)
      if (!resolved) return false
      shell.showItemInFolder(resolved)
      return true
    }

    ctx.provide(reveal(ctx.id), {
      pathExists(value) {
        return resolve(value) !== undefined
      },
      revealPath,
    })

    // OpenCode uses electron-context-menu. Add our item to its native menu.
    const Menu = electron.Menu as any
    const originalBuildFromTemplate = Menu.buildFromTemplate
    type ContextMenuParams = { readonly x: number; readonly y: number }
    type ContextMenuListener = (event: unknown, params: ContextMenuParams) => unknown
    type DesktopWindow = ReturnType<typeof ctx.windows.list>[number]
    type WebContents = DesktopWindow["webContents"]
    const restorations: (() => void)[] = []

    const attach = (window: DesktopWindow) => {
      const webContents: WebContents = window.webContents
      const originals = webContents.listeners("context-menu") as ContextMenuListener[]

      for (const original of originals) {
        webContents.removeListener("context-menu", original as never)

        const wrapped = async (event: unknown, params: ContextMenuParams) => {
          let localPath: string | undefined
          try {
            const x = Number(params.x) || 0
            const y = Number(params.y) || 0
            const script = `globalThis[${JSON.stringify(EXTRACT_KEY)}]?.(${x},${y})`
            const raw = await webContents.executeJavaScript(script)
            if (typeof raw === "string") localPath = resolve(raw)
          } catch {
            // Leave the app's ordinary context menu intact.
          }

          if (!localPath) return original(event, params)
          const revealedPath = localPath

          Menu.buildFromTemplate = (template: { id?: string; type?: string; label?: string; click?: () => void }[]) => {
            const item = {
              id: `${ctx.id}.open-file-location`,
              label: "Open file location...",
              click: () => {
                revealPath(revealedPath)
              },
            }
            const selectAll = template.findIndex((entry) => entry.id === "selectAll")
            if (selectAll >= 0) template.splice(selectAll, 0, item)
            else template.push(item)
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
    if (flags[WINDOW_INSTALLED]) return
    flags[WINDOW_INSTALLED] = true
    onCleanup(() => {
      delete flags[WINDOW_INSTALLED]
    })

    ctx.add(Style, menuCss)

    const bridge = ctx.main(reveal(ctx.id))
    const [state, setState] = createSignal<MenuState>({ open: false })
    let request = 0
    let container: HTMLDivElement | undefined
    let dispose: (() => void) | undefined

    const close = () => setState({ open: false })

    const existing = async (raw: string) => {
      for (const candidate of candidates(raw)) {
        try {
          if (await bridge.pathExists(candidate)) return candidate
        } catch {
          return undefined
        }
      }
      return undefined
    }

    const onContextMenu = (event: MouseEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (target.closest("[data-owrp-menu]") || isEditable(target)) return
      const hit = pathAtPoint(event.clientX, event.clientY, target)
      if (!hit) return

      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      const serial = ++request
      void existing(hit.path).then((path) => {
        if (!path || serial !== request) return
        const x = Math.max(4, Math.min(event.clientX, window.innerWidth - 432))
        const y = Math.max(4, Math.min(event.clientY, window.innerHeight - 172))
        setState({ open: true, x, y, path, target: hit.element })
        queueMicrotask(() => container?.querySelector<HTMLElement>("[data-owrp-item]")?.focus())
      })
    }

    const onPointerDown = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return
      if (!event.target.closest("[data-owrp-menu]")) close()
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (!state().open) return
      if (event.key === "Escape") {
        event.preventDefault()
        event.stopPropagation()
        close()
        return
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
      event.preventDefault()
      const items = [...(container?.querySelectorAll<HTMLElement>("[data-owrp-item]") ?? [])]
      if (items.length === 0) return
      const index = items.indexOf(document.activeElement as HTMLElement)
      const next = event.key === "ArrowDown" ? (index + 1) % items.length : (index - 1 + items.length) % items.length
      items[next]?.focus()
    }

    const onPick = (action: "reveal" | "copy" | "selectAll", item: Extract<MenuState, { open: true }>) => {
      close()
      if (action === "copy") {
        void ctx.system.copy(item.path)
        return
      }
      if (action === "selectAll") {
        const selection = window.getSelection()
        if (selection && item.target) {
          const range = document.createRange()
          range.selectNodeContents(item.target)
          selection.removeAllRanges()
          selection.addRange(range)
        }
        return
      }
      void bridge
        .revealPath(item.path)
        .then((opened) => {
          if (!opened) ctx.toast.show({ title: ctx.t("error.missing"), variant: "error" })
        })
        .catch(() => ctx.toast.show({ title: ctx.t("error.reveal"), variant: "error" }))
    }

    container = document.createElement("div")
    container.dataset.owrpRoot = ""
    document.body.appendChild(container)
    dispose = render(() => <Menu state={state} t={(key) => ctx.t(key)} onPick={onPick} />, container)

    flags[EXTRACT_KEY] = async (x: number, y: number) => {
      const target = document.elementFromPoint(x, y)
      if (!target || target.closest("[data-owrp-menu]") || isEditable(target)) return
      const hit = pathAtPoint(x, y, target)
      if (!hit) return
      return existing(hit.path)
    }

    document.addEventListener("mousedown", onPointerDown, true)
    document.addEventListener("keydown", onKeyDown, true)
    document.addEventListener("scroll", close, true)
    window.addEventListener("blur", close)
    window.addEventListener("resize", close)

    onCleanup(() => {
      delete flags[EXTRACT_KEY]
      document.removeEventListener("mousedown", onPointerDown, true)
      document.removeEventListener("keydown", onKeyDown, true)
      document.removeEventListener("scroll", close, true)
      window.removeEventListener("blur", close)
      window.removeEventListener("resize", close)
      dispose?.()
      container?.remove()
    })
  },
})
