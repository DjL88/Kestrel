/**
 * The Auto tab (open at rest), eight controls or fewer: what Auto did in one sentence, Strength, one switch per change
 * (each with Auto's own number and its reason), Turn all off / on, the checks, and how sure the subject is.
 * Every switch and the release of Strength is ONE Undo step in the engine; while they move, the GPU draft shows the
 * change at once (`onDraft`), the same recipe the engine then renders exactly.
 */
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { setPartOff, type AutoPartId } from '../../core/autoParts';
import type { PhotoCheck } from '../../core/photoChecks';
import type { SkyClipReport } from '../../core/clippedSky';
import type { PhotoEdit } from '../../core/photoEdits';
import type { V3Engine, V3Photo } from '../contract';
import { autoDraft, autoLines, handChanges, offParts, usedParts, type AutoLine } from './autoLines';
import { autoBase, sliderAt } from './adjustLogic';
import { namedStep } from './historyStore';
import { ChecksList } from './ChecksList';
import { Icon } from './Icons';
import { SecondOpinion } from './SecondOpinion';
import { Section } from './Section';
import { AdjustSlider } from './SliderGroup';
import { useV3Settings } from './settings';
import { resetTuning, subscribeTuning, tuningFor, tuningVersion } from './editLearning';
import { useEditHistory } from './editHistory';
import { BRIGHT_SLIDERS, sliderPatch } from './sliders';
import type { OverlayId } from './overlays';
import { T, known, percent, say, signedValue, type TextKey } from './text';

export interface AutoTabProps {
  engine: V3Engine;
  photo: V3Photo;
  onDraft: (recipe: PhotoEdit | null) => void;
  checks: readonly PhotoCheck[];
  overlay: OverlayId | null;
  onOverlay: (id: OverlayId) => void;
  sky: SkyClipReport | null;
  /** Called after each engine call (a switch, Strength released, the Fix): the draft then waits for Exact. */
  onCommit?: () => void;
}

export function lineValue(line: AutoLine): string | null {
  if (!line.value) return null;
  return line.value.kind === 'percent' ? percent(line.value.amount) : signedValue(Math.round(line.value.amount * 100) / 100);
}

