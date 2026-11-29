import { useSliderValue } from '../utils/useSliderValue';
import React from 'react';
import type { EditRecipe, Photo } from '../contract';
import { STRINGS } from '../strings';
import BrandIcon from '../icons/BrandIcon';
import InfoPopover from '../shell/InfoPopover';
import { getActiveGroup } from '../utils/studioMath';
import { UNMAPPED_KEYS } from '../../engineClient/recipeMap';
import type { TrueDetailJob } from '../utils/trueDetailJob';
import { previewOn, previewsVersion, subscribePreviews } from '../../../core/previewFeatures';

/** A displayed Enhance control is enabled only if the real engine can honour its value. */
import { MONTHLY_PHOTO_ALLOWANCE } from '../../../core/cloudPlan';
const count = (n: number) => new Intl.NumberFormat(typeof document === 'undefined' ? undefined : document.documentElement.lang || undefined).format(n);
const unsupported = (key: keyof EditRecipe): boolean =>
  (UNMAPPED_KEYS as readonly (keyof EditRecipe)[]).includes(key);
/** A control whose feature is not built yet is not shown at all (Dave, 27 Nov: "don't show what we can't do"). It appears
 * by itself once its recipe key leaves UNMAPPED_KEYS, that is, once it changes the photograph and its export. */
const built = (key: keyof EditRecipe): boolean => !unsupported(key);

interface EnhancePanelProps {
  photo: Photo | null;
  hideReadouts: boolean;
  onUpdateRecipe: (photoId: string, patch: Partial<EditRecipe>) => void;
  onDenoise?: (photoId: string, options?: { anyway?: boolean }) => void;
  /** Why the last Denoise changed nothing: no visible noise (offers "Denoise anyway") or a RAW not developed yet. */
  denoiseStatus?: { photoId: string; state: 'no-visible-noise' | 'waiting-develop'; text: string };
  /** This photo's TrueDetail job while it waits or runs: shown on the button that started it. */
  trueDetail?: TrueDetailJob | null;
  /** Show the selected format exactly as export will make it, Output scale included. Absent where there is no engine. */
  onPreviewEnlargement?: () => void;
  /** Whether this plan includes cloud processing. */
  cloudEnabled?: boolean;
}

/** A 0 to 100 noise slider whose thumb moves at once; the edit follows as a transition (useSliderValue). */
function HeldRange({ id, testId, value: workspaceValue, onChange: commit }: { id: string; testId?: string; value: number; onChange: (value: number) => void }) {
  const [value, onChange] = useSliderValue(workspaceValue, commit);
  return (
    <input id={id} type="range" data-testid={testId} min={0} max={100} value={value}
      onChange={(e) => onChange(Number(e.target.value))} className="inflight-slider" />
  );
}

