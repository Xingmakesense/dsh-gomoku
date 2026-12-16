import { describe, expect, it } from 'vitest'
import {
  BLACK, BOARD_SIZE, DEFAULT_SYSTEM_PROMPT, EMPTY, GOMOKU_PATH, WHITE,
  boardText, buildMoveUserMessage, fastestEffort, isLegalMove, isRetryableMoveFailure, parseMoveReply, validateMoveRequest,
} from '../src/index.ts'
import { MAX_CANDIDATES, MAX_MOVE_OUTPUT_TOKENS, MOVE_TIMEOUT_MS, MOVE_TIMEOUT_SECONDS } from '../src/limits.ts'

const emptyBoard = (): number[] => new Array<number>(BOARD_SIZE * BOARD_SIZE).fill(EMPTY)

describe('boardText', () => {
  it('renders a compact two-line column header plus 15 unlabeled-width rows', () => {
    const text = boardText(emptyBoard())
    const lines = text.split('\n')
    expect(lines).toHaveLength(17)
    // Tens and units of the column number, one character per column.
    expect(lines[0]).toBe('  000000000011111')
    expect(lines[1]).toBe('  012345678901234')
    expect(lines[2]).toBe(' 0' + '·'.repeat(BOARD_SIZE))
    expect(lines[16]).toBe('14' + '·'.repeat(BOARD_SIZE))
  })

  it('renders black and white stones with B and W', () => {
    const board = emptyBoard()
    board[0] = BLACK
    board[1 * BOARD_SIZE + 2] = WHITE
    const lines = boardText(board).split('\n')
    expect(lines[2]!.startsWith(' 0B')).toBe(true)
    expect(lines[3]!.startsWith(' 1··W')).toBe(true)
  })

  it('keeps the whole grid well under the old wide layout', () => {
    // The per-move request text is paid on every move: keep it compact.
    expect(boardText(emptyBoard()).length).toBeLessThan(340)
  })
})

describe('isLegalMove', () => {
  it('accepts an empty in-bounds intersection', () => {
    expect(isLegalMove(emptyBoard(), 0, 0)).toBe(true)
    expect(isLegalMove(emptyBoard(), 14, 14)).toBe(true)
    expect(isLegalMove(emptyBoard(), 7, 7)).toBe(true)
  })

  it('rejects out-of-bounds intersections', () => {
    expect(isLegalMove(emptyBoard(), -1, 0)).toBe(false)
    expect(isLegalMove(emptyBoard(), 0, 15)).toBe(false)
    expect(isLegalMove(emptyBoard(), 15, 0)).toBe(false)
    expect(isLegalMove(emptyBoard(), 0, -1)).toBe(false)
  })

  it('rejects occupied intersections', () => {
    const board = emptyBoard()
    board[3 * BOARD_SIZE + 4] = BLACK
    expect(isLegalMove(board, 3, 4)).toBe(false)
  })
})

describe('parseMoveReply', () => {
  it('accepts a clean move object', () => {
    expect(parseMoveReply('{"move": [7, 8]}')).toEqual({ kind: 'move', row: 7, col: 8 })
  })

  it('accepts a move wrapped in prose and a code fence', () => {
    expect(parseMoveReply('我认为应该下在这里。```json\n{"move": [3, 4]}\n```')).toEqual({ kind: 'move', row: 3, col: 4 })
  })

  it('accepts the draw reply', () => {
    expect(parseMoveReply('{"draw": true}')).toEqual({ kind: 'draw' })
  })

  it('passes through a model-reported error', () => {
    expect(parseMoveReply('{"error": "局面无法理解"}')).toEqual({ kind: 'error', message: '局面无法理解' })
  })

  it('rejects out-of-bounds coordinates', () => {
    const reply = parseMoveReply('{"move": [15, 0]}')
    expect(reply.kind).toBe('invalid')
    if (reply.kind === 'invalid') expect(reply.reason).toContain('越界')
    const negative = parseMoveReply('{"move": [-1, 0]}')
    expect(negative.kind).toBe('invalid')
    if (negative.kind === 'invalid') expect(negative.reason).toContain('越界')
  })

  it('rejects malformed payloads', () => {
    const expectations: [string, string][] = [
      ['no json here', 'JSON 对象'],
      ['{"move": [1]}', 'move'],
      ['{"move": [1.5, 2]}', 'move'],
      ['{"move": "7,8"}', 'move'],
      ['{not json}', '无法解析'],
      ['[1, 2]', 'JSON 对象'],
    ]
    for (const [text, reason] of expectations) {
      const reply = parseMoveReply(text)
      expect(reply.kind).toBe('invalid')
      if (reply.kind === 'invalid') expect(reply.reason).toContain(reason)
    }
  })
})

