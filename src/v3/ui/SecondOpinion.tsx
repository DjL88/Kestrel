/**
 * Edit › Auto › Second opinion from the person's own AI (BYO AI, PRODUCT-SPEC §5). Shown only once Settings › Your own
 * AI is set up. Nothing is sent until the person agrees to send a preview to the named host (here or in Settings; the
 * same agreement). Then one press asks:
 *
 * - The preview is the photo's exact picture on screen, redrawn on a canvas at 1,024 px at most: never the original, and
 *   no location, camera details or file name.
 * - The AI only describes and suggests; the suggestion is held to the nine allowed sliders, one small step, V3's ranges
 *   (`secondOpinionPatch`). The person Applies it as **one** Undo step, or ignores it. The AI never edits by itself.
 * - People are never named or described (the prompt, `aiReviewPrompt`).
 * - If the photo changes after the AI looked, Apply is refused and the person is asked to ask again.
 * - Offline, an AI on another computer is not tried: the card says so and Ask waits for the connection.
 * - More than one provider (Settings): asked one at a time in the person's order, only those they have allowed. If one
 *   says its credit has run out or the key is refused, the next is asked, and a note says so, then goes after a while.
 */
import { useEffect, useRef, useState } from 'react';
import { AI_REVIEW_CONSENT_VERSION, AI_REVIEW_EDGE, aiReviewPrompt, type AiReview } from '../../core/aiReview';
import { languageOption } from '../../core/locale';
import type { PhotoEdit } from '../../core/photoEdits';
import { aiReviewText as A } from '../../i18n/areas/aiReview';
import { language } from '../../i18n/messages';
import { askInOrder } from '../../core/byoAi';
import { askForReview, consentFor, destinationHost, staysOnThisComputer } from '../../providers/aiProviders';
import { byoAiSettings, saveByoEntry, useByoEntries, useByoKeysVersion } from '../../providers/byoSettings';
import type { V3Engine, V3Photo } from '../contract';
import { namedStep } from './historyStore';
import { aiErrorWords, entryAgreed, entryReady, movedOnBecause, movedOnWords, recipeKey, secondOpinionLines, secondOpinionPatch } from './ownAi';
import { T, say } from './text';
import { useOnline } from './useAccount';

type Opinion =
  | { phase: 'idle' }
  | { phase: 'asking' }
  | { phase: 'ready'; review: AiReview; patch: Partial<PhotoEdit>; lines: string[]; seen: string; movedOn: string | null }
  | { phase: 'failed'; message: string }
  | { phase: 'applied' };

/** The exact picture as a small JPEG (base64), redrawn on a canvas so it carries no metadata. Null when not ready. */
export function previewFromBitmap(bitmap: ImageBitmap | null): string | null {
  if (!bitmap || typeof document === 'undefined') return null;
  const edge = Math.max(bitmap.width, bitmap.height) || 1;
  const scale = Math.min(1, AI_REVIEW_EDGE / edge);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  if (canvas.width < 16 || canvas.height < 16) return null;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85).split(',')[1] || null;
}

/**
 * The last answer, kept for one photo so it survives switching to Adjust to look and back (the tab remounts). Only one
 * photo's answer is kept; opening another photo starts afresh.
 */
let kept: { photoId: string; opinion: Opinion } | null = null;

