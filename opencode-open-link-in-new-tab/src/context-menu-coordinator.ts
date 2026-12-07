// Shared, versioned coordinator for additive Electron context-menu injections.
import { AsyncLocalStorage } from "node:async_hooks"

export type ContextMenuItem = { id?: string; type?: string; label?: string; click?: () => void; [key: string]: unknown }
export type ContextMenuInsertion = { item: ContextMenuItem; insertBefore?: string; prepend?: boolean }
export type ContextMenuInjector = (
  event: unknown,
  params: any,
  webContents: any,
) => ContextMenuInsertion | ContextMenuInsertion[] | undefined | null | Promise<ContextMenuInsertion | ContextMenuInsertion[] | undefined | null>

type Registration = { injector: ContextMenuInjector; stopOpen?: () => void }
type Attachment = { webContents: any; originals: unknown[]; eventWrapper: (...args: any[]) => any }

const VERSION = 1
const GLOBAL_KEY = "__opencodeContextMenuCoordinator__v1"

function createCoordinator() {
  const registrations = new Map<string, Registration>()
  const attachments: Attachment[] = []
  const eventQueues = new WeakMap<object, Promise<void>>()
  const storage = new AsyncLocalStorage<ContextMenuInsertion[]>()
  let originalBuildFromTemplate: any
  let Menu: any

  const sanitizeItem = (item: ContextMenuItem): ContextMenuItem => {
    const copy = { ...item }
    for (const key of ["insertBefore", "insert_before", "prepend", "pluginId", "plugin", "injector", "insertion", "order", "metadata"]) delete copy[key]
    return copy
  }

  const normalize = (value: any): ContextMenuInsertion[] => {
    if (!value) return []
    const list = Array.isArray(value) ? value : [value]
    return list.filter((entry) => entry && typeof entry === "object" && entry.item && typeof entry.item === "object")
  }

  const inject = (template: any[], insertions: ContextMenuInsertion[]): any[] => {
    const copy = template.slice()
    for (const insertion of insertions) {
      const item = sanitizeItem(insertion.item)
      const insertBefore = typeof insertion.insertBefore === "string" ? insertion.insertBefore : undefined
      let at = insertion.prepend === true ? 0 : copy.length
      if (insertBefore) {
        const found = copy.findIndex((entry) => entry && typeof entry === "object" && (entry as any).id === insertBefore)
        at = found >= 0 ? found : insertion.prepend === true ? 0 : copy.length
      }
      copy.splice(at, 0, item)
    }
    return copy
  }

  const patchedBuildFromTemplate = function (this: any, template: any, ...rest: any[]): any {
    const originalTemplate = template
    let injections: ContextMenuInsertion[] = []
    try {
      const pending = storage.getStore()
      if (Array.isArray(pending)) injections = pending.splice(0, pending.length)
    } catch { injections = [] }

    const receiver = this ?? Menu
    if (!originalBuildFromTemplate) return originalTemplate
    if (injections.length === 0) return originalBuildFromTemplate.call(receiver, originalTemplate, ...rest)

    let augmented: any[]
    try {
      augmented = inject(Array.isArray(originalTemplate) ? originalTemplate.slice() : [], injections)
    } catch {
      return originalBuildFromTemplate.call(receiver, originalTemplate, ...rest)
    }

    try {
      return originalBuildFromTemplate.call(receiver, augmented, ...rest)
    } catch {
      // An injector must never prevent the app's ordinary menu.
      return originalBuildFromTemplate.call(receiver, originalTemplate, ...rest)
    }
  }

  const dispatch = async (event: unknown, params: any, webContents: any): Promise<void> => {
    const pending: ContextMenuInsertion[] = []
    for (const registration of [...registrations.values()]) {
      try { pending.push(...normalize(await registration.injector(event, params, webContents))) } catch {}
    }

    const attachment = attachments.find((entry) => entry.webContents === webContents)
    const originals = [...(attachment?.originals ?? [])]
    await storage.run(pending, async () => {
      for (const original of originals) {
        if (typeof original !== "function") continue
        try { await (original as (...args: any[]) => any)(event, params) } catch {}
      }
    })
    pending.length = 0
  }

  const attach = (window: any): void => {
    let webContents: any
    let originals: unknown[] = []
    let removed = false
    try {
      webContents = window?.webContents
      if (!webContents || attachments.some((entry) => entry.webContents === webContents)) return
      originals = webContents.listeners("context-menu").slice()
      const eventWrapper = (event: unknown, params: any): Promise<void> => {
        const key = event && typeof event === "object" ? event as object : eventWrapper
        const previous = eventQueues.get(key) ?? Promise.resolve()
        const current = previous.catch(() => {}).then(() => dispatch(event, params, webContents))
        eventQueues.set(key, current)
        const clear = () => { if (eventQueues.get(key) === current) eventQueues.delete(key) }
        current.then(clear, clear)
        return current
      }
      const attachment: Attachment = { webContents, originals, eventWrapper }
      attachments.push(attachment)
      for (const original of originals) webContents.removeListener("context-menu", original as never)
      removed = true
      webContents.on("context-menu", eventWrapper as never)
    } catch {
      // Never leave listeners removed because coordinator installation failed.
      try {
        if (removed && webContents) {
          const current = webContents.listeners("context-menu").slice()
          for (const original of originals) if (!current.includes(original)) webContents.on("context-menu", original as never)
        }
      } catch {}
      const index = attachments.findIndex((entry) => entry.webContents === webContents)
      if (index >= 0) attachments.splice(index, 1)
    }
  }

  const restoreAll = (): void => {
    while (attachments.length > 0) {
      const attachment = attachments.pop()!
      try {
        const webContents = attachment.webContents
        webContents.removeListener("context-menu", attachment.eventWrapper as never)
        const current = webContents.listeners("context-menu").slice()
        for (const original of attachment.originals) {
          if (typeof original !== "function" || current.includes(original)) continue
          webContents.on("context-menu", original as never)
        }
      } catch {}
    }
  }

  const unregister = (pluginId: string, registration: Registration): void => {
    if (registrations.get(pluginId) !== registration) return
    registrations.delete(pluginId)
    try { registration.stopOpen?.() } catch {}
    if (registrations.size > 0) return
    restoreAll()
    try { if (Menu) Menu.buildFromTemplate = originalBuildFromTemplate } catch {}
    Menu = undefined
    originalBuildFromTemplate = undefined
  }

  const register = (pluginId: string, injector: ContextMenuInjector, windows: any, menu: any): (() => void) => {
    if (!pluginId || typeof injector !== "function" || !menu) return () => {}
    if (registrations.has(pluginId)) return () => {}
    const registration: Registration = { injector }
    registrations.set(pluginId, registration)

    if (!originalBuildFromTemplate) {
      Menu = menu
      originalBuildFromTemplate = menu.buildFromTemplate
      menu.buildFromTemplate = patchedBuildFromTemplate
    }

    try {
      for (const window of windows?.list?.() ?? []) attach(window)
      if (windows?.on) registration.stopOpen = windows.on("open", attach)
    } catch {}

    let active = true
    return () => {
      if (!active) return
      active = false
      unregister(pluginId, registration)
    }
  }

  return { register, version: VERSION }
}

export function registerContextMenuInjector(pluginId: string, injector: ContextMenuInjector, windows: any, menu: any): () => void {
  const root = globalThis as Record<string, any>
  const coordinator = root[GLOBAL_KEY] ?? createCoordinator()
  root[GLOBAL_KEY] = coordinator
  return coordinator.register(pluginId, injector, windows, menu)
}

export const CONTEXT_MENU_COORDINATOR_VERSION = VERSION
