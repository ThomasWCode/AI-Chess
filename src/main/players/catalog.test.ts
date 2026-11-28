import type Anthropic from '@anthropic-ai/sdk'
import { describe, expect, it } from 'vitest'
import { Catalog, anthropicChoice, isOpenAiChatModel, parseCodexModels } from './catalog'

describe('parseCodexModels', () => {
  const catalogue = JSON.stringify({
    models: [
      {
        slug: 'gpt-6-luna',
        display_name: 'GPT-6-Luna',
        visibility: 'list',
        default_reasoning_level: 'medium',
        supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }, { effort: 'high' }]
      },
      { slug: 'codex-auto-review', display_name: 'Codex Auto Review', visibility: 'hide' }
    ]
  })

  it('reads each listed model with its efforts, and leaves out the hidden ones', () => {
    expect(parseCodexModels(catalogue)).toEqual([
      {
        id: 'gpt-6-luna',
        name: 'GPT-6-Luna',
        efforts: ['low', 'medium', 'high'],
        defaultEffort: 'medium'
      }
    ])
  })

  it('reads a bare list too', () => {
    expect(parseCodexModels('[{"slug":"x","supported_reasoning_levels":["low"]}]')).toEqual([
      { id: 'x', name: 'x', efforts: ['low'], defaultEffort: undefined }
    ])
  })
})

describe('anthropicChoice', () => {
  const model = (id: string, capabilities: unknown): Anthropic.ModelInfo =>
    ({ id, display_name: id.toUpperCase(), capabilities }) as unknown as Anthropic.ModelInfo

  it('offers the efforts the API says the model takes', () => {
    const choice = anthropicChoice(
      model('claude-opus-4-6', {
        effort: {
          supported: true,
          low: { supported: true },
          medium: { supported: true },
          high: { supported: true },
          xhigh: { supported: false },
          max: { supported: true }
        }
      })
    )
    expect(choice).toEqual({
      id: 'claude-opus-4-6',
      name: 'CLAUDE-OPUS-4-6',
      efforts: ['low', 'medium', 'high', 'max']
    })
  })

  it('offers none for a model that takes no effort setting', () => {
    expect(
      anthropicChoice(model('claude-haiku-4-5', { effort: { supported: false } })).efforts
    ).toEqual([])
    expect(anthropicChoice(model('claude-haiku-4-5-20251001', null)).efforts).toEqual([])
  })

  it('offers them all when the API does not say and the model is a current one', () => {
    expect(anthropicChoice(model('claude-haiku-5-5', null)).efforts).toHaveLength(5)
  })
})

describe('isOpenAiChatModel', () => {
  it('keeps the models that answer in text', () => {
    for (const id of ['gpt-6-luna', 'gpt-6.2-astra', 'gpt-5.4-mini', 'gpt-4.1', 'gpt-4o-mini']) {
      expect(isOpenAiChatModel(id), id).toBe(true)
    }
  })

  it('drops audio, image, realtime and dated models', () => {
    for (const id of [
      'gpt-audio',
      'gpt-image-2',
      'gpt-realtime-2',
      'gpt-4o-mini-transcribe',
      'gpt-4o-mini-tts',
      'gpt-5-search-api',
      'gpt-live-1',
      'gpt-5-2025-08-07',
      'text-embedding-3-large',
      'whisper-1'
    ]) {
      expect(isOpenAiChatModel(id), id).toBe(false)
    }
  })
})

describe('Catalog', () => {
  const noKeys = { env: {}, saved: () => null }

  it('lists the claude program’s model names without asking anything', async () => {
    const list = await new Catalog({ cwd: '.', keys: noKeys }).models('claude-cli')
    expect(list.models.map((m) => m.id)).toEqual(['fable', 'opus', 'sonnet', 'haiku'])
    expect(list.note).toBeUndefined()
  })

  it('asks the codex program for its catalogue, once', async () => {
    let calls = 0
    const catalog = new Catalog({
      cwd: '.',
      keys: noKeys,
      runner: async (_command, args) => {
        calls++
        expect(args).toEqual(['debug', 'models'])
        return {
          stdout: '[{"slug":"gpt-6-luna","supported_reasoning_levels":["low"]}]',
          stderr: '',
          code: 0
        }
      }
    })
    expect((await catalog.models('codex-cli')).models[0].id).toBe('gpt-6-luna')
    await catalog.models('codex-cli')
    expect(calls).toBe(1)
    await catalog.models('codex-cli', true)
    expect(calls).toBe(2)
  })

  it('falls back to a short list, with the reason, when a route cannot be asked', async () => {
    const catalog = new Catalog({
      cwd: '.',
      keys: noKeys,
      runner: async () => {
        throw new Error('codex is not installed')
      }
    })
    const codex = await catalog.models('codex-cli')
    expect(codex.models).toEqual([])
    expect(codex.note).toContain('codex is not installed')
    const anthropic = await catalog.models('anthropic-api')
    expect(anthropic.models.length).toBeGreaterThan(0)
    expect(anthropic.note).toBe('No Anthropic API key was found.')
  })
})
