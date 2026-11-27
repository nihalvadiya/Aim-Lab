/**
 * Adapts the real `@anthropic-ai/sdk` client to `AnthropicClientLike`
 * (`src/analyst/anthropicAnalyst.ts`). Runs only in the main process.
 *
 * The one intentional type-erasure boundary in the analyst layer: the SDK's
 * full request/response types cover many tool kinds this app never uses
 * (computer use, web search, bash, browser automation, ...), so rather than
 * importing that entire surface this adapter builds the plain request shape
 * the API documents (verified against `@anthropic-ai/sdk@1.9.0`'s own
 * `messages.create` example in its type declarations) and reads back only
 * the `type`/`text`/`id`/`name`/`input` fields the tool-calling loop needs.
 */
import Anthropic from '@anthropic-ai/sdk'
import type { AnthropicClientLike, AnthropicContentBlock, AnthropicMessageResult } from '../analyst/anthropicAnalyst'

function toSimpleBlock(block: unknown): AnthropicContentBlock {
  const b = (typeof block === 'object' && block !== null ? block : {}) as Record<string, unknown>
  return {
    type: typeof b.type === 'string' ? b.type : 'unknown',
    text: typeof b.text === 'string' ? b.text : undefined,
    id: typeof b.id === 'string' ? b.id : undefined,
    name: typeof b.name === 'string' ? b.name : undefined,
    input: 'input' in b ? b.input : undefined
  }
}

export function createAnthropicClient(apiKey: string): AnthropicClientLike {
  const client = new Anthropic({ apiKey })
  return {
    messages: {
      async create(params): Promise<AnthropicMessageResult> {
        const response = await client.messages.create({
          model: params.model,
          max_tokens: params.max_tokens,
          system: params.system,
          messages: params.messages as unknown as Anthropic.MessageParam[],
          tools: params.tools as unknown as Anthropic.Tool[]
        })
        return {
          content: response.content.map(toSimpleBlock),
          stop_reason: response.stop_reason,
          usage: { input_tokens: response.usage.input_tokens, output_tokens: response.usage.output_tokens }
        }
      }
    }
  }
}