export function SecondOpinion({ engine, photo, onCommit }: { engine: V3Engine; photo: V3Photo; onCommit?: () => void }) {
  useByoKeysVersion();
  // The person's providers that can be asked, in their order; the first allowed one is asked first.
  const ready = useByoEntries().filter((entry) => entryReady(entry));
  const [opinion, setShown] = useState<Opinion>(() => (kept?.photoId === photo.id && kept.opinion.phase !== 'asking' ? kept.opinion : { phase: 'idle' }));
  const setOpinion = (next: Opinion) => { kept = { photoId: photo.id, opinion: next }; setShown(next); };
  const abort = useRef<AbortController | null>(null);
  // Leaving (another tab or photo) cancels a question still waiting; nothing arrives later to change the photo.
  useEffect(() => () => abort.current?.abort(), []);
  const online = useOnline();
  const [movedNote, setMovedNote] = useState<string | null>(null);
  // The note that the next provider was asked goes after a while: nothing stays on screen for good.
  useEffect(() => { if (!movedNote) return undefined; const timer = setTimeout(() => setMovedNote(null), 10_000); return () => clearTimeout(timer); }, [movedNote]);
  if (!ready.length) return null;

  const allowed = ready.filter((entry) => entryAgreed(entry));
  // Before any agreement: the first provider in the order, whose agreement is asked for here.
  const first = allowed[0] ?? ready[0];
  const settings = byoAiSettings(first);
  const host = destinationHost(settings);
  const agreed = allowed.length > 0;
  const recipe = photo.edit.recipe;
  // Offline, an AI on another computer cannot be asked: said before anything is tried, and Ask waits. A model on this
  // computer (Ollama, LM Studio) is still asked.
  const reachable = (entry: typeof first) => online || staysOnThisComputer(byoAiSettings(entry));
  const unreachable = agreed && !allowed.some(reachable);

  const ask = async () => {
    if (!recipe) return;
    const jpeg = previewFromBitmap(engine.exactBitmap(photo.id));
    if (!jpeg) { setOpinion({ phase: 'failed', message: T.ownAiNotReady }); return; }
    const controller = new AbortController();
    abort.current?.abort();
    abort.current = controller;
    const seen = recipeKey(recipe);
    setOpinion({ phase: 'asking' });
    const prompt = aiReviewPrompt(languageOption(language).englishName, []);
    // One at a time in the person's order; only those allowed and reachable. Moves on only for credit or the key.
    const result = await askInOrder(allowed, (entry) => entryAgreed(entry) && reachable(entry),
      (entry) => askForReview(byoAiSettings(entry), AI_REVIEW_CONSENT_VERSION, prompt, jpeg, controller.signal), movedOnBecause);
    if (controller.signal.aborted) return;
    const moved = movedOnWords(result);
    setMovedNote(moved);
    if (!result.ok) { setOpinion({ phase: 'failed', message: aiErrorWords(result.error) }); return; }
    const patch = secondOpinionPatch(recipe, result.value.suggestion);
    setOpinion({ phase: 'ready', review: result.value, patch, lines: secondOpinionLines(recipe, patch), seen, movedOn: moved });
  };

  const apply = () => {
    if (opinion.phase !== 'ready') return;
    if (recipeKey(photo.edit.recipe) !== opinion.seen) { setOpinion({ phase: 'failed', message: T.ownAiStale }); return; }
    // One Undo step, named in Edit history.
    namedStep(engine, photo.id, T.ownAiStep, () => engine.updateRecipe(photo.id, opinion.patch));
    onCommit?.();
    setOpinion({ phase: 'applied' });
  };

  return (
    <section className="v3-second-opinion" aria-labelledby="v3-second-opinion-title" data-testid="v3-second-opinion">
      <h4 id="v3-second-opinion-title" className="v3-small-heading">{A.title}</h4>
      {!agreed && <>
        <p className="v3-muted" data-testid="v3-second-opinion-consent">{staysOnThisComputer(settings) ? A.consentLocal(host) : A.consentCloud(host)}</p>
        <button type="button" className="v3-button" data-testid="v3-second-opinion-agree"
          onClick={() => saveByoEntry({ ...first, consent: consentFor(AI_REVIEW_CONSENT_VERSION, settings) })}>{A.agree}</button>
      </>}
      {agreed && opinion.phase !== 'asking' && (
        <button type="button" className="v3-button" data-testid="v3-second-opinion-ask" disabled={!recipe || unreachable} onClick={() => void ask()}>{A.ask}</button>
      )}
      {agreed && unreachable && <p role="status" className="v3-muted" data-testid="v3-second-opinion-offline">{say('offlineOwnAi', { host })}</p>}
      {opinion.phase === 'asking' && (
        <p role="status" className="v3-second-opinion-asking">
          {A.asking}{' '}
          <button type="button" className="v3-link-button" onClick={() => { abort.current?.abort(); setOpinion({ phase: 'idle' }); }}>{A.cancel}</button>
        </p>
      )}
      {movedNote && <p role="status" className="v3-muted" data-testid="v3-second-opinion-moved">{movedNote}</p>}
      {opinion.phase === 'failed' && <p role="status" className="v3-muted" data-testid="v3-second-opinion-message">{opinion.message}</p>}
      {opinion.phase === 'applied' && <p role="status" className="v3-muted" data-testid="v3-second-opinion-message">{A.applied}</p>}
      {opinion.phase === 'ready' && (
        <div className="v3-second-opinion-result" data-testid="v3-second-opinion-result">
          <p className="v3-small-heading">{A.summary}</p>
          {opinion.review.summary && <p>{opinion.review.summary}</p>}
          {opinion.review.points.length > 0 && (
            <ul>{opinion.review.points.map((point, index) => <li key={index}><b>{A.issue[point.issue]}:</b> {point.detail}</li>)}</ul>
          )}
          <p className="v3-small-heading">{A.suggested}</p>
          {opinion.lines.length > 0
            ? <ul data-testid="v3-second-opinion-changes">{opinion.lines.map((line) => <li key={line}>{line}</li>)}</ul>
            : <p className="v3-muted">{A.noChanges}</p>}
          <p className="v3-muted">{A.draftNote}</p>
          <div className="v3-own-ai-actions">
            {opinion.lines.length > 0 && <button type="button" className="v3-button" data-testid="v3-second-opinion-apply" onClick={apply}>{A.apply}</button>}
            <button type="button" className="v3-shell-button" onClick={() => setOpinion({ phase: 'idle' })}>{A.dismiss}</button>
          </div>
        </div>
      )}
    </section>
  );
}
