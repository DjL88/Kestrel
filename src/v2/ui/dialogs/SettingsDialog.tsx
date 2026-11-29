import GesturesSettings from './GesturesSettings';
import { LANGUAGES, type LanguageCode } from '../../../core/locale';
import ExportFormatsSettings from './ExportFormatsSettings';
import { chooseLanguage, language } from '../../../i18n/messages';
import { AiProviderSetup } from './AiProviderSetup';
import { StorageConnections } from './StorageConnections';
import BrowserStorageSection from './BrowserStorageSection';
import DiskPreviewSection from './DiskPreviewSection';
import { aiProviderControl, cacheCapControl } from '../../engineClient/realSettingsControls';
import CloudUsagePanel from '../panels/CloudUsagePanel';
import { calmViewOn, calmViewPatch } from '../../engineClient/uiSettings';
import React, { useRef, useState } from 'react';
import { restartSetup } from '../../../providers/quickSetupMemory';
import { requestSetupAgain } from '../../setupBridge';
import { useDialogFocus } from '../utils/dialogFocus';
import ReadingSettings from './ReadingSettings';
import HomeRegionSetting from './HomeRegionSetting';
import MarkingsReaderSetting from './MarkingsReaderSetting';
import { POLICY_PATHS, SiteLink } from '../../../components/SiteLink';
import type {
  AiProviderConfig,
  AssistMode,
  SettingsTabId,
  StorageConnector,
  WorkspaceSettings,
} from '../contract';
import { STRINGS } from '../strings';
import { readProfile, setSkipChosen, setSlideshowOff, skipChosen, slideshowOff } from '../../../providers/launchMemory';
import FlightModePicker from '../panels/FlightModePicker';
import { projectsText } from '../../../i18n/areas/projects';
import { previewText } from '../../../i18n/areas/preview';
import PreviewFeaturesSettings from './PreviewFeaturesSettings';
import ImportTimingsReadout from './ImportTimingsReadout';
import { readBuildInfo } from '../../../core/buildInfo';
import { ModelsSection } from '../panels/ModelsSection';

/** Settings → Build information (G10). Literal accesses, so Vite's build-time values replace them. */
const BUILD = readBuildInfo({
  VITE_KESTREL_BUILD_REVISION: import.meta.env.VITE_KESTREL_BUILD_REVISION,
  VITE_KESTREL_BUILD_FULL_REVISION: import.meta.env.VITE_KESTREL_BUILD_FULL_REVISION,
  VITE_KESTREL_BUILD_DIRTY: import.meta.env.VITE_KESTREL_BUILD_DIRTY,
  VITE_KESTREL_BUILD_TIMESTAMP: import.meta.env.VITE_KESTREL_BUILD_TIMESTAMP,
});
import { BrandIcon as OfficialMark, WorksWith } from '../../../components/BrandIcon';
import type { BrandIconId } from '../../../core/brandIcons';

/** Display genuine marks for named providers. Never replace an unlicensed/missing brand mark with an unrelated cloud icon. */
const AI_MARK: Partial<Record<AiProviderConfig['id'], BrandIconId>> = { gemini: 'gemini', claude: 'anthropic' };
const AI_NEUTRAL: Partial<Record<AiProviderConfig['id'], BrandIconName>> = { local: 'assist' };
import BrandIcon, { type BrandIconName } from '../icons/BrandIcon';

interface SettingsDialogProps {
  open: boolean;
  activeTab: SettingsTabId;
  accountPanel?: React.ReactNode;
  templates?: ReadonlyArray<{ id: string; name: string }>;
  onRenameTemplate?: (id: string, name: string) => void;
  onDeleteTemplate?: (id: string) => void;
  /** The Keyboard tab: key set, rebinding and clashes. */
  keyboardPanel?: React.ReactNode;
  /** Settings > Keyboard > Game controller: what each button does, shown once the switch is on. */
  gamepadPanel?: React.ReactNode;
  settings: WorkspaceSettings;
  /** The next-to-review feature is on (as for N and Shift+N): offer "the next photo still to review" after a decision. */
  nextToReviewAvailable?: boolean;
  /** The mode that is on now. It is chosen here and shown by the flag at the bottom of the tool rail. */
  assistMode: AssistMode;
  onSetAssistMode: (mode: AssistMode) => void;
  onClose: () => void;
  onSelectTab: (tab: SettingsTabId) => void;
  onUpdateSettings: (patch: Partial<WorkspaceSettings>) => void;
  onSignInStub: (provider: 'google' | 'apple' | 'email', email?: string) => void;
  onSignOutStub: () => void;
  onToggleAiProvider: (id: AiProviderConfig['id']) => void;
  onToggleStorageConnector: (id: StorageConnector['id']) => void;
  onEraseDeviceData: () => void;
  /** True on a Basic account: show the Hide Pro features choice. */
  proChoiceOffered?: boolean;
  /** This month's cloud usage from the control plane, when signed in. Wins over the sample workspace's figures. */
  cloudUsage?: import('../../../core/cloudPlan').CloudUsage;
  /** Buy a prepaid cloud top-up (useCloudTopUp). Absent: the top-up buttons stay off. */
  cloudConsent?: { read: () => 'unasked' | 'yes' | 'no'; set: (answer: 'yes' | 'no') => 'unasked' | 'yes' | 'no' };
  cloudTopUp?: { topUp: (pence: number) => void; busy: boolean; note: { text: string; good: boolean } | null };
}