describe('validateMoveRequest', () => {
  it('accepts a well-formed request', () => {
    const board = emptyBoard()
    expect(validateMoveRequest({ provider: 'deepseek-official', model: 'deepseek-v4-flash', side: 'black', board }))
      .toEqual({ provider: 'deepseek-official', model: 'deepseek-v4-flash', side: 'black', board })
    expect(validateMoveRequest({ provider: 'p', model: 'm', side: 'white', board, system: '' }))
      .toMatchObject({ side: 'white', system: '' })
  })

  it('rejects non-object bodies', () => {
    expect(() => validateMoveRequest(null)).toThrow(/JSON 对象/)
    expect(() => validateMoveRequest([1])).toThrow(/JSON 对象/)
  })

  it('rejects missing or empty provider/model', () => {
    expect(() => validateMoveRequest({ model: 'm', side: 'black', board: emptyBoard() })).toThrow(/provider/)
    expect(() => validateMoveRequest({ provider: '', model: 'm', side: 'black', board: emptyBoard() })).toThrow(/provider/)
    expect(() => validateMoveRequest({ provider: 'p', side: 'black', board: emptyBoard() })).toThrow(/model/)
  })

  it('rejects invalid sides', () => {
    expect(() => validateMoveRequest({ provider: 'p', model: 'm', side: 'grey', board: emptyBoard() })).toThrow(/side/)
  })

  it('accepts any model-native effort id', () => {
    const board = emptyBoard()
    // The host owns the vocabulary; validation only checks the shape.
    expect(validateMoveRequest({ provider: 'p', model: 'm', side: 'black', board, thinking: 'ultra' }))
      .toMatchObject({ thinking: 'ultra' })
    expect(validateMoveRequest({ provider: 'p', model: 'm', side: 'black', board }))
      .not.toHaveProperty('thinking')
  })

  it('rejects malformed effort ids', () => {
    expect(() => validateMoveRequest({ provider: 'p', model: 'm', side: 'black', board: emptyBoard(), thinking: '' }))
      .toThrow(/thinking/)
    expect(() => validateMoveRequest({ provider: 'p', model: 'm', side: 'black', board: emptyBoard(), thinking: 3 }))
      .toThrow(/thinking/)
    expect(() => validateMoveRequest({ provider: 'p', model: 'm', side: 'black', board: emptyBoard(), thinking: 'x'.repeat(65) }))
      .toThrow(/thinking/)
  })

  it('accepts per-request timeout and token overrides', () => {
    const board = emptyBoard()
    expect(validateMoveRequest({ provider: 'p', model: 'm', side: 'black', board, moveTimeoutMs: 45_000, maxMoveOutputTokens: 2048 }))
      .toMatchObject({ moveTimeoutMs: 45_000, maxMoveOutputTokens: 2048 })
    expect(validateMoveRequest({ provider: 'p', model: 'm', side: 'black', board }))
      .not.toHaveProperty('moveTimeoutMs')
  })

  it('rejects invalid timeout and token overrides', () => {
    expect(() => validateMoveRequest({ provider: 'p', model: 'm', side: 'black', board: emptyBoard(), moveTimeoutMs: 999 }))
      .toThrow(/moveTimeoutMs/)
    expect(() => validateMoveRequest({ provider: 'p', model: 'm', side: 'black', board: emptyBoard(), moveTimeoutMs: 1.5 }))
      .toThrow(/moveTimeoutMs/)
    expect(() => validateMoveRequest({ provider: 'p', model: 'm', side: 'black', board: emptyBoard(), maxMoveOutputTokens: 7 }))
      .toThrow(/maxMoveOutputTokens/)
    expect(() => validateMoveRequest({ provider: 'p', model: 'm', side: 'black', board: emptyBoard(), maxMoveOutputTokens: 'many' }))
      .toThrow(/maxMoveOutputTokens/)
  })

  it('rejects malformed boards', () => {
    expect(() => validateMoveRequest({ provider: 'p', model: 'm', side: 'black', board: [] })).toThrow(/board/)
    const short = emptyBoard().slice(0, 100)
    expect(() => validateMoveRequest({ provider: 'p', model: 'm', side: 'black', board: short })).toThrow(/board/)
    const bad = emptyBoard()
    bad[0] = 9
    expect(() => validateMoveRequest({ provider: 'p', model: 'm', side: 'black', board: bad })).toThrow(/board/)
  })

  it('rejects non-string system prompts', () => {
    expect(() => validateMoveRequest({ provider: 'p', model: 'm', side: 'black', board: emptyBoard(), system: 3 }))
      .toThrow(/system/)
  })

  it('accepts optional boolean threatHint and rejects non-booleans', () => {
    const board = emptyBoard()
    expect(validateMoveRequest({ provider: 'p', model: 'm', side: 'black', board, threatHint: false }))
      .toMatchObject({ threatHint: false })
    expect(validateMoveRequest({ provider: 'p', model: 'm', side: 'black', board, threatHint: true }))
      .toMatchObject({ threatHint: true })
    expect(validateMoveRequest({ provider: 'p', model: 'm', side: 'black', board }))
      .not.toHaveProperty('threatHint')
    expect(() => validateMoveRequest({ provider: 'p', model: 'm', side: 'black', board, threatHint: 'yes' }))
      .toThrow(/threatHint/)
  })
})

