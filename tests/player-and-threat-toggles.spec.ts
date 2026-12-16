import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { zh, en, type GomokuKey } from '../src/client/locales.ts'
import type { GomokuT } from '../src/client/i18n.ts'

/** In-memory Storage stand-in tracking setItem writes. */
function memoryStorage(seed?: Record<string, string>): Storage & { writes: number } {
  const map = new Map<string, string>(seed ? Object.entries(seed) : [])
  const storage = {
    writes: 0,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.writes += 1
      map.set(key, value)
    },
    removeItem: (key: string) => { map.delete(key) },
    clear: () => { map.clear() },
    key: (index: number) => [...map.keys()][index] ?? null,
    get length() { return map.size },
  }
  return storage
}

function stubBrowser(storage: Storage): void {
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', {
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (id: number) => clearTimeout(id),
    setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
    clearInterval: (id: number) => clearInterval(id),
  })
}

function makeTranslator(dict: Record<GomokuKey, string>): GomokuT {
  return ((key: GomokuKey, params?: Record<string, unknown>) => {
    let text = dict[key]
    if (params !== undefined) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replaceAll(`{${k}}`, String(v))
      }
    }
    return text
  }) as GomokuT
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('resolveSideDisplay', () => {
  it('resolves Human vs AI roles and catalog model/provider names in all modes', async () => {
    const store = await import('../src/client/store.ts')
    const base = {
      ...store.getSnapshot().settings,
      groups: [
        { provider: 'deepseek', displayName: 'DeepSeek', models: [{ id: 'v4', name: 'DeepSeek V4' }] },
        { provider: 'anthropic', displayName: 'Anthropic', models: [{ id: 'sonnet', name: 'Claude Sonnet' }] },
      ],
      blackModel: { provider: 'deepseek', model: 'v4' },
      whiteModel: { provider: 'anthropic', model: 'sonnet' },
    }

    expect(store.resolveSideDisplay({ ...base, mode: 'both' }, 'black')).toEqual({
      side: 'black', isHuman: false, modelName: 'DeepSeek V4', providerName: 'DeepSeek', loading: false,
    })
    expect(store.resolveSideDisplay({ ...base, mode: 'both' }, 'white')).toEqual({
      side: 'white', isHuman: false, modelName: 'Claude Sonnet', providerName: 'Anthropic', loading: false,
    })
    expect(store.resolveSideDisplay({ ...base, mode: 'black' }, 'black')).toMatchObject({
      isHuman: true, modelName: 'DeepSeek V4', providerName: 'DeepSeek',
    })
    expect(store.resolveSideDisplay({ ...base, mode: 'white' }, 'white')).toMatchObject({
      isHuman: true, modelName: 'Claude Sonnet', providerName: 'Anthropic',
    })
  })

  it('falls back to raw ids when offline and reports loading when catalog is empty', async () => {
    const store = await import('../src/client/store.ts')
    const base = store.getSnapshot().settings

    expect(store.resolveSideDisplay({ ...base, groups: [], modelsError: undefined }, 'black')).toEqual({
      side: 'black', isHuman: true, modelName: undefined, providerName: undefined, loading: true,
    })
    expect(store.resolveSideDisplay({
      ...base,
      groups: [],
      modelsError: 'offline',
      whiteModel: { provider: 'custom', model: 'my-model' },
    }, 'white')).toEqual({
      side: 'white', isHuman: false, modelName: 'my-model', providerName: 'custom', loading: false,
    })
  })
})

