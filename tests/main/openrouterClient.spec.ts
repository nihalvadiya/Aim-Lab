import { describe, expect, it } from 'vitest'
import { createOpenRouterClient } from '../../src/main/openrouterClient'

type Call = { url: string; init: RequestInit }

function fakeFetch(responses: Array<{ status: number; body: unknown }>): typeof fetch & { calls: Call[] } {
  const calls: Call[] = []
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    const r = responses.shift() ?? { status: 500, body: {} }
    return new Response(JSON.stringify(r.body), { status: r.status })
  }) as unknown as typeof fetch & { calls: Call[] }
  impl.calls = calls
  return impl
}

const request = { model: 'google/gemma-4-31b-it:free', messages: [{ role: 'user' as const, content: 'hi' }], temperature: 0.1, maxTokens: 50 }

describe('createOpenRouterClient', () => {
  it('posts an OpenAI-style request with JSON mode and returns the text and model', async () => {
    const f = fakeFetch([{ status: 200, body: { model: 'google/gemma-4-31b-it', choices: [{ message: { content: '{"a":1}' } }] } }])
    const r = await createOpenRouterClient('sk-or-test', f).complete(request)
    expect(r).toEqual({ text: '{"a":1}', model: 'google/gemma-4-31b-it' })
    expect(f.calls[0]?.url).toBe('https://openrouter.ai/api/v1/chat/completions')
    const body = JSON.parse(String(f.calls[0]?.init.body))
    expect(body).toMatchObject({ model: request.model, max_tokens: 50, temperature: 0.1, response_format: { type: 'json_object' } })
    const headers = f.calls[0]?.init.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer sk-or-test')
    // No user-identifying headers are sent.
    expect(Object.keys(headers).sort()).toEqual(['Authorization', 'Content-Type', 'X-Title'])
  })

  it('retries without JSON mode when a model rejects it (400)', async () => {
    const f = fakeFetch([
      { status: 400, body: { error: { message: 'response_format not supported' } } },
      { status: 200, body: { choices: [{ message: { content: 'ok' } }] } }
    ])
    const r = await createOpenRouterClient('k', f).complete(request)
    expect(r.text).toBe('ok')
    expect(r.model).toBe(request.model)
    expect(JSON.parse(String(f.calls[1]?.init.body)).response_format).toBeUndefined()
  })

  it('surfaces API errors and empty answers as errors', async () => {
    await expect(createOpenRouterClient('k', fakeFetch([{ status: 401, body: { error: { message: 'No auth' } } }])).complete(request)).rejects.toThrow(
      /OpenRouter: No auth/
    )
    await expect(createOpenRouterClient('k', fakeFetch([{ status: 503, body: {} }])).complete(request)).rejects.toThrow(/HTTP 503/)
    await expect(createOpenRouterClient('k', fakeFetch([{ status: 200, body: { choices: [] } }])).complete(request)).rejects.toThrow(/empty/)
  })
})
