declare module "*.css?inline" {
  const css: string
  export default css
}

declare module "electron" {
  export const shell: {
    showItemInFolder(path: string): void
  }
  export const Menu: unknown
}