export default function EnhancePanel({
  photo,
  hideReadouts,
  onUpdateRecipe,
  onDenoise, onPreviewEnlargement, denoiseStatus,
  trueDetail = null,
  cloudEnabled = false,
}: EnhancePanelProps) {
  const runButton = React.useRef<HTMLButtonElement>(null);
  // Off unless this device's preview switch is on (Settings, Preview features); redraws when it changes.
  React.useSyncExternalStore(subscribePreviews, previewsVersion, previewsVersion);
  const ownDenoiseShown = previewOn('ownDenoise');
  if (!photo) {
    return <p className="text-xs text-[var(--text-muted)]">{STRINGS.panelWords.selectToEnhance}</p>;
  }

  const recipe = getActiveGroup(photo).recipe;
  // A RAW being developed from its sensor data cannot be measured yet: the button says to wait rather than start a job that would only wait.
  const waitingForDevelop = photo.fullDevelop === 'running';
  const busy = Boolean(trueDetail) || waitingForDevelop;
  // "Not developed yet" is only true until the develop is made: once the photo is developed (or no develop is offered)
  // the old answer is stale, so it is not shown. While a develop is running the wait note above says so instead.
  const stored = denoiseStatus && denoiseStatus.photoId === photo.id ? denoiseStatus : null;
  const status = stored && (stored.state !== 'waiting-develop' || photo.fullDevelop === 'offered') ? stored : null;

  return (
    <div className="space-y-5">
      {/* Owner, 28 Nov: say plainly that Enhance is where pixels are edited, and that a trained model never adds content. */}
      <p data-testid="enhance-pixels-note" className="text-[0.6875rem] leading-relaxed text-[var(--text-secondary)]">{STRINGS.enhance.pixelsNote}</p>
      {/* Noise Reduction */}
      <section className="space-y-3">
        <h3 className="text-xs font-semibold text-[var(--text-primary)]">
          {STRINGS.enhance.denoiseHeading}
        </h3>

        {onDenoise && (
          <div className="space-y-1.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2.5">
            {/* Owner, 26 Nov: it only showed in Tasks. While it waits or runs, the button says so and shows how far it has got. */}
            <button
              type="button"
              data-testid="truedetail-run"
              ref={runButton}
              onClick={() => { if (!busy) onDenoise(photo.id); }}
              // aria-disabled, not disabled: the button stays in the Tab order and keeps focus while a job runs or a develop is awaited.
              aria-disabled={busy}
              aria-busy={busy}
              className="relative h-8 w-full overflow-hidden rounded-[var(--radius-sm)] bg-[var(--brand-accent)] px-3 text-xs font-medium text-[var(--text-on-accent)] aria-disabled:cursor-progress aria-disabled:bg-[var(--brand-accent-soft)] aria-disabled:text-[var(--text-primary)]"
            >
              {trueDetail?.state === 'running' && (
                <span aria-hidden="true" className="absolute inset-y-0 left-0 bg-[var(--brand-accent)] opacity-40" style={{ width: `${trueDetail.percent}%` }} />
              )}
              <span className="relative">{trueDetail ? (trueDetail.state === 'running' ? STRINGS.enhance.trueDetailRunning(trueDetail.percent) : STRINGS.enhance.trueDetailQueued) : waitingForDevelop ? STRINGS.enhance.denoiseWaitDevelop : STRINGS.enhance.denoiseNow}</span>
            </button>
            {waitingForDevelop && !trueDetail && <p role="status" data-testid="denoise-wait-develop" className="text-[0.6875rem] text-[var(--text-secondary)]">{STRINGS.enhance.denoiseWaitDevelopNote}</p>}
            {/* What the last Denoise found, in words (not colour): the measured noise when it saw none, with a gentle way to go on anyway. */}
            {status && !trueDetail && !waitingForDevelop && (
              <div className="space-y-1.5" data-testid="denoise-status">
                <p role="status" className="text-[0.6875rem] text-[var(--text-secondary)]">{status.text}</p>
                {status.state === 'no-visible-noise' && (
                  <>
                    <button
                      type="button"
                      data-testid="denoise-anyway"
                      onClick={() => {
                        // This button leaves the page the moment the job starts, so keyboard focus moves to the main button first.
                        runButton.current?.focus();
                        onDenoise(photo.id, { anyway: true });
                      }}
                      className="h-8 w-full rounded-[var(--radius-sm)] border border-[var(--border-subtle)] px-3 text-xs font-medium text-[var(--text-primary)]"
                    >
                      {STRINGS.enhance.denoiseAnyway}
                    </button>
                    <p className="text-[0.6875rem] text-[var(--text-muted)]">{STRINGS.enhance.denoiseAnywayNote}</p>
                  </>
                )}
              </div>
            )}
            {trueDetail && <p role="status" className="sr-only">{trueDetail.state === 'running' ? STRINGS.enhance.trueDetailRunning(trueDetail.percent) : STRINGS.enhance.trueDetailQueued}</p>}
            <p className="text-[0.6875rem] text-[var(--text-muted)]">
              {cloudEnabled ? STRINGS.enhance.denoiseCloudNote : STRINGS.enhance.denoiseDeviceNote}
            </p>
            <p data-testid="trained-model-note" className="text-[0.6875rem] text-[var(--text-muted)]">{STRINGS.enhance.trainedModelNote}</p>
            {/* The allowance the server gives (services/control-plane wiring.ts; src/core/cloudPlan.ts), only where cloud is offered. */}
            {cloudEnabled && (
              <p className="text-[0.6875rem] text-[var(--text-muted)]" data-testid="denoise-cloud-allowance">
                {STRINGS.enhance.denoiseCloudAllowance(count(MONTHLY_PHOTO_ALLOWANCE.pro), count(MONTHLY_PHOTO_ALLOWANCE.plus))}
              </p>
            )}
          </div>
        )}

        {recipe.aiDenoise && (
          <div className="space-y-1.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2.5">
            <p className="text-[0.6875rem] text-[var(--text-secondary)]">{STRINGS.enhance.aiDenoiseInUse} {STRINGS.enhance.trainedModelNote}</p>
            <button
              type="button"
              onClick={() => onUpdateRecipe(photo.id, { aiDenoise: false })}
              className="h-8 w-full rounded-[var(--radius-sm)] border border-[var(--border-subtle)] px-3 text-xs font-medium text-[var(--text-primary)]"
            >
              {STRINGS.enhance.aiDenoiseOff}
            </button>
          </div>
        )}

        {built('denoiseRawAi') && (
        <div className="flex items-center justify-between rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2.5">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-[var(--text-primary)]">
              {STRINGS.enhance.rawAiDenoise}
            </span>
            <InfoPopover
              title={STRINGS.enhance.rawAiDenoise}
              body={STRINGS.enhance.tooltips.rawAiDenoise}
            />
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={recipe.denoiseRawAi}
            aria-label={STRINGS.enhance.rawAiDenoise}
            data-testid="v2-enhance-raw-ai"
            onClick={() => onUpdateRecipe(photo.id, { denoiseRawAi: !recipe.denoiseRawAi })}
            className={`rounded-full px-2.5 py-0.5 text-[0.6875rem] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              recipe.denoiseRawAi
                ? 'bg-[var(--brand-accent)] text-[var(--text-on-accent)]'
                : 'bg-[var(--bg-surface)] text-[var(--text-muted)]'
            }`}
          >
            {recipe.denoiseRawAi ? 'On' : 'Off'}
          </button>
        </div>
        )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1 text-xs text-[var(--text-primary)]">
              <label htmlFor="denoise-luma">{STRINGS.enhance.luminanceDenoise}</label>
              <InfoPopover
                title={STRINGS.enhance.luminanceDenoise}
                body={STRINGS.enhance.tooltips.luminanceDenoise}
              />
            </span>
            {!hideReadouts && (
              <span className="font-mono text-[0.6875rem] text-[var(--text-secondary)] tabular-nums">
                {recipe.denoiseLuminance}
              </span>
            )}
          </div>
          <HeldRange
            id="denoise-luma"
            testId="v2-enhance-luminance"
            value={recipe.denoiseLuminance}
            onChange={(value) => onUpdateRecipe(photo.id, { denoiseLuminance: value })}
          />
        </div>

        {/* InFlight's own camera-aware denoise (a preview, off by default): reads this photo's own noise, runs before sharpening. */}
        {ownDenoiseShown && (
          <div className="space-y-1.5" data-testid="own-denoise">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1 text-xs text-[var(--text-primary)]">
                <label htmlFor="denoise-own">{STRINGS.enhance.ownDenoise.heading}</label>
                <InfoPopover title={STRINGS.enhance.ownDenoise.heading} body={STRINGS.enhance.ownDenoise.hint} />
              </span>
              {!hideReadouts && (
                <span className="font-mono text-[0.6875rem] text-[var(--text-secondary)] tabular-nums">{recipe.denoiseOwn ?? 0}</span>
              )}
            </div>
            <HeldRange
              id="denoise-own"
              testId="v2-enhance-own-denoise"
              value={recipe.denoiseOwn ?? 0}
              onChange={(value) => onUpdateRecipe(photo.id, { denoiseOwn: value })}
            />
          </div>
        )}

        {/* Classical (non-AI) grain denoise added by tonal zone, on top of the slider above: smooth weights, no seams. */}
        <details data-testid="denoise-zones" className="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] px-2.5 py-1.5">
          <summary className="min-h-8 cursor-pointer text-xs font-medium text-[var(--text-primary)]">{STRINGS.enhance.denoiseZones.heading}</summary>
          <p className="mb-2 mt-1 text-[0.6875rem] leading-snug text-[var(--text-secondary)]">{STRINGS.enhance.denoiseZones.hint}</p>
          <div className="space-y-2">
            {(['blacks', 'shadows', 'mids', 'highlights', 'whites'] as const).map((zone) => {
              const value = recipe.denoiseZones?.[zone] ?? 0;
              return (
                <div key={zone} className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label htmlFor={`denoise-zone-${zone}`} className="text-xs text-[var(--text-primary)]">{STRINGS.enhance.denoiseZones[zone]}</label>
                    {!hideReadouts && <span className="font-mono text-[0.6875rem] text-[var(--text-secondary)] tabular-nums">{value}</span>}
                  </div>
                  <HeldRange
                    id={`denoise-zone-${zone}`}
                    testId={`v2-enhance-zone-${zone}`}
                    value={value}
                    onChange={(next) => onUpdateRecipe(photo.id, { denoiseZones: { ...recipe.denoiseZones, [zone]: next } })}
                  />
                </div>
              );
            })}
          </div>
        </details>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1 text-xs text-[var(--text-primary)]">
              <label htmlFor="denoise-colour">{STRINGS.enhance.colourDenoise}</label>
              <InfoPopover
                title={STRINGS.enhance.colourDenoise}
                body={STRINGS.enhance.tooltips.colourDenoise}
              />
            </span>
            {!hideReadouts && (
              <span className="font-mono text-[0.6875rem] text-[var(--text-secondary)] tabular-nums">
                {recipe.denoiseColour}
              </span>
            )}
          </div>
          <HeldRange
            id="denoise-colour"
            value={recipe.denoiseColour}
            onChange={(value) => onUpdateRecipe(photo.id, { denoiseColour: value })}
          />
        </div>
      </section>

      {/* Upscaling & Detail */}
      <section className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
        <h3 className="text-xs font-semibold text-[var(--text-primary)]">
          {STRINGS.enhance.upscaleHeading}
        </h3>

        <div className="space-y-1.5">
          <span className="text-xs text-[var(--text-secondary)]">{STRINGS.enhance.upscaleFactor}</span>
          <div className="grid grid-cols-3 gap-1.5">
            {([1, 2, 4] as const).map((factor) => (
              <button
                key={factor}
                type="button"
                onClick={() => onUpdateRecipe(photo.id, { upscaleFactor: factor })}
                className={`h-9 rounded-[var(--radius-sm)] border font-mono text-xs font-semibold transition-colors ${
                  recipe.upscaleFactor === factor
                    ? 'border-[var(--brand-accent)] bg-[var(--brand-accent-soft)] text-[var(--brand-accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {factor}×
              </button>
            ))}
          </div>
          <p className="text-[0.6875rem] text-[var(--text-muted)]">{STRINGS.enhance.trainedModelNote}</p>
          {onPreviewEnlargement && recipe.upscaleFactor !== 1 && (
            <button type="button" data-testid="v2-preview-enlargement" onClick={onPreviewEnlargement}
              className="mt-1 inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-default)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]">
              <BrandIcon name="search" size={13} />
              <span>{STRINGS.panelWords.enlargementPreview}</span>
            </button>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1 text-xs text-[var(--text-primary)]">
              <label htmlFor="detail-recovery">{STRINGS.panelWords.texture}</label>
              <InfoPopover
                title={STRINGS.panelWords.texture}
                body="Adds contrast to fine detail that is already present. It cannot restore missing detail or invent feathers."
              />
            </span>
            {!hideReadouts && (
              <span className="font-mono text-[0.6875rem] text-[var(--text-secondary)] tabular-nums">
                {recipe.detailRecovery}
              </span>
            )}
          </div>
          <input
            id="detail-recovery"
            type="range"
            data-testid="v2-enhance-texture"
            min={0}
            max={100}
            value={recipe.detailRecovery}
            onChange={(e) => onUpdateRecipe(photo.id, { detailRecovery: Number(e.target.value) })}
            className="inflight-slider"
          />
        </div>

        {built('lensCorrection') && (
        <div className="flex items-center justify-between rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2.5">
          <span className="flex items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
            <BrandIcon name="camera-settings" size={14} className="text-[var(--text-secondary)]" />
            <span>{STRINGS.enhance.lensCorrection}</span>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={recipe.lensCorrection}
            aria-label={STRINGS.enhance.lensCorrection}
            data-testid="v2-enhance-lens-correction"
            onClick={() => onUpdateRecipe(photo.id, { lensCorrection: !recipe.lensCorrection })}
            className={`rounded-full px-2.5 py-0.5 text-[0.6875rem] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              recipe.lensCorrection
                ? 'bg-[var(--brand-accent)] text-[var(--text-on-accent)]'
                : 'bg-[var(--bg-surface)] text-[var(--text-muted)]'
            }`}
          >
            {recipe.lensCorrection ? 'On' : 'Off'}
          </button>
        </div>
        )}
      </section>
    </div>
  );
}