describe('per-side threat-hint toggles and storage hygiene', () => {
  it('defaults both sides to true, persists independent toggles, and resets to true', async () => {
    const storage = memoryStorage()
    stubBrowser(storage)
    const store = await import('../src/client/store.ts')

    expect(store.getSnapshot().settings.blackThreatHint).toBe(true)
    expect(store.getSnapshot().settings.whiteThreatHint).toBe(true)

    store.toggleThreatHint('black')
    expect(store.getSnapshot().settings.blackThreatHint).toBe(false)
    expect(store.getSnapshot().settings.whiteThreatHint).toBe(true)

    const saved = JSON.parse(storage.getItem(store.SETTINGS_STORAGE_KEY)!)
    expect(saved.blackThreatHint).toBe(false)
    expect(saved.whiteThreatHint).toBe(true)

    // Reloading from localStorage restores the exact per-side flags.
    vi.resetModules()
    const reloaded = await import('../src/client/store.ts')
    expect(reloaded.getSnapshot().settings.blackThreatHint).toBe(false)
    expect(reloaded.getSnapshot().settings.whiteThreatHint).toBe(true)

    reloaded.resetSettings()
    expect(reloaded.getSnapshot().settings.blackThreatHint).toBe(true)
    expect(reloaded.getSnapshot().settings.whiteThreatHint).toBe(true)
  })

  it('skips redundant localStorage writes for unchanged or non-persisted fields', async () => {
    const storage = memoryStorage()
    stubBrowser(storage)
    const store = await import('../src/client/store.ts')

    store.setThreatHint('white', false)
    const afterFirst = storage.writes
    expect(afterFirst).toBe(1)

    // Setting the same value again or changing page-memory jevApiKey must not write disk.
    store.setThreatHint('white', false)
    store.patchSettings({ jevApiKey: 'memory-only-key' })
    expect(storage.writes).toBe(afterFirst)
  })

  it('sends each side threatHint flag independently on AI move requests', async () => {
    const storage = memoryStorage()
    stubBrowser(storage)
    const sent: { side: string; threatHint?: boolean }[] = []
    let moveIdx = 0
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { side: string; threatHint?: boolean }
      sent.push({ side: body.side, threatHint: body.threatHint })
      const moves = [{ row: 7, col: 7 }, { row: 7, col: 8 }]
      const move = moves[moveIdx++]
      if (move === undefined) return { ok: true, status: 200, json: async () => ({ error: 'stop' }) }
      return { ok: true, status: 200, json: async () => ({ move, reasoning: '' }) }
    })

    const store = await import('../src/client/store.ts')
    store.patchSettings({
      blackModel: { provider: 'p', model: 'black-ai' },
      whiteModel: { provider: 'p', model: 'white-ai' },
      blackThreatHint: false,
      whiteThreatHint: true,
    })
    store.changeMode('both')
    await vi.waitFor(() => expect(sent.length).toBeGreaterThanOrEqual(2))

    expect(sent[0]).toEqual({ side: 'black', threatHint: false })
    expect(sent[1]).toEqual({ side: 'white', threatHint: true })
    store.disposeStore()
  })
})

describe('GomokuView playing page rendering', () => {
  it('renders Black/White configured AI names and both threat-hint switches', async () => {
    const storage = memoryStorage()
    stubBrowser(storage)
    const store = await import('../src/client/store.ts')
    const { GomokuView } = await import('../src/client/GomokuView.tsx')

    store.patchSettings({
      mode: 'both',
      groups: [
        { provider: 'p1', displayName: 'Provider One', models: [{ id: 'm1', name: 'Alpha Black' }] },
        { provider: 'p2', displayName: 'Provider Two', models: [{ id: 'm2', name: 'Beta White' }] },
      ],
      blackModel: { provider: 'p1', model: 'm1' },
      whiteModel: { provider: 'p2', model: 'm2' },
      blackThreatHint: true,
      whiteThreatHint: false,
    })

    const fakeCtx = {
      locale: {
        subscribe: () => () => {},
        getSnapshot: () => 'zh',
      },
    }
    const useTheme = <T,>(selector: (snap: { active: { colorScheme: 'dark' | 'light' } }) => T): T =>
      selector({ active: { colorScheme: 'dark' } })

    const htmlZh = renderToStaticMarkup(createElement(GomokuView, {
      ctx: fakeCtx as never,
      t: makeTranslator(zh),
      useTheme: useTheme as never,
    } as never))

    expect(htmlZh).toContain('Alpha Black')
    expect(htmlZh).toContain('Provider One')
    expect(htmlZh).toContain('Beta White')
    expect(htmlZh).toContain('Provider Two')
    expect(htmlZh).toContain('本地威胁提示服务')
    expect(htmlZh).toContain('role="switch"')
    expect(htmlZh).toContain('aria-checked="true"')
    expect(htmlZh).toContain('aria-checked="false"')
    expect(htmlZh).toContain('data-dsh-gomoku-theme="dark"')

    const htmlEn = renderToStaticMarkup(createElement(GomokuView, {
      ctx: fakeCtx as never,
      t: makeTranslator(en),
      useTheme: useTheme as never,
    } as never))
    expect(htmlEn).toContain('Local threat hints')
    expect(htmlEn).toContain('Black AI')
    expect(htmlEn).toContain('White AI')
  })
})
