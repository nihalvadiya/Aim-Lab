/**
 * API key storage (PART D E17: "store the key only in the OS keychain,
 * never in files, logs, the database or exports"). Uses Electron's built-in
 * `safeStorage` — no new dependency — which is backed by DPAPI on Windows,
 * Keychain on macOS, and libsecret on Linux. The decrypted key only ever
 * lives in main-process memory for the duration of one API call; it is
 * never sent to the renderer (`analyst:hasKey` returns a boolean only).
 *
 * The ciphertext is written to its own small file, not the SQLite store or
 * any JSON the app already exports — `safeStorage` output is opaque bytes
 * tied to the OS user account, so the file alone is useless off-machine.
 */
import { safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

const KEY_FILENAME = 'analyst-key.bin'

/** The slice of `safeStorage` this module needs — narrowed so tests can mock it. */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plainText: string): Buffer
  decryptString(encrypted: Buffer): string
}

export interface Keychain {
  hasKey(): boolean
  setKey(apiKey: string): void
  /** Main-process-only: the decrypted key, or null if none is stored. Never forward this to the renderer. */
  getKey(): string | null
  clearKey(): void
}

export function openKeychain(
  userDataDir: string,
  storage: SafeStorageLike = safeStorage,
  /** Separate ciphertext file per provider (Anthropic keeps the original name). */
  filename: string = KEY_FILENAME
): Keychain {
  const filePath = path.join(userDataDir, filename)

  function readCiphertext(): Buffer | null {
    try {
      return fs.readFileSync(filePath)
    } catch {
      return null
    }
  }

  return {
    hasKey(): boolean {
      return readCiphertext() !== null
    },
    setKey(apiKey: string): void {
      if (apiKey.trim().length === 0) throw new RangeError('apiKey must not be empty')
      if (!storage.isEncryptionAvailable()) {
        throw new Error('OS-level encryption is not available on this machine; the API key cannot be stored securely')
      }
      fs.mkdirSync(path.dirname(filePath), { recursive: true })
      fs.writeFileSync(filePath, storage.encryptString(apiKey), { mode: 0o600 })
    },
    getKey(): string | null {
      const ciphertext = readCiphertext()
      if (ciphertext === null) return null
      try {
        return storage.decryptString(ciphertext)
      } catch {
        // Corrupted file or a key written under a different OS user/profile:
        // report "no key" rather than throwing — E17's never-fail-a-session.
        return null
      }
    },
    clearKey(): void {
      try {
        fs.unlinkSync(filePath)
      } catch {
        // Already absent: clearing is idempotent.
      }
    }
  }
}
