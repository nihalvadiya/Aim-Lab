import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()]
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    plugins: [react()],
    // The telemetry worker is loaded with `{ type: 'module' }` (PART B 2), so
    // its bundle must keep ES format.
    worker: {
      format: 'es'
    }
  }
})
