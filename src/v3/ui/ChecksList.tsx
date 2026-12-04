/**
 * Checks on the Auto tab: Focus, Light and Colour, each with an icon AND a word for its verdict (never colour alone),
 * one plain line, up to two notes, and "Show" for its evidence on the photo (one overlay at a time). When the sky looks
 * clipped the Light line offers "Fix": a popover with the measured shares and one Apply (one Undo step).
 */
import { colourText } from '../../i18n/areas/colour';
import { updateSettings, useV3Settings } from './settings';
import { useEffect, useRef, useState } from 'react';
import { CHECK_STATUS_MARK, type CheckLine, type PhotoCheck } from '../../core/photoChecks';
import { adviceStep, type EditAdvice } from '../../core/explainEdit';
import { planSkyFix, type SkyClipReport, type SkyFixPlan } from '../../core/clippedSky';
import type { PhotoEdit } from '../../core/photoEdits';
import { shareSaid } from './Histogram';
import type { OverlayId } from './overlays';
import { T, known, say, type TextKey } from './text';
import { language } from '../../i18n/messages';

const CAST: Record<string, TextKey> = { warm: 'castWarm', cool: 'castCool', green: 'castGreen', magenta: 'castMagenta' };
const FAMILY: Record<string, TextKey> = {
  red: 'familyRed', orange: 'familyOrange', brown: 'familyBrown', yellow: 'familyYellow', lime: 'familyLime', green: 'familyGreen',
  teal: 'familyTeal', blue: 'familyBlue', purple: 'familyPurple', pink: 'familyPink',
};

/** core's English share words ("6%", "less than 0.1%") said in the session's language. */
function shareWord(value: string): string {
  const tiny = /^less than ([\d.]+)%$/.exec(value);
  if (tiny) return say('shareTiny', { value: tiny[1] });
  const plain = /^([\d.]+)%$/.exec(value);
  return plain ? say('shareValue', { value: plain[1] }) : value;
}

/** A check line in words: its key filled with its values, each value worded too (shares, cast direction, colours). */
export function lineText(line: CheckLine): string {
  const template = known(line.key);
  if (!template) return '';
  const values: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(line.values ?? {})) {
    if (name === 'share' && typeof value === 'string') values[name] = shareWord(value);
    else if (name === 'direction' && typeof value === 'string') values[name] = CAST[value] ? T[CAST[value]] : value;
    else if ((name === 'colours' || name === 'first' || name === 'second') && typeof value === 'string') {
      values[name] = value.split(', ').map((family) => (FAMILY[family] ? T[FAMILY[family]] : family)).join(', ');
    } else values[name] = value;
  }
  return say(line.key as TextKey, values);
}

const CONTROL: Record<EditAdvice['field'], TextKey> = { exposure: 'sliderExposure', highlights: 'sliderHighlights', shadows: 'sliderShadows' };
const signed = new Intl.NumberFormat(language, { signDisplay: 'always', minimumFractionDigits: 1, maximumFractionDigits: 2 });

/** X10: the reason in words with its measured number, and the words of its one step. */
export function adviceText(advice: EditAdvice): { why: string; apply: string } {
  const amount = signed.format(advice.delta).replace('-', '\u2212');
  const values: Record<string, string | number> = { amount };
  if (advice.values.stops !== undefined) values.stops = advice.values.stops;
  if (advice.values.share !== undefined) values.share = shareSaid(advice.values.share);
  return { why: say(advice.key, values), apply: say('explainApply', { control: T[CONTROL[advice.field]], amount }) };
}

const TITLE: Record<PhotoCheck['id'], TextKey> = { focus: 'checkFocus', light: 'checkLight', colour: 'checkColour' };

