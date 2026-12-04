import type { ShellIconName } from './ShellIcons';
import type { ShellLayout } from './dock/dockRules';

export type SettingsTab = 'account' | 'appearance' | 'files' | 'learning' | 'shortcuts' | 'peripherals' | 'own' | 'about';

type TabLabel = 'settingsTabAccount' | 'settingsTabAppearance' | 'settingsTabFiles' | 'settingsTabLearning' | 'settingsTabShortcuts' | 'settingsTabPeripherals' | 'settingsTabOwn' | 'settingsTabAbout';
type TabNote = 'settingsTabAccountNote' | 'settingsTabAppearanceNote' | 'settingsTabFilesNote' | 'settingsTabLearningNote' | 'settingsTabShortcutsNote' | 'settingsTabPeripheralsNote' | 'settingsTabOwnNote' | 'settingsTabAboutNote';

const TABS: readonly { tab: SettingsTab; icon: ShellIconName; label: TabLabel; note: TabNote }[] = [
  { tab: 'account', icon: 'account', label: 'settingsTabAccount', note: 'settingsTabAccountNote' },
  { tab: 'appearance', icon: 'appearance', label: 'settingsTabAppearance', note: 'settingsTabAppearanceNote' },
  { tab: 'files', icon: 'folder', label: 'settingsTabFiles', note: 'settingsTabFilesNote' },
  { tab: 'learning', icon: 'autoCorrect', label: 'settingsTabLearning', note: 'settingsTabLearningNote' },
  { tab: 'shortcuts', icon: 'keyboard', label: 'settingsTabShortcuts', note: 'settingsTabShortcutsNote' },
  { tab: 'peripherals', icon: 'devices', label: 'settingsTabPeripherals', note: 'settingsTabPeripheralsNote' },
  { tab: 'own', icon: 'plug', label: 'settingsTabOwn', note: 'settingsTabOwnNote' },
  { tab: 'about', icon: 'account', label: 'settingsTabAbout', note: 'settingsTabAboutNote' },
];

/** Which tab holds a section, for "open Settings at…" (the account menu's Language and About, the cloud offer card). */
export const SECTION_TAB: Readonly<Record<string, SettingsTab>> = {
  'v3-set-account': 'account',
  'v3-set-learning': 'learning', 'v3-set-style': 'learning', 'v3-set-autocorrect': 'learning',
  'v3-set-about': 'about', 'v3-set-build': 'about',
  'v3-set-appearance': 'appearance', 'v3-set-overlay': 'appearance', 'v3-set-language': 'appearance', 'v3-set-layout': 'appearance',
  'v3-set-shortcuts': 'shortcuts',
  'v3-set-gestures': 'peripherals', 'v3-set-controls': 'peripherals', 'v3-set-tether': 'peripherals',
  'v3-set-own-ai': 'own', 'v3-set-packs': 'own',
  'v3-set-cloud': 'files', 'v3-set-drives': 'files',
  'v3-set-copy-to': 'files', 'v3-set-combine': 'files', 'v3-set-prewarm': 'files', 'v3-set-place-names': 'files',
};

/** The tabs this device shows, in order (owner's table "What goes in each tab, and who sees it"). */
export function settingsTabsFor(_: {
  layout: ShellLayout; keyboard: boolean;
  asked: SettingsTab | null;
}): SettingsTab[] {
  // Shortcuts is always listed (rule 2: nothing disappears silently); without a keyboard its page says "Needs a keyboard".
  return TABS.map(({ tab }) => tab);
}

export const tabWords = (which: SettingsTab) => TABS.find((one) => one.tab === which) ?? TABS[0];
