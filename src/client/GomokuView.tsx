/**
 * The gomoku Better Sidebar page: the board, Black/White AI roster, game-start
 * controls, and per-side local threat-hint switches. Model selection, thinking
 * levels and prompts live in the plugin's settings page (Settings → Gomoku),
 * so the sidebar stays focused on play.
 *
 * The game state lives in the module-level store (see store.ts), so switching
 * tabs or collapsing the sidebar never resets a game or interrupts an
 * in-flight AI move.
 */
import { memo, useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { TabComponentProps } from 'dsh-better-sidebar'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the standard `useTheme` prop declaration.
import type { ThemeSnapshot } from '@deepseek-ai/dsh-client-ui-theme/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { type GomokuT } from './i18n.ts'
import { type GomokuKey } from './locales.ts'
import {
  BLACK, BOARD_SIZE, EMPTY, TENGEN, WHITE,
  type Cell, type GameMode,
} from './game.ts'
import {
  changeMode, getSnapshot, loadModels, newGame, placeStone, resolveSideDisplay,
  retryMove, subscribe, togglePause, toggleThreatHint,
  type GameState, type SettingsState, type SideDisplayInfo,
} from './store.ts'
import css from './Gomoku.module.css'

/** The board page's full component props: the sidebar tab seat, translator and theme hook. */
export type GomokuViewProps = TabComponentProps & { t: GomokuT; useTheme: SnapshotSelectorHook<ThemeSnapshot> }

/** The tab's + menu and settings-nav icon: a small four-stone grid. */
export function gomokuIcon(size = 16) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill="none">
      <rect x="1.25" y="1.25" width="13.5" height="13.5" rx="2.5" stroke="currentColor" strokeWidth="1.1" />
      <path d="M5.5 1.5v13M10.5 1.5v13M1.5 5.5h13M1.5 10.5h13" stroke="currentColor" strokeWidth="0.8" opacity="0.55" />
      <circle cx="5.5" cy="5.5" r="1.55" fill="currentColor" />
      <circle cx="10.5" cy="10.5" r="1.55" fill="currentColor" opacity="0.55" />
    </svg>
  )
}

const MODES: readonly { value: GameMode; key: GomokuKey }[] = [
  { value: 'black', key: 'mode.black' },
  { value: 'white', key: 'mode.white' },
  { value: 'both', key: 'mode.both' },
]

/**
 * The five star points of a 15×15 board (row-major indices): the four corner
 * hoshi plus tengen. Drawn while the intersection is still empty.
 */
const HOSHI: ReadonlySet<number> = new Set([
  3 * BOARD_SIZE + 3, 3 * BOARD_SIZE + 11,
  11 * BOARD_SIZE + 3, 11 * BOARD_SIZE + 11,
  TENGEN.row * BOARD_SIZE + TENGEN.col,
])

/** The status line copy for the current game. */
function statusCopy(game: GameState, t: GomokuT): { text: string; error: boolean } {
  if (game.winner === BLACK) return { text: t('status.win.black'), error: false }
  if (game.winner === WHITE) return { text: t('status.win.white'), error: false }
  if (game.draw) return { text: t('status.draw'), error: false }
  if (game.paused) return { text: t('status.paused'), error: false }
  if (game.thinking) return { text: t('status.thinking'), error: false }
  const last = game.log[game.log.length - 1]
  if (last?.interrupted === true) return { text: t('status.interrupted'), error: true }
  if (last?.error !== undefined) return { text: t('status.error', { message: last.error }), error: true }
  return {
    text: game.turn === BLACK ? t('status.turn.black') : t('status.turn.white'),
    error: false,
  }
}

/** Visual status shared by the board header in every model mode. */
function statusDotClass(game: GameState, error: boolean, settled: boolean): string {
  if (settled) {
    if (game.winner === BLACK) return css.dotBlack
    return game.winner === WHITE ? css.dotWhite : css.dotNeutral
  }
  if (error) return css.dotError
  if (game.paused || game.thinking) return css.dotAmber + ' ' + css.dotPulse
  return game.turn === BLACK ? css.dotBlack : css.dotWhite
}

/**
 * Isolated status text with a live 1-second elapsed timer while AI thinks.
 * Keeping the ticker inside this leaf component prevents the 225 board cells
 * from re-rendering every second during AI thinking.
 */
