import type { ShellIconName } from './ShellIcons';
import type { ShellLayout } from './dock/dockRules';

export type SettingsTab = 'account' | 'appearance' | 'files' | 'autoCorrect' | 'shortcuts' | 'peripherals' | 'own';

type TabLabel = 'settingsTabAccount' | 'settingsTabAppearance' | 'settingsTabFiles' | 'settingsTabAutoCorrect' | 'settingsTabShortcuts' | 'settingsTabPeripherals' | 'settingsTabOwn';
type TabNote = 'settingsTabAccountNote' | 'settingsTabAppearanceNote' | 'settingsTabFilesNote' | 'settingsTabAutoCorrectNote' | 'settingsTabShortcutsNote' | 'settingsTabPeripheralsNote' | 'settingsTabOwnNote';

const TABS: readonly { tab: SettingsTab; icon: ShellIconName; label: TabLabel; note: TabNote }[] = [
  { tab: 'account', icon: 'account', label: 'settingsTabAccount', note: 'settingsTabAccountNote' },
  { tab: 'appearance', icon: 'appearance', label: 'settingsTabAppearance', note: 'settingsTabAppearanceNote' },
  { tab: 'files', icon: 'folder', label: 'settingsTabFiles', note: 'settingsTabFilesNote' },
  { tab: 'autoCorrect', icon: 'autoCorrect', label: 'settingsTabAutoCorrect', note: 'settingsTabAutoCorrectNote' },
  { tab: 'shortcuts', icon: 'keyboard', label: 'settingsTabShortcuts', note: 'settingsTabShortcutsNote' },
  { tab: 'peripherals', icon: 'devices', label: 'settingsTabPeripherals', note: 'settingsTabPeripheralsNote' },
  { tab: 'own', icon: 'plug', label: 'settingsTabOwn', note: 'settingsTabOwnNote' },
];

/** Which tab holds a section, for "open Settings at…" (the account menu's Language and About, the cloud offer card). */
export const SECTION_TAB: Readonly<Record<string, SettingsTab>> = {
  'v3-set-account': 'account', 'v3-set-learning': 'account', 'v3-set-cloud': 'account', 'v3-set-style': 'account',
  'v3-set-about': 'account', 'v3-set-build': 'account',
  'v3-set-appearance': 'appearance', 'v3-set-overlay': 'appearance', 'v3-set-language': 'appearance',
  'v3-set-shortcuts': 'shortcuts',
  'v3-set-gestures': 'peripherals', 'v3-set-controls': 'peripherals', 'v3-set-tether': 'peripherals',
  'v3-set-own-ai': 'own', 'v3-set-drives': 'own', 'v3-set-packs': 'own', 'v3-set-prewarm': 'own',
  'v3-set-copy-to': 'files',
};

/** The tabs this device shows, in order (owner's table "What goes in each tab, and who sees it"). */
export function settingsTabsFor({ layout, keyboard, autoCorrect, files = false, asked }: {
  layout: ShellLayout; keyboard: boolean; autoCorrect: boolean;
  /** Settings › Files (where originals and finished edits go): shown once its section is given. */
  files?: boolean;
  asked: SettingsTab | null;
}): SettingsTab[] {
  return TABS.map(({ tab }) => tab).filter((tab) => {
    if (tab === 'autoCorrect') return autoCorrect;
    if (tab === 'files') return files;
    if (tab === 'shortcuts') return layout === 'desktop' || layout === 'wide' || keyboard || asked === 'shortcuts';
    return true;
  });
}

export const tabWords = (which: SettingsTab) => TABS.find((one) => one.tab === which) ?? TABS[0];