const CALM_PARTS: Array<{ key: 'calmMotion' | 'calmBadges' | 'calmHints' | 'calmReadouts'; label: string; desc: string }> = [
  { key: 'calmMotion', label: STRINGS.settings.appearance.calmMotionLabel, desc: STRINGS.settings.appearance.calmMotionDesc },
  { key: 'calmBadges', label: STRINGS.settings.appearance.calmBadgesLabel, desc: STRINGS.settings.appearance.calmBadgesDesc },
  { key: 'calmHints', label: STRINGS.settings.appearance.calmHintsLabel, desc: STRINGS.settings.appearance.calmHintsDesc },
  { key: 'calmReadouts', label: STRINGS.settings.appearance.calmReadoutsLabel, desc: STRINGS.settings.appearance.calmReadoutsDesc },
];

const TABS: Array<{ id: SettingsTabId; label: string; icon: BrandIconName }> = [
  { id: 'appearance', label: STRINGS.settings.tabs.appearance, icon: 'palette' },
  { id: 'account', label: STRINGS.settings.tabs.account, icon: 'account' },
  { id: 'assistance', label: STRINGS.settings.tabs.assistance, icon: 'assist' },
  { id: 'aiProviders', label: STRINGS.settings.tabs.aiProviders, icon: 'cloud-assist' },
  { id: 'storage', label: STRINGS.settings.tabs.storage, icon: 'hard-drive' },
  { id: 'keyboard', label: STRINGS.settings.tabs.keyboard, icon: 'keyboard' },
  { id: 'previews', label: previewText.tab, icon: 'settings' },
  { id: 'gestures', label: STRINGS.settings.tabs.gestures, icon: 'zoom-direction' },
  { id: 'language', label: STRINGS.settings.tabs.language, icon: 'language' },
  { id: 'presets', label: STRINGS.overlays.templatesHeading, icon: 'grid' },
  { id: 'formats', label: STRINGS.settings.tabs.formats, icon: 'all-sizes' },
  { id: 'privacy', label: STRINGS.settings.tabs.privacy, icon: 'info' },
];