function StatusLabel({
  thinking, thinkingSince, baseText, error, t,
}: {
  thinking: boolean
  thinkingSince: number | undefined
  baseText: string
  error: boolean
  t: GomokuT
}) {
  const [thinkSeconds, setThinkSeconds] = useState(0)
  useEffect(() => {
    if (!thinking || thinkingSince === undefined) {
      setThinkSeconds(0)
      return
    }
    const read = (): void => { setThinkSeconds(Math.max(0, Math.floor((Date.now() - thinkingSince) / 1000))) }
    read()
    const timer = window.setInterval(read, 1000)
    return () => { window.clearInterval(timer) }
  }, [thinking, thinkingSince])

  const text = thinking && thinkSeconds > 0
    ? t('status.thinking.elapsed', { s: thinkSeconds })
    : baseText
  return <div className={css.status + (error ? ' ' + css.statusError : '')}>{text}</div>
}

/** Keep mode guidance separate from the board itself. */
function BoardHint({ paused, opening, mode, t }: {
  paused: boolean
  opening: boolean
  mode: GameMode
  t: GomokuT
}) {
  const hints: Record<GameMode, GomokuKey> = {
    black: 'status.side.hint', white: 'status.side.hint.white', both: 'status.side.hint.both',
  }
  return <div className={css.hint}>
    {t(paused ? 'status.paused.hint' : hints[mode])}
    {opening && (' · ' + t('rule.first.tengen'))}
  </div>
}

/** Format one side's AI model fallback label when no model is selected. */
function modelFallbackText(info: SideDisplayInfo, t: GomokuT): string {
  return info.loading ? t('players.ai.loading') : t('players.ai.unset')
}

/** One side's player badge showing Black/White stone, Human/AI role, and configured AI. */
function PlayerCard({
  info, active, t,
}: {
  info: SideDisplayInfo
  active: boolean
  t: GomokuT
}) {
  const isBlack = info.side === 'black'
  const sideLabel = t(isBlack ? 'players.black' : 'players.white')
  const roleLabel = t(info.isHuman ? 'players.role.human' : 'players.role.ai')
  const configuredModel = info.modelName ?? modelFallbackText(info, t)
  const primaryText = info.isHuman ? t('players.human') : configuredModel
  const secondaryText = info.isHuman
    ? t('players.configured.ai', { model: configuredModel })
    : (info.providerName ?? '')
  const fullTitle = info.modelName !== undefined && info.providerName !== undefined
    ? `${sideLabel} · ${info.providerName} / ${info.modelName}`
    : `${sideLabel} · ${configuredModel}`

  return (
    <div
      className={css.playerCard + (active ? ' ' + css.playerCardActive : '')}
      title={fullTitle}
    >
      <div className={css.playerCardHead}>
        <span className={css.titleStone + ' ' + (isBlack ? css.titleStoneBlack : css.titleStoneWhite)} aria-hidden="true" />
        <span className={css.playerSide}>{sideLabel}</span>
        <span className={css.playerRole + (info.isHuman ? ' ' + css.playerRoleHuman : '')}>{roleLabel}</span>
      </div>
      <div className={css.playerPrimary}>{primaryText}</div>
      {secondaryText !== '' && <div className={css.playerSecondary}>{secondaryText}</div>}
    </div>
  )
}

/** Compact two-column roster displaying Black's and White's configured AI / Human status. */
function PlayersStrip({
  settings, turn, settled, t,
}: {
  settings: SettingsState
  turn: Cell
  settled: boolean
  t: GomokuT
}) {
  const black = resolveSideDisplay(settings, 'black')
  const white = resolveSideDisplay(settings, 'white')
  return (
    <div className={css.playersRow} role="group" aria-label={t('players.aria')}>
      <PlayerCard info={black} active={!settled && turn === BLACK} t={t} />
      <PlayerCard info={white} active={!settled && turn === WHITE} t={t} />
    </div>
  )
}

