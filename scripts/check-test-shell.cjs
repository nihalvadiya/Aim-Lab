#!/usr/bin/env node
// Known issue on this machine: running vitest from Git Bash (MSYS/MINGW) over its
// /c/...-mounted path corrupts Vitest's worker state — every test file fails at the
// first describe() with "Cannot read properties of undefined (reading 'config')",
// confirmed via git stash to be independent of any code change. Fail fast with a
// clear message instead of leaving that cryptic crash as the only clue.
if (process.platform === 'win32' && process.env.MSYSTEM) {
  console.error(
    `\nvitest does not run reliably under Git Bash (MSYSTEM=${process.env.MSYSTEM}) on this machine.\n` +
      'Run this command from PowerShell with the native C:\\... path instead.\n'
  );
  process.exit(1);
}
