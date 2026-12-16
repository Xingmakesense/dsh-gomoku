import { EMPTY, type Board, type Cell, type GameMode, type GomokuSide, type Thinking } from './game.ts';
/** One entry in the per-move reasoning log. */
export interface ReasoningEntry {
    /** Move number (1-based). */
    n: number;
    /** The side the AI played. */
    side: 'black' | 'white';
    /** The chosen intersection as "r,c", or null when the move failed. */
    move: string | null;
    /** The model's reasoning text for this attempt. */
    reasoning: string;
    /** The failure message when this attempt did not produce a move. */
    error?: string;
    /** True when the request was cut off (aborted/timed out) mid-thought. */
    interrupted?: boolean;
    /** Wall-clock time the node half spent on this attempt chain, in ms. */
    durationMs?: number;
    /** How many model attempts the node half needed (1 = first try landed). */
    attempts?: number;
    /** Provider-reported input tokens for the move. */
    inputTokens?: number;
    /** Provider-reported output tokens (thinking + visible) for the move. */
    outputTokens?: number;
    /** Provider-reported reasoning tokens, when the provider separates them. */
    reasoningTokens?: number;
}
/** The playable game state (board, turn, outcome, log). */
export interface GameState {
    board: Board;
    /** Whose turn it is (BLACK opens). */
    turn: Cell;
    /** The winning side, or EMPTY while the game runs. */
    winner: Cell | typeof EMPTY;
    /** True when the board is full with no winner. */
    draw: boolean;
    /** True while an AI move request is in flight. */
    thinking: boolean;
    /** When the in-flight request started (ms epoch); absent while idle. */
    thinkingSince?: number;
    /** True in manual-takeover (pause) mode: AI requests are cut off and the
     *  human plays both sides until the pause is released. */
    paused: boolean;
    /** The last played intersection (win-marker highlight). */
    lastMove: {
        row: number;
        col: number;
    } | null;
    /** The reasoning log, newest last. */
    log: ReasoningEntry[];
    /** Played stones so far (for log labels). */
    moveCount: number;
}
/** One provider group from the node half's model catalog. */
export interface ModelGroup {
    provider: string;
    displayName: string;
    models: {
        id: string;
        name: string;
    }[];
}
/** One side's model selection (provider route + model id). */
export interface SideModel {
    provider: string | undefined;
    model: string | undefined;
}
/** The user-adjustable settings, kept across tab switches. */
export interface SettingsState {
    /** Page-memory only; shared by both Jev selectors, never persisted. */
    jevApiKey: string;
    mode: GameMode;
    /** The model used when the AI plays black (white-side human games, both-mode). */
    blackModel: SideModel;
    /** The model used when the AI plays white (black-side human games, both-mode). */
    whiteModel: SideModel;
    /** Native reasoning effort when the AI plays black; undefined follows the model default. */
    blackThinking: Thinking | undefined;
    /** Native reasoning effort when the AI plays white; undefined follows the model default. */
    whiteThinking: Thinking | undefined;
    /** Fixed per-move deadline; not user-adjustable (see DEFAULT_MOVE_TIMEOUT_MS). */
    moveTimeoutMs: number;
    /** Fixed per-move output-token cap; not user-adjustable (see DEFAULT_MAX_MOVE_OUTPUT_TOKENS). */
    maxMoveOutputTokens: number;
    /** Black's custom system prompt; undefined uses the node half's default. */
    blackPrompt: string | undefined;
    /** White's custom system prompt; undefined uses the node half's default. */
    whitePrompt: string | undefined;
    /** Whether the local threat-hint service provides opponent-threat hints to Black AI. */
    blackThreatHint: boolean;
    /** Whether the local threat-hint service provides opponent-threat hints to White AI. */
    whiteThreatHint: boolean;
    groups: ModelGroup[];
    modelsError: string | undefined;
}
/** The fixed per-move deadline in milliseconds (not user-adjustable); derived from src/limits.ts. */
export declare const DEFAULT_MOVE_TIMEOUT_MS = 30000;
/** The fixed per-move output-token cap (not user-adjustable); derived from src/limits.ts. */
export declare const DEFAULT_MAX_MOVE_OUTPUT_TOKENS = 2048;
/** localStorage key of the persisted user settings (never the Jev key). */
export declare const SETTINGS_STORAGE_KEY = "dsh-gomoku:settings:v1";
/** The whole store snapshot the view subscribes to. */
export interface Snapshot {
    game: GameState;
    settings: SettingsState;
}
/** A fresh empty board. */
export declare function emptyBoard(): Board;
/** Abort any in-flight AI move request and clear pending timers on plugin unload. */
export declare function disposeStore(): void;
/** Subscribe to store changes (useSyncExternalStore's subscribe). */
export declare function subscribe(listener: () => void): () => void;
/** The current stable snapshot (useSyncExternalStore's getSnapshot). */
export declare function getSnapshot(): Snapshot;
/** Fetch the model catalog once; failures surface in settings.modelsError. */
export declare function loadModels(): void;
/** Start a new game in the given mode (or the current one), opening with AI when required. */
export declare function newGame(mode?: GameMode): void;
/** Switch the play mode and restart the game in it. */
export declare function changeMode(mode: GameMode): void;
/** Human click on an empty intersection. While paused the human may play
 * either side (turn order still alternates, no move-count limit); otherwise
 * only the human's own side accepts clicks. */