export default function SettingsDialog({
  open,
  activeTab,
  accountPanel,
  templates = [],
  onRenameTemplate,
  onDeleteTemplate,
  keyboardPanel,
  gamepadPanel,
  settings,
  nextToReviewAvailable = false,
  onClose,
  onSelectTab,
  onUpdateSettings,
  onSignInStub,
  onSignOutStub,
  onToggleAiProvider,
  onToggleStorageConnector,
  onEraseDeviceData,
  proChoiceOffered = false,
  cloudUsage,
  cloudTopUp,
  cloudConsent,
}: SettingsDialogProps) {
  const [eraseText, setEraseText] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [, refreshWelcomeSwitch] = useState(0);

  const panelRef = useRef<HTMLDivElement>(null);
  const onDialogKeyDown = useDialogFocus(open, panelRef, onClose);

  if (!open) return null;

  const handleEmailSignIn = (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    onSignInStub('email', email);
    setEmail('');
    setPassword('');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      onKeyDown={onDialogKeyDown}
      aria-labelledby="settings-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-scrim)] p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={panelRef} tabIndex={-1} className="flex h-[82vh] max-h-[680px] w-full max-w-3xl flex-col overflow-hidden rounded-[var(--radius-xl)] border border-[var(--border-default)] bg-[var(--bg-surface)] shadow-[var(--shadow-panel)]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-6 py-4">
          <h2 id="settings-dialog-title" className="text-base font-bold text-[var(--text-primary)]">
            {STRINGS.settings.heading}
          </h2>
          <button
            type="button"
            aria-label={STRINGS.settingsMore.closeSettings}
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <BrandIcon name="close" size={16} />
          </button>
        </div>

        {/* Tabbed body */}
        <div className="flex flex-1 flex-col overflow-hidden sm:flex-row">
          <nav
            role="tablist"
            aria-label={STRINGS.settingsMore.sections}
            className="flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-input)] p-2 sm:w-48 sm:flex-col sm:border-b-0 sm:border-r"
          >
            {TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onSelectTab(tab.id)}
                  className={`flex shrink-0 items-center gap-2.5 rounded-[var(--radius-sm)] px-3 py-2 text-left text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[var(--brand-accent-soft)] text-[var(--brand-accent)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <BrandIcon name={tab.icon} size={15} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex-1 overflow-y-auto inflight-scroll p-6">
            {/* 1. APPEARANCE */}
            {activeTab === 'appearance' && (
              <div className="space-y-6">
                <section className="space-y-2">
                  <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                    {STRINGS.settings.appearance.themeLabel}
                  </h3>
                  <div className="grid grid-cols-3 gap-2.5">
                    <button
                      type="button"
                      aria-pressed={settings.theme === 'auto'}
                      onClick={() => onUpdateSettings({ theme: 'auto' })}
                      className={`flex items-center gap-2.5 rounded-[var(--radius-md)] border p-3 text-left transition-colors ${
                        settings.theme === 'auto'
                          ? 'border-[var(--brand-accent)] bg-[var(--brand-accent-soft)] text-[var(--text-primary)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <BrandIcon name="clock" size={18} />
                      <span className="text-xs font-semibold">{STRINGS.settings.appearance.auto}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ theme: 'dark' })}
                      className={`flex items-center gap-2.5 rounded-[var(--radius-md)] border p-3 text-left transition-colors ${
                        settings.theme === 'dark'
                          ? 'border-[var(--brand-accent)] bg-[var(--brand-accent-soft)] text-[var(--text-primary)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <BrandIcon name="theme-dark" size={18} />
                      <span className="text-xs font-semibold">{STRINGS.settings.appearance.dark}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ theme: 'light' })}
                      className={`flex items-center gap-2.5 rounded-[var(--radius-md)] border p-3 text-left transition-colors ${
                        settings.theme === 'light'
                          ? 'border-[var(--brand-accent)] bg-[var(--brand-accent-soft)] text-[var(--text-primary)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <BrandIcon name="theme-light" size={18} />
                      <span className="text-xs font-semibold">{STRINGS.settings.appearance.light}</span>
                    </button>
                  </div>
                </section>

                {/* Text size, typeface and spacing: the device's display settings, shared with the previous app. */}
                <ReadingSettings />

                {/* Calm View (lives here, NOT in TopBar or Assistance): a preset, with each of its parts adjustable below. */}
                <section className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-input)] p-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h3 id="calm-view-title" className="text-xs font-semibold text-[var(--text-primary)]">
                        {STRINGS.settings.appearance.calmViewLabel}
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                        {STRINGS.settings.appearance.calmViewDesc}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={calmViewOn(settings)}
                      aria-labelledby="calm-view-title"
                      onClick={() => onUpdateSettings(calmViewPatch(!calmViewOn(settings)))}
                      className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                        calmViewOn(settings)
                          ? 'bg-[var(--brand-accent)] text-[var(--text-on-accent)]'
                          : 'bg-[var(--bg-surface)] text-[var(--text-muted)]'
                      }`}
                    >
                      {calmViewOn(settings) ? STRINGS.settings.appearance.on : STRINGS.settings.appearance.off}
                    </button>
                  </div>
                  <ul className="mt-3 divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
                    {CALM_PARTS.map((part) => (
                      <li key={part.key} className="flex items-start justify-between gap-4 py-2.5">
                        <div>
                          <p id={`calm-${part.key}`} className="text-xs font-medium text-[var(--text-primary)]">{part.label}</p>
                          <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">{part.desc}</p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={settings[part.key]}
                          aria-labelledby={`calm-${part.key}`}
                          onClick={() => onUpdateSettings({ [part.key]: !settings[part.key] })}
                          className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                            settings[part.key]
                              ? 'border-[var(--brand-accent-border)] bg-[var(--brand-accent-soft)] text-[var(--text-primary)]'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {settings[part.key] ? STRINGS.settings.appearance.on : STRINGS.settings.appearance.off}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>

                {/* Advanced editing controls stay out of Adjust until a confident person asks for them. */}
                <section className="flex items-start justify-between gap-4 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-input)] p-4">
                  <div>
                    <h3 id="advanced-controls-title" className="text-xs font-semibold text-[var(--text-primary)]">{STRINGS.settings.appearance.advancedLabel}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">{STRINGS.settings.appearance.advancedDesc}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.advancedControls}
                    aria-labelledby="advanced-controls-title"
                    data-testid="advanced-controls-switch"
                    onClick={() => onUpdateSettings({ advancedControls: !settings.advancedControls })}
                    className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                      settings.advancedControls
                        ? 'bg-[var(--brand-accent)] text-[var(--text-on-accent)]'
                        : 'bg-[var(--bg-surface)] text-[var(--text-muted)]'
                    }`}
                  >
                    {settings.advancedControls ? STRINGS.settings.appearance.on : STRINGS.settings.appearance.off}
                  </button>
                </section>

                {/* Basic accounts only: leave locked Pro features out of the interface so they are not a constant reminder. */}
                {proChoiceOffered && (
                  <section className="flex items-start justify-between gap-4 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-input)] p-4">
                    <div>
                      <h3 id="hide-pro-title" className="text-xs font-semibold text-[var(--text-primary)]">{STRINGS.settings.appearance.hideProLabel}</h3>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">{STRINGS.settings.appearance.hideProDesc}</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.hideProFeatures}
                      aria-labelledby="hide-pro-title"
                      onClick={() => onUpdateSettings({ hideProFeatures: !settings.hideProFeatures })}
                      className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                        settings.hideProFeatures
                          ? 'bg-[var(--brand-accent)] text-[var(--text-on-accent)]'
                          : 'bg-[var(--bg-surface)] text-[var(--text-muted)]'
                      }`}
                    >
                      {settings.hideProFeatures ? 'On' : 'Off'}
                    </button>
                  </section>
                )}

                <section className="space-y-2">
                  <h3 className="text-xs font-semibold text-[var(--text-primary)]">{STRINGS.hand.label}</h3>
                  <p className="text-[0.6875rem] leading-snug text-[var(--text-secondary)]">{STRINGS.hand.help}</p>
                  <div role="radiogroup" aria-label={STRINGS.hand.label} className="grid grid-cols-2 gap-2">
                    {(['right', 'left'] as const).map((side) => (
                      <button
                        key={side}
                        type="button"
                        role="radio"
                        aria-checked={settings.hand === side}
                        onClick={() => onUpdateSettings({ hand: side })}
                        className={`h-9 rounded-[var(--radius-sm)] border px-2 text-xs font-medium ${
                          settings.hand === side
                            ? 'border-[var(--brand-accent)] bg-[var(--brand-accent-soft)] text-[var(--brand-accent)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {STRINGS.hand[side]}
                      </button>
                    ))}
                  </div>
                </section>

              </div>
            )}

            {activeTab === 'account' && (cloudUsage ?? settings.account.cloud) && (
              <div className="mb-5"><CloudUsagePanel usage={(cloudUsage ?? settings.account.cloud)!} onTopUp={cloudTopUp?.topUp} topUpBusy={cloudTopUp?.busy} topUpNote={cloudTopUp?.note ?? null} consent={cloudConsent} /></div>
            )}
            {activeTab === 'account' && (
              accountPanel ? <div className="text-sm text-[var(--text-secondary)] [--account-foreground:var(--text-primary)] [--account-text:var(--text-secondary)] [--account-muted:var(--text-muted)] [--account-border:var(--border-default)] [--account-field:var(--bg-input)] [--account-warning:var(--text-primary)]">
                {accountPanel}
              </div> :
              <div className="space-y-5">
                {settings.account.signedIn ? (
                  <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-input)] p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-semibold text-[var(--text-primary)]">
                          {settings.account.displayName}
                        </p>
                        <p className="text-xs text-[var(--text-secondary)]">
                          {settings.account.email} · via {settings.account.provider}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={onSignOutStub}
                        className="h-8 rounded-[var(--radius-sm)] border border-[var(--border-default)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                      >
                        {STRINGS.settings.account.signOutButton}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div>
                      <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                        {STRINGS.settings.account.signedOutTitle}
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                        {STRINGS.settings.account.signedOutDesc}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => onSignInStub('google')}
                        className="h-10 rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                      >
                        {STRINGS.settings.account.continueGoogle}
                      </button>
                      <button
                        type="button"
                        onClick={() => onSignInStub('apple')}
                        className="h-10 rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                      >
                        <span className="inline-flex items-center justify-center gap-2">
                          <OfficialMark id="apple" className="h-4 w-4 shrink-0" />
                          <span>{STRINGS.settings.account.continueApple}</span>
                        </span>
                      </button>
                    </div>

                    <form
                      onSubmit={handleEmailSignIn}
                      className="space-y-3 border-t border-[var(--border-subtle)] pt-4"
                    >
                      <p className="text-xs font-semibold text-[var(--text-primary)]">
                        {STRINGS.settings.account.emailHeading}
                      </p>
                      <div className="space-y-1">
                        <label htmlFor="acc-email" className="text-[0.6875rem] text-[var(--text-secondary)]">
                          {STRINGS.settings.account.emailLabel}
                        </label>
                        <input
                          id="acc-email"
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="name@studio.co.uk"
                          className="h-9 w-full rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)]"
                        />
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="acc-pass" className="text-[0.6875rem] text-[var(--text-secondary)]">
                          {STRINGS.settings.account.passwordLabel}
                        </label>
                        <input
                          id="acc-pass"
                          type="password"
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className="h-9 w-full rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)]"
                        />
                      </div>
                      <button
                        type="submit"
                        className="h-9 rounded-[var(--radius-md)] bg-[var(--brand-accent)] px-4 text-xs font-semibold text-[var(--text-on-accent)] hover:bg-[var(--brand-accent-hover)]"
                      >
                        {STRINGS.settings.account.signInButton}
                      </button>
                    </form>
                  </>
                )}
              </div>
            )}

            {/* Quick setup can be run again at any time, keeping the earlier answers as the starting point. */}
            {activeTab === 'account' && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3" data-testid="settings-run-setup">
                <div className="min-w-0 flex-1">
                  <h3 className="text-xs font-semibold text-[var(--text-primary)]">{STRINGS.setup.title}</h3>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">{STRINGS.setup.runAgainDesc}</p>
                </div>
                <button type="button" onClick={() => { restartSetup(); requestSetupAgain(); }}
                  className="min-h-10 rounded-[var(--radius-md)] border border-[var(--border-default)] px-3 text-xs font-medium text-[var(--text-primary)]">
                  {STRINGS.setup.runAgain}
                </button>
              </div>
            )}

            {/* The launch welcome is a guest's choice; someone signed in always sees it (their own "Go to my projects" is on it). */}
            {activeTab === 'account' && readProfile() === null && (
              <div className="mt-5">
                <SettingSwitch
                  title={STRINGS.welcome.showOnLaunch}
                  checked={!skipChosen()}
                  onToggle={() => { setSkipChosen(!skipChosen()); refreshWelcomeSwitch((n) => n + 1); }}
                />
              </div>
            )}

            {/* Welcome back shows a few of their own flagged photos (previews already on this device); anyone can turn it off. */}
            {activeTab === 'account' && (
              <div className="mt-5">
                <SettingSwitch
                  title={STRINGS.welcome.slideshowSetting}
                  checked={!slideshowOff()}
                  onToggle={() => { setSlideshowOff(!slideshowOff()); refreshWelcomeSwitch((n) => n + 1); }}
                />
              </div>
            )}

            {/* 3. ASSISTANCE */}
            {activeTab === 'assistance' && (
              <div className="space-y-5">
                <section className="space-y-2">
                  {/* The default for new projects only; each project keeps its own mode, changed from its Flight panel. */}
                  <FlightModePicker name="default-flight-mode" label={STRINGS.settings.assistance.defaultModeLabel}
                    value={settings.defaultAssistMode} onChange={(m) => onUpdateSettings({ defaultAssistMode: m })} />
                  <p className="text-[0.6875rem] leading-snug text-[var(--text-muted)]">{STRINGS.settings.assistance.defaultModeNote}</p>
                </section>

                <SettingSwitch
                  title={STRINGS.settings.assistance.cvdLabel}
                  description={STRINGS.settings.assistance.cvdDesc}
                  checked={settings.cvdGuidance}
                  onToggle={() => onUpdateSettings({ cvdGuidance: !settings.cvdGuidance })}
                />
                <SettingSwitch
                  title={STRINGS.settings.assistance.ongoingLabel}
                  description={STRINGS.settings.assistance.ongoingDesc}
                  checked={settings.ongoingCritique}
                  onToggle={() => onUpdateSettings({ ongoingCritique: !settings.ongoingCritique })}
                />
                <HomeRegionSetting />
                <MarkingsReaderSetting />
              </div>
            )}

            {/* 4. AI PROVIDERS (BYO AI) */}
            {activeTab === 'aiProviders' && (
              <div className="space-y-4">
                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                  {STRINGS.settings.aiProviders.intro}
                </p>
                {accountPanel && <AiProviderSetup />}
                {!accountPanel && (
                <div className="space-y-2">
                  {settings.aiProviders.map((prov) => {
                    const connection = aiProviderControl(prov, Boolean(accountPanel));
                    return (
                    <div
                      key={prov.id}
                      className="flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3.5"
                    >
                      {(AI_MARK[prov.id] || AI_NEUTRAL[prov.id]) && (
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[var(--bg-surface)] text-[var(--text-primary)]" aria-hidden="true">
                          {AI_MARK[prov.id]
                            ? <OfficialMark id={AI_MARK[prov.id]!} className="h-5 w-5" />
                            : <BrandIcon name={AI_NEUTRAL[prov.id]!} size={20} />}
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-[var(--text-primary)]">{prov.name}</p>
                        <p className="mt-0.5 text-[0.6875rem] text-[var(--text-secondary)]">
                          {prov.description}
                        </p>
                        <p className="mt-1 font-mono text-[0.625rem] text-[var(--text-muted)]">
                          {connection.modelLabel}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={connection.disabled}
                        aria-describedby={accountPanel && prov.id !== 'local' ? 'v2-real-ai-unavailable' : undefined}
                        data-testid={`v2-ai-provider-${prov.id}`}
                        onClick={() => onToggleAiProvider(prov.id)}
                        className={`h-8 shrink-0 rounded-[var(--radius-sm)] px-3 text-xs font-semibold transition-colors disabled:opacity-60 ${
                          connection.connected
                            ? 'border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                            : 'bg-[var(--brand-accent)] text-[var(--text-on-accent)]'
                        }`}
                      >
                        {connection.buttonText}
                      </button>
                    </div>
                    );
                  })}
                </div>
                )}
                <div>
                  <p className="text-[0.6875rem] font-medium text-[var(--text-muted)]">{STRINGS.settingsMore.byoAi}</p>
                  <WorksWith items={[{ id: 'ollama', name: 'Ollama' }, { id: 'lmstudio', name: 'LM Studio' }]} />
                </div>
              </div>
            )}

            {/* 5. STORAGE */}
            {activeTab === 'storage' && (
              <div className="space-y-5">
                <section className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-input)] p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                      {STRINGS.settings.storage.localCacheHeading}
                    </h3>
                    <span className="font-mono text-xs text-[var(--brand-accent)] tabular-nums">
                      {accountPanel ? STRINGS.settingsMore.notConfigured : STRINGS.settingsMore.cacheCap(settings.localCacheLimitGb)}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    {STRINGS.settings.storage.localCacheDesc}
                  </p>
                  <input
                    type="range"
                    min={5}
                    max={100}
                    step={5}
                    value={settings.localCacheLimitGb}
                    disabled={cacheCapControl(Boolean(accountPanel)).disabled}
                    aria-describedby={accountPanel ? 'v2-cache-unavailable' : undefined}
                    data-testid="v2-cache-cap-control"
                    onChange={(e) => onUpdateSettings({ localCacheLimitGb: Number(e.target.value) })}
                    className="inflight-slider disabled:cursor-not-allowed disabled:opacity-50"
                  />
                  {accountPanel && <p id="v2-cache-unavailable" role="status" className="text-[0.6875rem] text-[var(--text-secondary)]">{cacheCapControl(true).description}</p>}
                </section>

                <BrowserStorageSection />
                <DiskPreviewSection />
                <StorageConnections />
                <div>
                    <p className="text-[0.6875rem] font-medium text-[var(--text-muted)]">{STRINGS.settingsMore.byoStorage}</p>
                    <WorksWith items={[{ id: 'synology', name: 'Synology' }, { id: 'qnap', name: 'QNAP' }, { id: 'nextcloud', name: 'Nextcloud' }, { id: 'owncloud', name: 'ownCloud' }, { id: 'backblaze', name: 'Backblaze B2' }]} />
                </div>
                <p className="pt-1 text-[0.6875rem] text-[var(--text-muted)]">
                  {STRINGS.settings.storage.inflightCloudNote}
                </p>
              </div>
            )}

            {/* 6. KEYBOARD */}
            {activeTab === 'keyboard' && (
              <div className="space-y-3">
                <p className="text-xs text-[var(--text-secondary)]">{STRINGS.settings.keyboard.intro}</p>
                <SettingSwitch
                  title={STRINGS.settings.keyboard.advanceLabel}
                  description={STRINGS.settings.keyboard.advanceDesc}
                  checked={settings.advanceAfterDecision}
                  onToggle={() => onUpdateSettings({ advanceAfterDecision: !settings.advanceAfterDecision })}
                />
                {settings.advanceAfterDecision && nextToReviewAvailable && (
                  <section aria-labelledby="v2-advance-to-title" className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-input)] p-4">
                    <h3 id="v2-advance-to-title" className="text-xs font-semibold text-[var(--text-primary)]">{STRINGS.settings.keyboard.advanceToLabel}</h3>
                    {/* Arrow keys move between the two choices, as in any radio group; the choice shows as a filled dot and in words, never by colour alone. */}
                    <div role="radiogroup" aria-labelledby="v2-advance-to-title" className="grid gap-2 sm:grid-cols-2"
                      onKeyDown={(event) => {
                        if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
                        event.preventDefault();
                        event.stopPropagation();
                        const to = settings.advanceTo === 'to-review' ? 'next' : 'to-review';
                        onUpdateSettings({ advanceTo: to });
                        event.currentTarget.querySelector<HTMLButtonElement>(`[data-advance-to="${to}"]`)?.focus();
                      }}>
                      {(['next', 'to-review'] as const).map((choice) => {
                        const chosen = (settings.advanceTo ?? 'next') === choice;
                        return (
                          <button
                            key={choice}
                            type="button"
                            role="radio"
                            aria-checked={chosen}
                            tabIndex={chosen ? 0 : -1}
                            data-advance-to={choice}
                            onClick={() => onUpdateSettings({ advanceTo: choice })}
                            className={`flex min-h-9 items-center gap-2 rounded-[var(--radius-sm)] border px-2 py-1.5 text-left text-xs font-medium ${
                              chosen
                                ? 'border-[var(--brand-accent)] bg-[var(--brand-accent-soft)] text-[var(--text-primary)]'
                                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                            }`}
                          >
                            <span aria-hidden="true" className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-current">
                              {chosen && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
                            </span>
                            {choice === 'next' ? STRINGS.settings.keyboard.advanceToNext : STRINGS.settings.keyboard.advanceToReview}
                          </button>
                        );
                      })}
                    </div>
                    {settings.advanceTo === 'to-review' && (
                      <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{STRINGS.settings.keyboard.advanceToReviewNote}</p>
                    )}
                  </section>
                )}
                {keyboardPanel}
                <section aria-labelledby="v2-touch-pen-title" className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
                  <h3 id="v2-touch-pen-title" className="text-xs font-semibold text-[var(--text-primary)]">{STRINGS.settings.keyboard.touchHeading}</h3>
                  <SettingSwitch
                    title={STRINGS.settings.keyboard.swipeLabel}
                    description={STRINGS.settings.keyboard.swipeDesc}
                    checked={settings.swipeBetweenPhotos !== false}
                    onToggle={() => onUpdateSettings({ swipeBetweenPhotos: settings.swipeBetweenPhotos === false })}
                  />
                  <p className="text-xs text-[var(--text-secondary)]">{STRINGS.settings.keyboard.penNote}</p>
                </section>
                <section aria-labelledby="v2-gamepad-title" className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
                  <h3 id="v2-gamepad-title" className="text-xs font-semibold text-[var(--text-primary)]">{STRINGS.settings.keyboard.gamepadHeading}</h3>
                  <SettingSwitch
                    title={STRINGS.settings.keyboard.gamepadLabel}
                    description={STRINGS.settings.keyboard.gamepadDesc}
                    checked={settings.gamepadEnabled !== false}
                    onToggle={() => onUpdateSettings({ gamepadEnabled: settings.gamepadEnabled === false })}
                  />
                  {settings.gamepadEnabled !== false && gamepadPanel}
                </section>
              </div>
            )}

            {/* 7. PREVIEW FEATURES */}
            {activeTab === 'previews' && <PreviewFeaturesSettings />}
            {activeTab === 'gestures' && <GesturesSettings />}

            {/* 8. PRIVACY */}
            {activeTab === 'privacy' && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-xs font-semibold text-[var(--text-primary)]">{STRINGS.settingsMore.privacyHeading}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {STRINGS.settingsMore.privacyBody}{' '}
                    <SiteLink path={POLICY_PATHS.privacy} className="font-medium text-[var(--brand-accent)] underline">{STRINGS.settingsMore.privacyLink}</SiteLink>{' · '}
                    <SiteLink path={POLICY_PATHS.terms} className="font-medium text-[var(--brand-accent)] underline">{STRINGS.settingsMore.termsLink}</SiteLink>{' '}
                    {STRINGS.settingsMore.privacyDraft}
                  </p>
                </div>
                <section aria-labelledby="settings-promise-title" data-testid="v2-settings-promise" className="space-y-1">
                  <h3 id="settings-promise-title" className="text-xs font-semibold text-[var(--text-primary)]">{STRINGS.promise.heading}</h3>
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{STRINGS.promise.body}</p>
                </section>
                <section aria-labelledby="build-information-title" data-testid="v2-build-information" className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] p-4">
                  <h3 id="build-information-title" className="text-xs font-semibold text-[var(--text-primary)]">{projectsText.licence.buildTitle}</h3>
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{projectsText.licence.buildHint}</p>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">
                    <dt>{projectsText.licence.sourceRevision}</dt>
                    <dd data-testid="v2-build-revision" title={BUILD.fullRevision ?? undefined} className="select-text break-all font-mono text-[var(--text-primary)]">{BUILD.revision ?? projectsText.licence.unavailable}</dd>
                    <dt>{projectsText.licence.builtAt}</dt>
                    <dd className="select-text break-all font-mono text-[var(--text-primary)]">{BUILD.builtAt ?? projectsText.licence.unavailable}</dd>
                  </dl>
                  {BUILD.modified && <p role="note" className="text-xs font-medium text-[var(--text-primary)]">⚠ {STRINGS.settingsMore.buildModified}</p>}
                  <ImportTimingsReadout revision={BUILD.revision} builtAt={BUILD.builtAt} />
                </section>
                <section aria-labelledby="credits-title" data-testid="v2-credits" className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] p-4">
                  <h3 id="credits-title" className="text-xs font-semibold text-[var(--text-primary)]">{STRINGS.adjust.lens.creditsHeading}</h3>
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{STRINGS.adjust.lens.credit}</p>
                </section>
                <ModelsSection />
                <section aria-labelledby="erase-device-title" className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] p-4">
                  <h3 id="erase-device-title" className="text-xs font-semibold text-[var(--text-primary)]">{STRINGS.settingsMore.eraseHeading}</h3>
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    {STRINGS.settingsMore.eraseBody}
                  </p>
                  <label htmlFor="erase-confirm" className="block text-xs font-medium text-[var(--text-secondary)]">{STRINGS.settingsMore.eraseConfirm}</label>
                  <input id="erase-confirm" type="text" autoComplete="off" value={eraseText} onChange={(e) => setEraseText(e.target.value)} className="h-11 w-full rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)]" />
                  <button type="button" disabled={eraseText.trim() !== 'ERASE'} onClick={onEraseDeviceData} className="min-h-11 rounded-[var(--radius-md)] bg-[var(--status-danger,#e5484d)] px-4 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40">{STRINGS.settingsMore.eraseButton}</button>
                </section>
                <section aria-labelledby="erase-account-title" className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] p-4">
                  <h3 id="erase-account-title" className="text-xs font-semibold text-[var(--text-primary)]">{STRINGS.settingsMore.forgetHeading}</h3>
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    {STRINGS.settingsMore.forgetBody}
                  </p>
                  <a href="/#contact" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-[var(--radius-md)] border border-[var(--border-default)] px-4 text-xs font-medium text-[var(--text-primary)]">{STRINGS.settingsMore.forgetLink}</a>
                </section>
              </div>
            )}

            {activeTab === 'formats' && <ExportFormatsSettings />}
            {activeTab === 'presets' && (
              <section className="space-y-3" aria-labelledby="settings-template-heading">
                <h3 id="settings-template-heading" className="text-sm font-semibold text-[var(--text-primary)]">{STRINGS.overlays.templatesHeading}</h3>
                <p className="text-xs text-[var(--text-secondary)]">{STRINGS.overlays.templatesIntro}</p>
                {templates.length === 0 && <p className="text-xs text-[var(--text-muted)]">{STRINGS.overlays.templatesNone}</p>}
                {templates.map(template => (
                  <form key={template.id + ':' + template.name} className="flex flex-wrap items-center gap-2 rounded border border-[var(--border-default)] p-2"
                    onSubmit={e => {
                      e.preventDefault();
                      const value = new FormData(e.currentTarget).get('name');
                      if (typeof value === 'string' && value.trim()) onRenameTemplate?.(template.id, value);
                    }}>
                    <label className="min-w-0 flex-1 text-xs text-[var(--text-secondary)]">{STRINGS.overlays.templateNameLabel}
                      <input name="name" defaultValue={template.name} required maxLength={40}
                        aria-label={`${STRINGS.overlays.templateNameLabel}: ${template.name}`}
                        className="mt-1 h-10 w-full rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-[var(--text-primary)]" />
                    </label>
                    <button type="submit" disabled={!onRenameTemplate} aria-label={`${STRINGS.overlays.templateRename} ${template.name}`}
                      className="min-h-10 rounded border border-[var(--border-default)] px-3 text-xs">{STRINGS.overlays.templateRename}</button>
                    <button type="button" disabled={!onDeleteTemplate} aria-label={`${STRINGS.overlays.templateDelete} ${template.name}`}
                      className="min-h-10 rounded px-3 text-xs text-[var(--status-danger,#e5484d)]"
                      onClick={() => onDeleteTemplate?.(template.id)}>{STRINGS.overlays.templateDelete}</button>
                  </form>
                ))}
              </section>
            )}

            {/* 7. LANGUAGE */}
            {activeTab === 'language' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                    {STRINGS.settings.language.label}
                  </h3>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    {STRINGS.settings.language.desc}
                  </p>
                </div>
                <select
                  value={language}
                  aria-label={STRINGS.settings.language.label}
                  onChange={(e) => chooseLanguage(e.target.value as LanguageCode)}
                  className="h-10 w-full max-w-xs rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)]"
                >
                  {LANGUAGES.map((option) => (
                    <option key={option.code} value={option.code}>
                      {option.nativeName}{option.status === 'source' ? STRINGS.settings.language.defaultSuffix : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function SettingSwitch({
  title,
  description,
  checked,
  onToggle,
}: {
  title: string;
  description?: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-input)] p-4">
      <div>
        <h4 className="text-xs font-semibold text-[var(--text-primary)]">{title}</h4>
        {description && <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">{description}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        onClick={onToggle}
        className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
          checked
            ? 'bg-[var(--brand-accent)] text-[var(--text-on-accent)]'
            : 'bg-[var(--bg-surface)] text-[var(--text-muted)]'
        }`}
      >
        {checked ? 'On' : 'Off'}
      </button>
    </div>
  );
}
