/**
 * OpenRouter chat client (OpenAI-compatible Chat Completions), main process
 * only. The decrypted key lives in memory for one request and is never sent
 * to the renderer. Requests carry only the computed case file — no personal
 * data, no raw aim streams — and an app-name header, never a user identifier.
 *
 * JSON mode is requested first (`response_format: json_object`); some free
 * models reject that parameter, so a 400 retries once without it — the
 * analyst validates the reply either way.
 */
import type { ChatClientLike } from '../analyst/finderAnalyst'

const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions'
const TIMEOUT_MS = 45_000

interface CompletionResponse {
  readonly model?: unknown
  readonly choices?: ReadonlyArray<{ readonly message?: { readonly content?: unknown } }>
  readonly error?: { readonly message?: unknown }
}

export function createOpenRouterClient(apiKey: string, fetchImpl: typeof fetch = fetch): ChatClientLike {
  async function post(body: Record<string, unknown>): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
    try {
      return await fetchImpl(ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'X-Title': 'AimLab-V'
        },
        body: JSON.stringify(body),
        signal: controller.signal
      })
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    async complete(request) {
      const base = {
        model: request.model,
        messages: request.messages,
        temperature: request.temperature,
        max_tokens: request.maxTokens
      }
      let response = await post({ ...base, response_format: { type: 'json_object' } })
      if (response.status === 400) response = await post(base)
      const json = (await response.json().catch(() => ({}))) as CompletionResponse
      if (!response.ok) {
        const message = typeof json.error?.message === 'string' ? json.error.message : `HTTP ${response.status}`
        throw new Error(`OpenRouter: ${message}`)
      }
      const content = json.choices?.[0]?.message?.content
      if (typeof content !== 'string' || content.length === 0) throw new Error('OpenRouter returned an empty answer')
      return { text: content, model: typeof json.model === 'string' ? json.model : request.model }
    }
  }
}