describe('buildMoveUserMessage', () => {
  it('frames side, labeled board, and turn for the model', () => {
    const request = { provider: 'p', model: 'm', side: 'black' as const, board: emptyBoard() }
    const message = buildMoveUserMessage(request, undefined, undefined)
    expect(message.role).toBe('user')
    const text = (message.content[0] as { type: 'text'; text: string }).text
    expect(text).toContain('你执黑方')
    expect(text).toContain('  000000000011111')
    expect(text).toContain('  012345678901234')
    expect(text).toContain(' 0' + '·'.repeat(BOARD_SIZE))
    expect(text).toContain('轮到你（黑方）落子')
  })

  it('appends the ranked options when the board has threats', () => {
    const board = emptyBoard()
    board[7 * BOARD_SIZE + 5] = WHITE
    board[7 * BOARD_SIZE + 6] = WHITE
    board[7 * BOARD_SIZE + 8] = WHITE
    const message = buildMoveUserMessage(
      { provider: 'p', model: 'm', side: 'black', board }, undefined, undefined,
    )
    const text = (message.content[0] as { type: 'text'; text: string }).text
    expect(text).toContain('# 候选选项')
    expect(text).toContain('(7,7) —— 封堵白活三')
  })

  it('omits the option list when the board has no tactical point', () => {
    const message = buildMoveUserMessage(
      { provider: 'p', model: 'm', side: 'black', board: emptyBoard() }, undefined, undefined,
    )
    const text = (message.content[0] as { type: 'text'; text: string }).text
    expect(text).not.toContain('# 候选选项')
  })

  it('omits threat hints and candidate options when threatHint is false', () => {
    const board = emptyBoard()
    board[7 * BOARD_SIZE + 5] = WHITE
    board[7 * BOARD_SIZE + 6] = WHITE
    board[7 * BOARD_SIZE + 8] = WHITE
    const message = buildMoveUserMessage(
      { provider: 'p', model: 'm', side: 'black', board, threatHint: false }, undefined, undefined,
    )
    const text = (message.content[0] as { type: 'text'; text: string }).text
    expect(text).toContain('你执黑方')
    expect(text).not.toContain('# 威胁提示')
    expect(text).not.toContain('# 候选选项')
    expect(text).not.toContain('封堵白活三')
  })

  it('appends corrective feedback on a retry', () => {
    const request = { provider: 'p', model: 'm', side: 'white' as const, board: emptyBoard() }
    const message = buildMoveUserMessage(request, '{"move": [99, 0]}', '落子坐标越界：[99, 0]')
    const text = (message.content[0] as { type: 'text'; text: string }).text
    expect(text).toContain('你上一次的返回不合法（落子坐标越界：[99, 0]）')
    expect(text).toContain('{"move": [99, 0]}')
  })
})

