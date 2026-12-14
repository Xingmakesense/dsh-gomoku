import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client';
/** Props of the settings page: the framework seat, translated locale and settings close. */
export type GomokuSettingsProps = PropsRuntime<'settings.section'> & PropsLocale<'gomoku'>;
/** The settings page body. */
export declare function GomokuSettings({ t, useTheme }: GomokuSettingsProps): import("react").JSX.Element;
