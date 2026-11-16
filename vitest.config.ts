import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.{test,spec}.ts'],
    environment: 'node',
    // PART B 4: "100% branch coverage" for the core math module. Coverage is
    // measured only for core/** so the threshold gates exactly what the spec
    // asks for; run via `npm run test:coverage` (CI runs it as a gate).
    coverage: {
      provider: 'v8',
      include: ['core/**/*.ts'],
      thresholds: {
        branches: 100,
        functions: 100,
        lines: 100,
        statements: 100
      },
      reporter: ['text', 'json-summary']
    }
  }
})