/** Per-side toggle switches below the playing controls for the local threat-hint service. */
function ThreatHintBar({
  blackEnabled, whiteEnabled, t,
}: {
  blackEnabled: boolean
  whiteEnabled: boolean
  t: GomokuT
}) {
  return (
    <div className={css.threatBar}>
      <div className={css.threatHeader}>
        <span className={css.threatTitle}>{t('threat.section')}</span>
        <span className={css.threatDesc}>{t('threat.desc')}</span>
      </div>
      <div className={css.threatSwitches}>
        <button
          type="button"
          role="switch"
          aria-checked={blackEnabled}
          aria-label={t('threat.toggle.aria.black')}
          className={css.threatSwitch + (blackEnabled ? ' ' + css.threatSwitchOn : '')}
          onClick={() => toggleThreatHint('black')}
        >
          <span className={css.titleStone + ' ' + css.titleStoneBlack} aria-hidden="true" />
          <span className={css.threatSwitchLabel}>{t('threat.black')}</span>
          <span className={css.switchTrack + (blackEnabled ? ' ' + css.switchTrackOn : '')} aria-hidden="true">
            <span className={css.switchThumb} />
          </span>
          <span className={css.threatSwitchState}>{t(blackEnabled ? 'threat.on' : 'threat.off')}</span>
        </button>
        <button
          type="button"
          role="switch"
          aria-checked={whiteEnabled}
          aria-label={t('threat.toggle.aria.white')}
          className={css.threatSwitch + (whiteEnabled ? ' ' + css.threatSwitchOn : '')}
          onClick={() => toggleThreatHint('white')}
        >
          <span className={css.titleStone + ' ' + css.titleStoneWhite} aria-hidden="true" />
          <span className={css.threatSwitchLabel}>{t('threat.white')}</span>
          <span className={css.switchTrack + (whiteEnabled ? ' ' + css.switchTrackOn : '')} aria-hidden="true">
            <span className={css.switchThumb} />
          </span>
          <span className={css.threatSwitchState}>{t(whiteEnabled ? 'threat.on' : 'threat.off')}</span>
        </button>
      </div>
    </div>
  )
}

/** One intersection: clickable when it is the human's turn. Memoized to avoid 225-cell re-renders. */
const CellButton = memo(function CellButton({
  row, col, cell, last, playable, preview, onClick, onHover, onLeave,
}: {
  row: number
  col: number
  cell: Cell
  last: boolean
  playable: boolean
  /** The stone color shown as a ghost on hover (the side about to move). */
  preview: Cell
  onClick: (row: number, col: number) => void
  /** Show the styled coordinate chip for this intersection. */
  onHover: (row: number, col: number) => void
  onLeave: () => void
}) {
  const index = row * BOARD_SIZE + col
  return (
    // The wrapper owns hover/focus because a disabled button still needs its
    // coordinate chip while a game is thinking or settled.
    <span
      className={css.cellSlot}
      onMouseEnter={() => onHover(row, col)}
      onMouseLeave={onLeave}
      onFocus={() => onHover(row, col)}
      onBlur={onLeave}
    >
      <button
        type="button"
        className={css.cell}
        disabled={!playable}
        aria-label={row + ',' + col}
        onClick={() => onClick(row, col)}
      >
        {cell !== EMPTY && <span className={css.stone + ' ' + (cell === BLACK ? css.stoneBlack : css.stoneWhite) + (last ? ' ' + css.lastMove : '')} />}
        {cell === EMPTY && playable && preview !== EMPTY && <span className={css.stone + ' ' + (preview === BLACK ? css.stoneBlack : css.stoneWhite) + ' ' + css.preview} />}
        {cell === EMPTY && HOSHI.has(index) && <span className={css.hoshi} />}
      </button>
    </span>
  )
})

/**
 * Position the coordinate chip above the hovered intersection, kept inside
 * the board's left/right edges (and below the top rows so it never leaves
 * the board surface).
 */
function coordTipStyle(row: number, col: number): { left: string; top: string; transform: string } {
  const cell = 100 / BOARD_SIZE
  const below = row < 2
  const top = below ? (row + 1) * cell : row * cell
  const translateY = below ? '8px' : 'calc(-100% - 8px)'
  let left = (col + 0.5) * cell
  let translateX = '-50%'
  if (col <= 1) {
    left = col * cell
    translateX = '0'
  } else if (col >= BOARD_SIZE - 2) {
    left = (col + 1) * cell
    translateX = '-100%'
  }
  return { left: left + '%', top: top + '%', transform: 'translate(' + translateX + ', ' + translateY + ')' }
}

