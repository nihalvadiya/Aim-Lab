/** Vite/electron-vite and Vitest inline `?raw` imports as the file's text. */
declare module '*.md?raw' {
  const content: string
  export default content
}