describe('default system prompt', () => {
  it('keeps a compact threat-first instruction set with the strict return format', () => {
    expect(DEFAULT_SYSTEM_PROMPT).toContain('无禁手')
    expect(DEFAULT_SYSTEM_PROMPT).toContain('活三')
    expect(DEFAULT_SYSTEM_PROMPT).toContain('冲四')
    expect(DEFAULT_SYSTEM_PROMPT).toContain('活四')
    expect(DEFAULT_SYSTEM_PROMPT).toContain('双活三')
    expect(DEFAULT_SYSTEM_PROMPT).toContain('四三')
    expect(DEFAULT_SYSTEM_PROMPT).toContain('双防')
    expect(DEFAULT_SYSTEM_PROMPT).toContain('威胁提示')
    expect(DEFAULT_SYSTEM_PROMPT).toContain('天元')
    expect(DEFAULT_SYSTEM_PROMPT).toContain('{"move": [row, col]}')
    expect(DEFAULT_SYSTEM_PROMPT).toContain('{"draw": true}')
    expect(DEFAULT_SYSTEM_PROMPT).toContain('{"error"')
    expect(DEFAULT_SYSTEM_PROMPT).toContain('只输出一行 JSON')
    // The hard per-move budget is part of the contract the model is told
    // about, and it is derived from src/limits.ts rather than restated here.
    expect(DEFAULT_SYSTEM_PROMPT).toContain(`${MOVE_TIMEOUT_SECONDS} 秒`)
    expect(DEFAULT_SYSTEM_PROMPT).toContain(`最多评估 ${MAX_CANDIDATES} 个点`)
    expect(MOVE_TIMEOUT_MS).toBe(30_000)
    expect(MAX_MOVE_OUTPUT_TOKENS).toBe(2_048)
    // Compactness is a feature: the board text and the model's own thinking
    // dominate a move request, so the prompt must stay well under the old
    // example-laden text (~5300 chars).
    expect(DEFAULT_SYSTEM_PROMPT.length).toBeLessThan(2400)
  })
})

describe('fastestEffort', () => {
  it('prefers off, then the least declared effort, then none', () => {
    expect(fastestEffort([{ id: 'off' }, { id: 'high' }])).toBe('off')
    expect(fastestEffort([{ id: 'low' }, { id: 'high' }, { id: 'max' }])).toBe('low')
    expect(fastestEffort([])).toBeUndefined()
  })
})

describe('route constants', () => {
  it('keeps the route prefix stable for the browser half', () => {
    expect(GOMOKU_PATH).toBe('/plugins/gomoku')
  })
})

describe('isRetryableMoveFailure', () => {
  it('treats the harness transient failure codes as retryable', () => {
    for (const code of ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT']) {
      const error = new Error('boom') as Error & { code?: string }
      error.code = code
      expect(isRetryableMoveFailure(error)).toBe(true)
    }
  })

  it('treats fatal, unknown, and codeless failures as non-retryable', () => {
    for (const code of ['AUTH', 'ABORTED', 'STREAM_CLOSED', 'NO_ADAPTER', 'INVALID_REQUEST', 'UNKNOWN']) {
      const error = new Error('boom') as Error & { code?: string }
      error.code = code
      expect(isRetryableMoveFailure(error)).toBe(false)
    }
    expect(isRetryableMoveFailure(new Error('no code'))).toBe(false)
    expect(isRetryableMoveFailure(null)).toBe(false)
    expect(isRetryableMoveFailure('string')).toBe(false)
  })
})