export function ChecksList({ checks, overlay, onOverlay, sky, recipe, onFix }: {
  checks: readonly PhotoCheck[];
  overlay: OverlayId | null;
  onOverlay: (id: OverlayId) => void;
  sky: SkyClipReport | null;
  recipe: PhotoEdit | null;
  /** Applies the fix as one Undo step. */
  onFix: (patch: Partial<PhotoEdit>) => void;
}) {
  const [fixOpen, setFixOpen] = useState(false);
  const { mainColours } = useV3Settings();
  const plan = sky && recipe ? planSkyFix(sky, recipe) : null;
  return (
    <section className="v3-checks" aria-labelledby="v3-checks-title" data-testid="v3-checks">
      <h3 id="v3-checks-title" className="v3-small-heading">{T.checksTitle}</h3>
      <ul>
        {checks.map((check) => {
          const mark = CHECK_STATUS_MARK[check.status];
          const showable = Boolean(check.evidence);
          const showing = overlay === check.id;
          const skyPlan = check.action === 'skyFix' && sky ? plan : null;
          return (
            <li key={check.id} className={`v3-check-line is-${check.status}`} data-check={check.id}>
              <span className="v3-check-mark" aria-hidden="true">{mark.icon}</span>
              <div className="v3-check-text">
                <p><strong>{T[TITLE[check.id]]}</strong> · <span className="v3-check-word">{known(mark.wordKey)}</span></p>
                <p>{lineText(check.line)}</p>
                {check.notes.map((note, index) => <p key={index} className="v3-muted">{lineText(note)}</p>)}
                {check.advice && recipe && !skyPlan && (
                  <p data-testid={`v3-check-why-${check.id}`}>{adviceText(check.advice).why}</p>
                )}
                {check.id === 'colour' && (
                  <>
                    <label className="v3-switch-row">
                      <input type="checkbox" role="switch" checked={mainColours} data-testid="v3-edit-main-colours"
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          updateSettings((now) => ({ ...now, mainColours: checked }));
                        }} />
                      <span>{colourText.mainColours}</span>
                      <span className="v3-switch-word" aria-hidden="true">{mainColours ? '✓' : ''}</span>
                    </label>
                    {mainColours && (check.palette?.length ? (
                      <ul role="list" aria-label={colourText.mainColours} data-testid="v3-main-colour-list">
                        {check.palette.map(({ family, strength, share }) => (
                          <li key={family}>{colourText.paletteItem(colourText.family[family], colourText.strength[strength], colourText.share(100 * share))}</li>
                        ))}
                      </ul>
                    ) : <p className="v3-muted">{colourText.unavailable}</p>)}
                  </>
                )}
              </div>
              <div className="v3-check-actions">
                {showable && (
                  <button type="button" className="v3-chip" aria-pressed={showing} onClick={() => onOverlay(check.id)} data-testid={`v3-check-show-${check.id}`}>
                    {showing ? T.checkHide : T.checkShow}
                  </button>
                )}
                {check.advice && recipe && !skyPlan && (
                  <button type="button" className="v3-chip is-strong" data-testid={`v3-check-step-${check.id}`}
                    onClick={() => onFix(adviceStep(check.advice!, recipe))}>{adviceText(check.advice).apply}</button>
                )}
                {skyPlan && (
                  <button type="button" className="v3-chip is-strong" aria-expanded={fixOpen} aria-haspopup="dialog" onClick={() => setFixOpen((open) => !open)}
                    data-testid="v3-sky-fix-open">
                    {skyPlan.empty ? T.filterReview : T.skyFix}
                  </button>
                )}
              </div>
              {sky && skyPlan && fixOpen && (
                <SkyFix report={sky} plan={skyPlan} showing={overlay === 'sky'} onShow={() => onOverlay('sky')}
                  onApply={(patch) => { onFix(patch); setFixOpen(false); }} onClose={() => setFixOpen(false)} />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** "Sky clipped · Fix": what was measured, what the fix does and does not do, Apply as one Undo, Show the blown part. */
export function SkyFix({ report, plan, showing, onShow, onApply, onClose }: {
  report: SkyClipReport;
  plan: SkyFixPlan;
  showing: boolean;
  onShow: () => void;
  onApply: (patch: Partial<PhotoEdit>) => void;
  onClose: () => void;
}) {
  const actions = plan.steps.filter((step) => step.applied);
  const notes = plan.steps.filter((step) => !step.applied && step.id !== 'recover');
  const darkenOnly = actions.length === 1 && actions[0].id === 'darken';
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector<HTMLButtonElement>('button')?.focus(); }, []);
  const share = (value: number) => shareSaid(value);
  const head = report.scope === 'frame' ? 'frameLooksWhite' : report.scope === 'sky-approximate' ? 'skyLooksWhiteApprox' : 'skyLooksWhite';
  return (
    <div className="v3-popover v3-sky-fix" role="dialog" aria-label={say(head, { share: share(report.shares.looksWhite) })} ref={box} data-testid="v3-sky-fix"
      onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
      <p><strong>{say(head, { share: share(report.shares.looksWhite) })}</strong></p>
      {actions.length > 0 && (
        <ul>{actions.map((step) => (
          <li key={step.id} data-applied="yes">{say(step.key as TextKey, { share: share(step.share) })}</li>
        ))}</ul>
      )}
      {notes.map((step) => (
        <p key={step.id} className="v3-muted" data-applied="no">{say(step.key as TextKey, { share: share(step.share) })}</p>
      ))}
      {plan.empty && <p className="v3-muted">{T.skyFixNothing}</p>}
      <div className="v3-row">
        {!plan.empty && (
          <button type="button" className="v3-primary" data-testid="v3-sky-fix-apply"
            onClick={() => onApply(plan.masks ? { ...plan.patch, masks: plan.masks } : plan.patch)}>{darkenOnly ? T.skyFixApplyDarken : T.skyFixApply}</button>
        )}
        {report.shares.blown > 0 && (
          <button type="button" className="v3-button" aria-pressed={showing} onClick={onShow}>{say('skyFixShow', { share: share(report.shares.blown) })}</button>
        )}
        <button type="button" className="v3-button v3-quiet" onClick={onClose}>{T.skyFixClose}</button>
      </div>
    </div>
  );
}
