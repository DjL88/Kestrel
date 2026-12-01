/**
 * Beside the picture on Edit best: what the automatic edit did (with its numbers), how the subject was found, the
 * Strength slider, a short Fine-tune section, and Undo / Redo / Reset to original. Every change is one Undo step.
 */
import type { V3Engine, V3Photo } from '../contract';
import { CommitSlider } from './CommitSlider';
import { Icon } from './Icons';
import { SLIDERS, sliderPatch, sliderValue } from './sliders';
import { T, known, percent, say, signedValue } from './text';

export function EditPanel({ engine, photo, strength }: {
  engine: V3Engine;
  photo: V3Photo;
  /** The engine's strength of the automatic edit, as a percentage. */
  strength: number;
}) {
  const { edit } = photo;
  const auto = edit.auto;
  const ready = edit.status === 'ready' || edit.status === 'left-as-shot';
  return (
    <div className="v3-edit-panel">
      <section aria-labelledby="v3-did-title">
        <h2 id="v3-did-title" className="v3-small-heading">{T.whatItDid}</h2>
        {auto ? <WhatItDid photo={photo} /> : <p className="v3-muted">{edit.status === 'none' ? T.statusNone : T.waitingTurn}</p>}
      </section>

      <section aria-label={T.strength} className="v3-panel-block">
        <CommitSlider label={T.strength} min={0} max={100} step={1} value={strength} format={percent} disabled={!ready || !auto}
          onCommit={(value) => engine.setStrength(photo.id, value / 100)} />
      </section>

      <section aria-labelledby="v3-tune-title" className="v3-panel-block">
        <h2 id="v3-tune-title" className="v3-small-heading">{T.fineTune}</h2>
        {SLIDERS.map((spec) => (
          <CommitSlider key={spec.field} label={T[spec.label]} min={spec.min} max={spec.max} step={spec.step}
            value={sliderValue(edit.recipe, spec.field)} format={signedValue} disabled={!ready || !edit.recipe}
            onCommit={(value) => engine.updateRecipe(photo.id, sliderPatch(spec, value))} />
        ))}
      </section>

      <div className="v3-row v3-history">
        <button type="button" className="v3-button" disabled={!ready} aria-keyshortcuts="Control+Z" onClick={() => engine.undo(photo.id)}>
          <Icon name="undo" /><span>{T.undo}</span>
        </button>
        <button type="button" className="v3-button" disabled={!ready} aria-keyshortcuts="Control+Shift+Z" onClick={() => engine.redo(photo.id)}>
          <Icon name="redo" /><span>{T.redo}</span>
        </button>
        <button type="button" className="v3-button v3-quiet" disabled={!ready} onClick={() => engine.resetEdit(photo.id)}>
          <Icon name="reset" /><span>{T.resetOriginal}</span>
        </button>
      </div>
    </div>
  );
}

function WhatItDid({ photo }: { photo: V3Photo }) {
  const auto = photo.edit.auto!;
  const verdict = auto.verdict === 'improved' ? T.verdictImproved : auto.verdict === 'looks-good' ? T.verdictLooksGood : T.verdictLeftAsShot;
  const reason = auto.verdict === 'left-as-shot' ? known(auto.reason) : null;
  const steps = auto.steps
    .map((step) => ({ text: known(step.key), value: step.value }))
    .filter((step): step is { text: string; value: number | undefined } => Boolean(step.text));
  const subject = auto.subject;
  const trusted = subject && subject.confidence !== 'low' && subject.method !== 'none';
  const method = !trusted ? T.subjectNone
    : subject.method === 'focus-and-separation' ? T.subjectFocusAndSeparation
      : subject.method === 'focus-box' ? T.subjectFocusBox
        : subject.method === 'subject-outline' ? T.subjectOutlined : T.subjectSharpRegion;
  const level = subject?.confidence === 'high' ? T.confidenceHigh : subject?.confidence === 'medium' ? T.confidenceMedium : T.confidenceLow;
  return (
    <>
      <p className="v3-verdict"><strong>{verdict}</strong>{reason && <span>: {reason}</span>}</p>
      {steps.length > 0 && (
        <ul className="v3-steps-list">
          {steps.map((step, index) => (
            <li key={`${step.text}-${index}`}>
              <Icon name="tick" size={14} /><span>{step.text}</span>
              {step.value !== undefined && Number.isFinite(step.value) && <span className="v3-step-value">{signedValue(step.value)}</span>}
            </li>
          ))}
        </ul>
      )}
      <p className="v3-subject">
        <Icon name="mask" size={14} /><span>{method}</span>
        {trusted && <span className="v3-muted"> · {say('subjectSure', { level })} · {say('subjectCoverage', { percent: Math.max(1, Math.round(subject.coverage * 100)) })}</span>}
      </p>
      {photo.found?.analysedIn && (
        <p className="v3-muted" data-testid="v3-analysed-in" data-place={photo.found.analysedIn}>
          {photo.found.analysedIn === 'cloud' ? T.analysedCloud : photo.found.analysedIn === 'both' ? T.analysedBoth : T.analysedDevice}
        </p>
      )}
    </>
  );
}
