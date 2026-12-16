import type { TabComponentProps } from 'dsh-better-sidebar';
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { ThemeSnapshot } from '@deepseek-ai/dsh-client-ui-theme/client';
import { type GomokuT } from './i18n.ts';
/** The board page's full component props: the sidebar tab seat, translator and theme hook. */
export type GomokuViewProps = TabComponentProps & {
    t: GomokuT;
    useTheme: SnapshotSelectorHook<ThemeSnapshot>;
};
/** The tab's + menu and settings-nav icon: a small four-stone grid. */
export declare function gomokuIcon(size?: number): import("react").JSX.Element;
/** The gomoku sidebar page body: status, Black/White AI roster, board, controls, and threat-hint toggles. */
export declare function GomokuView({ ctx, t, useTheme }: GomokuViewProps): import("react").JSX.Element;