export declare function placeStone(row: number, col: number): void;
/**
 * Toggle manual-takeover (pause) mode. Pausing cuts off any in-flight AI
 * move (the board stays fully playable for both sides, and the interrupted
 * request's catch path only records a log entry — it can never touch the
 * board, because the pause commit already cleared the thinking flag).
 * Releasing the pause hands the turn back to the AI when it is the AI's side.
 */
export declare function togglePause(): void;
/** Apply one settings patch (model selection, thinking, overrides, prompt, threat hints). */
export declare function patchSettings(patch: Partial<SettingsState>): void;
/** Enable or disable the local threat-hint service for Black or White. */
export declare function setThreatHint(side: GomokuSide, enabled: boolean): void;
/** Toggle the local threat-hint service for Black or White. */
export declare function toggleThreatHint(side: GomokuSide): void;
/** Resolved display information for one side (Black or White) on the playing page. */
export interface SideDisplayInfo {
    side: GomokuSide;
    /** True when the human controls this side in the active mode. */
    isHuman: boolean;
    /** Display name of the configured AI model (from catalog or raw id), or undefined if unset. */
    modelName: string | undefined;
    /** Display name of the configured AI provider (from catalog or raw id), or undefined if unset. */
    providerName: string | undefined;
    /** True while the model catalog is still loading and no model is selected yet. */
    loading: boolean;
}
/**
 * Resolve how Black or White should be displayed on the playing page:
 * whether the side is Human or AI, plus the configured AI model and provider
 * names (updating immediately when settings or the model catalog change).
 */
export declare function resolveSideDisplay(settings: SettingsState, side: GomokuSide): SideDisplayInfo;
/**
 * Restore every user setting to its default (model/thinking/prompt/mode/threat hints/Jev
 * key) without touching the board or the loaded model catalog.
 */
export declare function resetSettings(): void;
/**
 * Retry the current move: re-run the AI move for the side whose last attempt
 * failed (the board is unchanged and it is that side's turn). A no-op while
 * the game is settled, a request is in flight, the game is paused (manual
 * play owns the board), or it is the human's turn (the human can simply
 * click the board).
 */
export declare function retryMove(): void;
/** Drop the current game's reasoning log (the board, settings and turn stay). */
export declare function clearLog(): void;
/** Hard cap on the in-page reasoning log: how many entries are kept. */
export declare const MAX_LOG_ENTRIES = 200;
/** Hard cap on the in-page reasoning log: how many reasoning characters are kept. */
export declare const MAX_LOG_CHARS = 262144;
/**
 * Trim a reasoning log to the newest entries that fit both caps. The log lives
 * in page memory rather than a file, but it grows with every move and the
 * settings page renders it, so it needs a ceiling all the same.
 * @param log - the log to trim, oldest first.
 * @returns a new array holding the newest entries inside both caps.
 */
export declare function trimLog(log: readonly ReasoningEntry[]): ReasoningEntry[];