/** The gomoku sidebar page body: status, Black/White AI roster, board, controls, and threat-hint toggles. */
export function GomokuView({ ctx, t, useTheme }: GomokuViewProps) {
  // Follow a live language switch; `t` reads the active locale at call time.
  useSyncExternalStore(
    (onChange) => ctx.locale.subscribe(onChange),
    () => ctx.locale.getSnapshot(),
    () => ctx.locale.getSnapshot(),
  )
  const { game, settings } = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  // The intersection under the pointer/focus, for the coordinate chip.
  const [hovered, setHovered] = useState<{ row: number; col: number } | null>(null)
  // Follow the framework theme hook so native bits of the page (scrollbars,
  // focus carets) follow the same palette.
  const scheme = useTheme(snapshot => snapshot.active.colorScheme)

  // The catalog is needed the moment a game starts; the settings page also
  // calls this (idempotent once loaded).
  useEffect(() => { loadModels() }, [])

  const handleHover = useCallback((row: number, col: number) => {
    setHovered(prev => (prev !== null && prev.row === row && prev.col === col ? prev : { row, col }))
  }, [])
  const handleLeave = useCallback(() => { setHovered(null) }, [])

  const status = statusCopy(game, t)
  const settled = game.winner !== EMPTY || game.draw
  const humanTurn = (settings.mode === 'black' && game.turn === BLACK)
    || (settings.mode === 'white' && game.turn === WHITE)
  const opening = game.moveCount === 0
  const playable = !settled && !game.thinking && (game.paused || humanTurn)
  const preview = playable ? game.turn : EMPTY
  // A failed AI move leaves the game waiting on that side; offer a retry
  // (the store ignores it when it is the human's turn or a request is live).
  // While paused the human owns the board, so no retry is offered.
  const retryableError = status.error && !settled && !game.thinking && !game.paused
  const statusDot = statusDotClass(game, status.error, settled)

  return (
    <div
      className={css.view}
      data-dsh-gomoku-theme={scheme}
      style={{ colorScheme: scheme }}
    >
      <div className={css.statusRow}>
        <span className={css.statusDot + ' ' + statusDot} aria-hidden="true" />
        <StatusLabel
          thinking={game.thinking}
          thinkingSince={game.thinkingSince}
          baseText={status.text}
          error={status.error}
          t={t}
        />
        {retryableError && (
          <button type="button" className={css.retry} onClick={retryMove}>{t('status.retry')}</button>
        )}
      </div>

      <BoardHint paused={game.paused} opening={opening} mode={settings.mode} t={t} />

      <PlayersStrip settings={settings} turn={game.turn} settled={settled} t={t} />

      <div className={css.board} role="grid" aria-label={t('tab.label')}>
        {game.board.map((cell, index) => {
          const row = (index / BOARD_SIZE) | 0
          const col = index % BOARD_SIZE
          const last = game.lastMove !== null && game.lastMove.row === row && game.lastMove.col === col
          return (
            <CellButton
              key={index}
              row={row}
              col={col}
              cell={cell}
              last={last}
              playable={playable}
              preview={preview}
              onClick={placeStone}
              onHover={handleHover}
              onLeave={handleLeave}
            />
          )
        })}
        {hovered !== null && (
          <div className={css.coordTip} style={coordTipStyle(hovered.row, hovered.col)} aria-hidden="true">
            {t('board.coord', { row: hovered.row, col: hovered.col })}
          </div>
        )}
      </div>

      {/* Below the board: the mode selector, new-game / pause actions, and
          local threat-hint toggles for Black and White. */}
      <div className={css.bottomBar}>
        <div className={css.modeRow}>
          <span className={css.label}>{t('panel.mode')}</span>
          <div className={css.segmented} role="group" aria-label={t('panel.mode')}>
            {MODES.map(mode => (
              <button
                key={mode.value}
                type="button"
                className={css.segButton + (settings.mode === mode.value ? ' ' + css.segActive : '')}
                onClick={() => changeMode(mode.value)}
              >
                {t(mode.key)}
              </button>
            ))}
          </div>
        </div>
        <div className={css.actionRow}>
          <button
            type="button"
            className={css.action}
            onClick={() => newGame()}
            aria-label={t('panel.newGame')}
          >
            <svg className={css.actionIcon} viewBox="0 0 16 16" aria-hidden="true">
              <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              <path d="M13.7 1.9v3.2h-3.2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>{t('panel.newGame')}</span>
          </button>
          <button
            type="button"
            className={css.action + (game.paused ? ' ' + css.actionPaused : '')}
            disabled={settled}
            onClick={togglePause}
            aria-label={game.paused ? t('panel.resume') : t('panel.pause')}
          >
            <svg className={css.actionIcon} viewBox="0 0 16 16" aria-hidden="true">
              {game.paused ? (
                <path d="M5.2 3.4l7 4.6-7 4.6z" fill="currentColor" />
              ) : (
                <path d="M5.5 3.5v9M10.5 3.5v9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              )}
            </svg>
            <span>{game.paused ? t('panel.resume') : t('panel.pause')}</span>
          </button>
        </div>

        <ThreatHintBar
          blackEnabled={settings.blackThreatHint}
          whiteEnabled={settings.whiteThreatHint}
          t={t}
        />

        <div className={css.settingsHint}>{t('board.settings.hint')}</div>
      </div>
    </div>
  )
}