export function AutoTab({ engine, photo, onDraft, checks, overlay, onOverlay, sky, onCommit }: AutoTabProps) {
  const hintId = useId();
  const { edit } = photo;
  const auto = edit.auto;
  const ready = edit.status === 'ready' || edit.status === 'left-as-shot';
  const lines = autoLines(auto?.recipe, edit.autoParts);
  const off = offParts(edit.autoParts);
  const strength = Number.isFinite(edit.strength) ? edit.strength : 1;
  const hand = auto ? handChanges(edit.recipe, auto.recipe, strength, off) : {};
  const anyOn = lines.some((line) => line.on);

  const draft = (nextStrength: number, nextOff: readonly AutoPartId[]) => {
    if (auto) onDraft(autoDraft(auto.recipe, nextStrength, nextOff, hand));
  };
  const flip = (line: AutoLine) => {
    draft(strength, setPartOff(off, line.part, !line.on));
    engine.setAutoPart(photo.id, line.part, !line.on);
    onCommit?.();
  };
  const all = (on: boolean) => {
    const parts = usedParts(lines);
    draft(strength, on ? [] : parts);
    engine.setAutoParts(photo.id, parts, on);
    onCommit?.();
  };

  // Auto for this photo only: the batch's own edit, at full Strength with every part on (one Undo step, never the batch).
  const working = edit.status === 'developing' || edit.status === 'editing';
  const atFull = !!auto && ready && strength >= 0.995 && off.length === 0 && auto.verdict !== 'left-as-shot';
  const autoThis = () => {
    if (auto) onDraft(autoDraft(auto.recipe, 1, [], hand));
    engine.autoEdit(photo.id);
    onCommit?.();
  };

  const heading = !auto ? T.autoNotYet
    : lines.length === 0 || auto.verdict === 'left-as-shot' ? T.autoLeftAlone
      : lines.length === 1 ? T.autoMadeOne : say('autoMadeChanges', { count: lines.length });
  const subject = auto?.subject;
  const sure = subject && subject.confidence !== 'low' && subject.method !== 'none';
  const level = subject?.confidence === 'high' ? T.confidenceHigh : T.confidenceMedium;

  return (
    <div className="v3-auto-tab" data-testid="v3-auto-tab">
      <Section title={T.autoSectionDid} testId="v3-auto-did">
      <div className="v3-auto-head">
        <h4 className="v3-auto-verdict" data-testid="v3-auto-verdict">{heading}</h4>
        <button type="button" className="v3-button v3-auto-this" data-testid="v3-auto-this" onClick={autoThis}
          disabled={working || atFull} title={atFull ? T.autoThisDone : T.autoThisTip} aria-describedby={`${hintId}-auto`}>
          <Icon name="modeCopilot" /><span>{T.autoThis}</span>
        </button>
        <span id={`${hintId}-auto`} hidden>{atFull ? T.autoThisDone : T.autoThisTip}</span>
        {lines.length > 0 && (
          <button type="button" className="v3-link-button" disabled={!ready} onClick={() => all(!anyOn)} data-testid="v3-auto-all">
            {anyOn ? T.autoTurnAllOff : T.autoTurnAllOn}
          </button>
        )}
      </div>
      {auto?.verdict === 'left-as-shot' && known(auto.reason) && <p className="v3-muted">{known(auto.reason)}</p>}
      {!auto && (edit.status === 'none' || edit.status === 'queued' || edit.status === 'failed') && (
        <button type="button" className="v3-button" onClick={() => engine.editNow(photo.id)}>{T.autoEditNow}</button>
      )}

      {lines.length > 0 && (
        <ul className="v3-auto-lines" aria-label={T.tabAuto}>
          {lines.map((line) => {
            const value = lineValue(line);
            return (
              <li key={line.part}>
                <button type="button" role="switch" aria-checked={line.on} className="v3-auto-switch" disabled={!ready}
                  onClick={() => flip(line)} data-part={line.part} title={T.autoSwitchTip}>
                  <span className="v3-switch-track" aria-hidden="true"><span className="v3-switch-thumb" /></span>
                  <span className="v3-auto-line-text">
                    <span className="v3-auto-line-title">{T[line.titleKey as TextKey]}{value && <b className="v3-auto-value"> {value}</b>}</span>
                    <span className="v3-auto-line-reason">{known(line.reasonKey)}</span>
                  </span>
                  <span className="v3-switch-word" aria-hidden="true">{line.on ? T.switchOn : T.switchOff}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {auto && (
        <DraftSlider label={T.strength} hint={T.strengthTip} value={Math.round(strength * 100)} disabled={!ready}
          onStart={() => engine.setInteracting(true)}
          onDraft={(value) => draft(value / 100, off)}
          onCommit={(value) => { engine.setInteracting(false); if (Math.abs(value / 100 - strength) > 0.004) engine.setStrength(photo.id, value / 100); onCommit?.(); }} />
      )}
      </Section>

      {auto && <Section title={T.autoSectionSubject} testId="v3-auto-subject-section"><p className="v3-auto-subject">{sure ? say('autoSubjectFound', { level }) : T.autoSubjectLow}</p></Section>}
      {auto && <TunedLine engine={engine} photo={photo} onCommit={onCommit} />}

      {auto && ready && edit.recipe && <BrightParts engine={engine} photo={photo} onDraft={onDraft} onCommit={onCommit} />}

      <ChecksList checks={checks} overlay={overlay} onOverlay={onOverlay} sky={sky} recipe={edit.recipe}
        onFix={(patch) => { if (edit.recipe) onDraft({ ...edit.recipe, ...patch }); engine.updateRecipe(photo.id, patch); onCommit?.(); }} />

      {/* Only once Settings › Your own AI is set up; asks only on a press, after its own agreement. */}
      {auto && ready && <SecondOpinion key={photo.id} engine={engine} photo={photo} onCommit={onCommit} />}
    </div>
  );
}

/**
 * A 0–100% slider that sends a draft on every move and commits once on release (pointer up, key up, blur): one Undo
 * step. Home and End go to the ends; the value is said in words for screen readers.
 */
export function DraftSlider({ label, hint, value, disabled, onStart, onDraft, onCommit }: {
  label: string;
  hint?: string;
  value: number;
  disabled?: boolean;
  onStart?: () => void;
  onDraft: (value: number) => void;
  onCommit: (value: number) => void;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const [shown, setShown] = useState(value);
  const moving = useRef(false);
  useEffect(() => { if (!moving.current) setShown(value); }, [value]);
  const commit = () => {
    if (!moving.current) return;
    moving.current = false;
    onCommit(shown);
  };
  return (
    <div className="v3-slider v3-strength" data-testid="v3-strength">
      <div className="v3-slider-head">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id}>{percent(shown)}</output>
      </div>
      <input id={id} type="range" className="inflight-slider" min={0} max={100} step={1} value={shown} disabled={disabled}
        aria-valuetext={percent(shown)} aria-describedby={hint ? hintId : undefined}
        onChange={(event) => {
          if (!moving.current) { moving.current = true; onStart?.(); }
          const next = Number(event.currentTarget.value);
          setShown(next);
          onDraft(next);
        }}
        onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
      {hint && <span id={hintId} className="v3-sr-only">{hint}</span>}
    </div>
  );
}

/**
 * Bright parts, on the Auto tab where the photo is first judged (owner, 30 Nov: "some of the processed puffins look a bit
 * like too much highlights, but I can't seem to correct"): Highlights and Whites, the same sliders as Adjust › Light,
 * each one Undo step on release. Highlights at its far end brings the brightest parts down by 60%; Whites then moves the
 * white point. Detail Auto's highlight shoulder already compressed is not invented back.
 */
function BrightParts({ engine, photo, onDraft, onCommit }: Pick<AutoTabProps, 'engine' | 'photo' | 'onDraft' | 'onCommit'>) {
  const { calmReadouts } = useV3Settings();
  const recipe = photo.edit.recipe;
  const base = autoBase(photo.edit);
  return (
    <section className="v3-bright-parts" aria-labelledby="v3-bright-title" data-testid="v3-auto-bright">
      <h4 id="v3-bright-title" className="v3-small-heading">{T.brightTitle}</h4>
      <p className="v3-hint">{T.brightHint}</p>
      {BRIGHT_SLIDERS.map((spec) => (
        <AdjustSlider key={spec.field} spec={spec} recipe={recipe} base={base} disabled={!recipe} calm={calmReadouts} actions={{
          onStart: () => engine.setInteracting(true),
          onDraft: (s, value) => { if (recipe) onDraft({ ...recipe, ...sliderPatch(s, value) }); },
          onCommit: (s, value) => {
            engine.setInteracting(false);
            const v = sliderAt(s, value);
            namedStep(engine, photo.id, say('histSlider', { name: T[s.label], value: signedValue(v) }), () => engine.updateRecipe(photo.id, sliderPatch(s, v)));
            onCommit?.();
          },
          onEnd: () => { engine.setInteracting(false); onDraft(null); },
        }} />
      ))}
    </section>
  );
}

/**
 * "Tuned to your last 23 edits on Nikon Z 8" with a Reset (one Undo step), when Learn from my edits laid the person's own
 * correction on top of Auto for this photo (editLearning.ts). Nothing shows when it did not, or once it is reset or undone.
 */
function TunedLine({ engine, photo, onCommit }: Pick<AutoTabProps, 'engine' | 'photo' | 'onCommit'>) {
  useSyncExternalStore(subscribeTuning, tuningVersion, tuningVersion);
  useEditHistory();
  const tipId = useId();
  const tuning = tuningFor(photo);
  if (!tuning) return null;
  return (
    <Section title={T.autoSectionLearning} testId="v3-auto-learning">
    <p className="v3-auto-tuned" data-testid="v3-auto-tuned">
      <span>{tuning.samples > 0 ? say('learnTuned', { count: tuning.samples, camera: tuning.camera }) : T.learnTunedStep}</span>{' '}
      {/* "Reset" alone does not say what it resets: the tip is its description too, for keyboard and screen readers, not only a mouse hover. */}
      <button type="button" className="v3-link-button" title={T.learnTunedResetTip} aria-describedby={tipId} data-testid="v3-auto-tuned-reset"
        onClick={() => { resetTuning(engine, photo); onCommit?.(); }}>{T.learnTunedReset}</button>
      <span id={tipId} className="v3-sr-only">{T.learnTunedResetTip}</span>
    </p>
    </Section>
  );
}
