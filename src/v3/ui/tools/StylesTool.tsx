/**
 * Edit › More › Styles: looks put on top of Auto (src/core/styles.ts). This photo's genres first (from what the
 * pipeline found; nothing is guessed when it is unknown), then the rest. Each style has a small, approximate preview made
 * on this photo's own thumbnail, a name and where it came from in words (Mine, Built in, Community, N people), never
 * colour alone. Apply is one engine call, so one Undo step; Strength is one more. Your own styles are kept on this
 * device; Export and Import move them as a small JSON file of names and numbers. A community styles pack (owner-approved,
 * tools/styles) can be imported the same way and is used fully offline.
 *
 * Styles with areas (owner, 1 Dec 2026): a style may also adjust the subject, the background or the sky (styleAreas.ts),
 * found again on each photo and placed in the same one engine call. A step that cannot be placed on this photo (no
 * subject, or one found only roughly) is skipped and said in words. The Library (StylesLibrary.tsx) lists reviewed
 * shared styles, kept on the device for offline use, and shares one of yours only after you agree.
 *
 * Hovering or focusing a style shows the photo as it is now in its preview, labelled Before in words (B4). Colour LUTs
 * (.cube) are behind their own disclosure here (LutSection.tsx, B6).
 */
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { framingKey } from '../../../core/maskTypes';
import { applyPhotoEdit, type PhotoEdit } from '../../../core/photoEdits';
import { DEFAULT_FRAMING } from '../../../core/photoFraming';
import {
  areaStepsFromRecipe, areasStillApplied, isStyleAreaMask, planStyleAreas, type AreaPlan,
} from '../../../core/styleAreas';
import {
  AREA_STYLES, BUILT_IN_STYLES, applyStyle, autoBaseline, deltaFromEdit, exportMyStyles, genresForPhoto, importMyStyles, orderStyles,
  parseMyStyles, parseStylesPack, previewRecipe, removeMyStyle, renameMyStyle, saveMyStyle, serialiseMyStyles, stillApplied,
  styledPatch, type AppliedStyle, type Style, type StylesPack,
} from '../../../core/styles';
import { saveOneFile } from '../../../providers/v3Save';
import { CommitSlider } from '../CommitSlider';
import type { EditTabSlotProps } from '../editTabSlots';
import { cachedLibrary } from '../styleLibraryClient';
import { T, percent, say } from '../text';
import { LutSection } from './LutSection';
import { StylesLibrary } from './StylesLibrary';
import { AREA_WORDS, SKIP_WORDS, areasLine, genreWord, sourceWord, styleName } from './styleWords';
import { ToolFrame } from './toolKit';

export { genreWord };

const MINE_KEY = 'kestrel.v3.styles.mine';
const PACK_KEY = 'kestrel.v3.styles.pack';
const PREVIEW_PX = 64;

const read = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string | null) => {
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* storage off: kept for this session only */ }
};
const newId = () => `mine-${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 12) : Date.now().toString(36)}`;

/** The style on each photo, kept while the app is open, so Strength recomputes from the same base. */
const appliedByPhoto = new Map<string, AppliedStyle>();

/** Small previews of each style on this photo's thumbnail (style sliders only; approximate by design). */
function usePreviews(thumbUrl: string | null | undefined, recipe: EditTabSlotProps['recipe'], styles: readonly Style[]): Map<string, string> {
  const [out, setOut] = useState<Map<string, string>>(new Map());
  const key = styles.map((s) => s.id).join('|');
  useEffect(() => {
    if (!thumbUrl || typeof document === 'undefined') return;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      const scale = PREVIEW_PX / Math.max(img.naturalWidth || 1, img.naturalHeight || 1);
      const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
      const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, w, h);
      let source: ImageData;
      try { source = ctx.getImageData(0, 0, w, h); } catch { return; }
      const next = new Map<string, string>();
      for (const style of styles) {
        const pixels = new Uint8ClampedArray(source.data);
        applyPhotoEdit(pixels, previewRecipe(recipe, styledPatch({ values: {} }, style, 1)));
        ctx.putImageData(new ImageData(pixels, w, h), 0, 0);
        next.set(style.id, canvas.toDataURL('image/jpeg', 0.8));
      }
      setOut(next);
    };
    img.src = thumbUrl;
    return () => { cancelled = true; };
    // Previews follow the photo and the list, not every slider move.
  }, [thumbUrl, key]);
  return out;
}

export function StylesTool({ engine, id, photo, recipe, onBack }: EditTabSlotProps & { onBack: () => void }) {
  const [mine, setMine] = useState<Style[]>(() => parseMyStyles(read(MINE_KEY)));
  const [pack, setPack] = useState<StylesPack | null>(() => { const t = read(PACK_KEY); return t ? parseStylesPack(t) : null; });
  const [library, setLibrary] = useState<Style[]>(() => cachedLibrary()?.styles ?? []);
  const [applied, setApplied] = useState<AppliedStyle | null>(() => appliedByPhoto.get(id) ?? null);
  const [skipped, setSkipped] = useState<AreaPlan['skipped']>([]);
  const [name, setName] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<Style | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  /** Where keyboard focus goes after Rename, Delete or Cancel removes the focused button (a CSS selector in this tool). */
  const [focusTo, setFocusTo] = useState<string | null>(null);
  useEffect(() => {
    if (!focusTo) return;
    const tool = document.querySelector('[data-testid="v3-tool-styles"]');
    const target = tool?.querySelector<HTMLElement>(focusTo);
    // A row inside the closed "Other styles" is not focusable: fall back to Import, which is always there.
    (target && target.getClientRects().length ? target : tool?.querySelector<HTMLElement>('[data-testid="v3-style-import"]'))?.focus();
    setFocusTo(null);
  }, [focusTo]);
  const escapeTo = (cancel: () => void) => (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation(); // Esc closes this question only, not the whole Styles tool
    cancel();
  };
  const cancelRename = (id: string) => { setRenaming(null); setFocusTo(`[data-style-rename="${id}"]`); };
  const cancelDelete = (id: string) => { setDeleting(null); setFocusTo(`[data-style-delete="${id}"]`); };

  useEffect(() => { setApplied(appliedByPhoto.get(id) ?? null); setNote(null); setSkipped([]); }, [id]);

  const ready = Boolean(recipe) && (photo.edit.status === 'ready' || photo.edit.status === 'left-as-shot');
  const genres = useMemo(() => genresForPhoto(photo.found?.kind ?? null, photo.found?.labels ?? []), [photo.found]);
  const all = useMemo(() => [...mine, ...(pack?.styles ?? []), ...BUILT_IN_STYLES, ...AREA_STYLES], [mine, pack]);
  const { forPhoto, others } = useMemo(() => orderStyles(all, genres), [all, genres]);
  const previews = usePreviews(photo.thumbUrl, recipe, all);

  const current = applied ? [...all, ...library].find((s) => s.id === applied.styleId) ?? null : null;
  const isOn = Boolean(current && applied && recipe && stillApplied(applied, current, recipe)
    && areasStillApplied(recipe.masks, current.areas ?? [], applied.strength));

  const keepMine = (list: Style[]) => { setMine(list); write(MINE_KEY, serialiseMyStyles(list)); };

  /** Where the photo's subject is, as the Masks tab finds it (the automatic subject), for the style's areas. */
  const subject = photo.edit.auto?.subject ?? null;
  const areaContext = () => ({
    subject: subject ? { grid: subject.grid, confidence: subject.confidence, method: subject.method } : null,
    framingKey: framingKey(photo.edit.framing ?? DEFAULT_FRAMING),
  });

  const put = (style: Style, strength: number) => {
    if (!ready) return;
    const next = applyStyle(recipe, style, strength, applied);
    const patch: Partial<PhotoEdit> = { ...next.patch };
    // The style's areas go in the same call; earlier style areas come off with a style that has none.
    const hadAreas = Boolean(recipe?.masks?.some(isStyleAreaMask));
    let plan: AreaPlan | null = null;
    if (style.areas?.length || hadAreas) {
      plan = planStyleAreas(recipe?.masks, style.areas ?? [], next.applied.strength, areaContext());
      patch.masks = plan.masks.length ? plan.masks : undefined;
    }
    engine.updateRecipe(id, patch); // one call: one Undo step
    appliedByPhoto.set(id, next.applied);
    setApplied(next.applied);
    setSkipped(next.applied.strength > 0 ? plan?.skipped ?? [] : []);
  };

  const save = () => {
    const auto = photo.edit.auto?.recipe ?? null;
    const delta = deltaFromEdit(recipe, autoBaseline(auto, photo.edit.strength));
    const areas = areaStepsFromRecipe(recipe?.masks);
    if (!delta && !areas.length) { setNote(T.stylesSaveNothing); return; }
    const list = saveMyStyle(mine, name, delta ?? {}, genres.slice(0, 1), newId(), undefined, areas);
    if (!list) { setNote(T.stylesSaveFull); return; }
    keepMine(list);
    setNote(say('stylesSaved', { name: name.trim() }));
    setName('');
  };

  // Through V3's own saving (providers/v3Save.ts): a download in a browser, the system's Save dialog in the desktop and
  // phone apps, whose web views have no download manager (an `<a download>` there saved nothing).
  const exportFile = () => {
    const blob = new Blob([exportMyStyles(mine)], { type: 'application/json' });
    void saveOneFile(blob, 'kestrel-styles.json').catch(() => setNote(T.savedNothing));
  };

  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 1024 * 1024) { setNote(T.stylesImportTooBig); return; }
    const text = await file.text();
    const result = importMyStyles(mine, text, newId);
    if (!result.error) {
      keepMine(result.styles);
      setNote(say('stylesImported', { added: result.added, replaced: result.replaced, skipped: result.skipped }));
      return;
    }
    const loaded = result.error === 'not-styles' ? parseStylesPack(text) : null;
    if (loaded) {
      const loadedNote = say('stylesPackLoaded', { revision: loaded.revision, count: loaded.styles.length });
      setNote(pack ? `${loadedNote} ${say('stylesPackReplaced', { revision: pack.revision })}` : loadedNote);
      setPack(loaded); write(PACK_KEY, text);
      return;
    }
    setNote(result.error === 'newer' ? T.stylesImportNewer : T.stylesImportBad);
  };

  const row = (style: Style) => {
    const on = isOn && current?.id === style.id;
    return (
      <li key={style.id} className="v3-style-row" data-testid="v3-style">
        <button type="button" className="v3-style-apply" data-applied={on} disabled={!ready} data-style-id={style.id}
          onClick={() => put(style, on && applied ? applied.strength : 1)}>
          {previews.get(style.id) ? (
            <span className="v3-style-thumbs" data-testid="v3-style-thumbs">
              <img className="v3-style-after" src={previews.get(style.id)} alt="" width={PREVIEW_PX} height={PREVIEW_PX} />
              {photo.thumbUrl && <img className="v3-style-before" src={photo.thumbUrl} alt="" width={PREVIEW_PX} height={PREVIEW_PX} />}
              {photo.thumbUrl && <span className="v3-style-before-word" aria-hidden="true">{T.stylesBefore}</span>}
            </span>
          ) : <span className="v3-style-thumb" aria-hidden="true" />}
          <span className="v3-style-words">
            <b>{styleName(style)}</b>
            <span className="v3-muted">{sourceWord(style)}{style.genres[0] ? ` · ${genreWord(style.genres[0])}` : ''}</span>
            {style.areas?.length ? <span className="v3-muted" data-testid="v3-style-areas">{areasLine(style)}</span> : null}
          </span>
          {on && <span className="v3-style-on" data-testid="v3-style-applied"><span aria-hidden="true">✓ </span>{T.stylesApplied}</span>}
        </button>
        {style.source === 'mine' && (
          <span className="v3-tool-row">
            <button type="button" className="v3-button v3-small" data-style-rename={style.id} onClick={() => setRenaming({ id: style.id, name: style.name })}>{T.stylesRename}</button>
            <button type="button" className="v3-button v3-small" data-style-delete={style.id} onClick={() => setDeleting(style)}>{T.stylesDelete}</button>
          </span>
        )}
        {renaming?.id === style.id && (
          <form className="v3-tool-row" onKeyDown={escapeTo(() => cancelRename(style.id))} onSubmit={(e) => {
            e.preventDefault();
            const list = renameMyStyle(mine, style.id, renaming.name);
            if (list) { keepMine(list); cancelRename(style.id); }
          }}>
            <input className="v3-input" aria-label={T.stylesName} value={renaming.name} maxLength={40} autoFocus
              onChange={(e) => setRenaming({ id: style.id, name: e.target.value })} />
            <button type="submit" className="v3-button v3-small">{T.stylesRename}</button>
            <button type="button" className="v3-button v3-small" onClick={() => cancelRename(style.id)}>{T.stylesCancel}</button>
          </form>
        )}
      </li>
    );
  };

  return (
    <ToolFrame title={T.toolStyles} tip={T.toolStylesTip} onBack={onBack} testId="v3-tool-styles">
      <p className="v3-tool-hint">{T.stylesRuleAreas}</p>
      {!ready && <p className="v3-muted" role="status">{T.stylesNotReady}</p>}

      {isOn && current && applied && (
        <section className="v3-style-strength" aria-label={T.stylesStrength} data-testid="v3-style-strength">
          <CommitSlider label={`${T.stylesStrength}: ${styleName(current)}`} min={0} max={100} step={5} value={Math.round(applied.strength * 100)}
            format={percent} disabled={!ready} onCommit={(value) => put(current, value / 100)} />
          <button type="button" className="v3-button v3-small" onClick={() => put(current, 0)} data-testid="v3-style-remove">{T.stylesRemove}</button>
          {current.areas?.some((s) => s.area === 'sky') && <p className="v3-muted v3-tool-hint">{T.styleAreaSkyNote}</p>}
          {skipped.map((s) => (
            <p key={s.area} className="v3-tool-note" role="status" data-testid="v3-style-area-skipped">
              {say('styleAreaSkipped', { area: T[AREA_WORDS[s.area]], reason: T[SKIP_WORDS[s.reason]] })}
            </p>
          ))}
        </section>
      )}

      {genres.length ? (
        <h4 className="v3-small-heading">{say('stylesForPhoto', { genre: genreWord(genres[0]) })}</h4>
      ) : <p className="v3-muted v3-tool-hint">{T.stylesNoGenre}</p>}
      {forPhoto.length > 0 && <ul className="v3-style-list" data-testid="v3-styles-for-photo">{forPhoto.map(row)}</ul>}
      {others.length > 0 && (
        genres.length ? (
          <details className="v3-style-more">
            <summary>{T.stylesOthers}</summary>
            <ul className="v3-style-list">{others.map(row)}</ul>
          </details>
        ) : <ul className="v3-style-list" data-testid="v3-styles-all">{others.map(row)}</ul>
      )}
      <p className="v3-muted v3-tool-hint">{T.stylesPreviewNote}</p>

      <StylesLibrary styles={library} onStyles={setLibrary} mine={mine} ready={ready}
        appliedId={isOn ? current?.id ?? null : null} onApply={(style) => put(style, 1)} />

      <LutSection engine={engine} id={id} recipe={recipe} ready={ready} />

      {deleting && (
        <div className="v3-tool-confirm" role="group" aria-label={say('stylesDeleteAsk', { name: deleting.name })}
          onKeyDown={escapeTo(() => cancelDelete(deleting.id))} data-testid="v3-style-delete-ask">
          <p><b>{say('stylesDeleteAsk', { name: deleting.name })}</b></p>
          <div className="v3-tool-row">
            <button type="button" className="v3-button v3-small" autoFocus
              onClick={() => {
                // Focus goes to the next of your styles, else Import (the deleted row's buttons are gone).
                const left = removeMyStyle(mine, deleting.id);
                const next = left[Math.min(mine.findIndex((m) => m.id === deleting.id), left.length - 1)];
                keepMine(left); setDeleting(null);
                setFocusTo(next ? `[data-style-id="${next.id}"]` : '[data-testid="v3-style-import"]');
              }}>{T.stylesDelete}</button>
            <button type="button" className="v3-button v3-small" onClick={() => cancelDelete(deleting.id)}>{T.stylesCancel}</button>
          </div>
        </div>
      )}

      <section aria-labelledby="v3-style-save" className="v3-style-save">
        <h4 id="v3-style-save" className="v3-small-heading">{T.stylesSaveTitle}</h4>
        <p className="v3-muted v3-tool-hint">{T.stylesSaveHint}</p>
        <form className="v3-tool-row" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <input className="v3-input" aria-label={T.stylesName} placeholder={T.stylesName} value={name} maxLength={40}
            onChange={(e) => setName(e.target.value)} data-testid="v3-style-name" />
          <button type="submit" className="v3-button v3-small" disabled={!ready || !name.trim()} data-testid="v3-style-save">{T.stylesSave}</button>
        </form>
      </section>

      <div className="v3-tool-row">
        <button type="button" className="v3-button v3-small" disabled={!mine.length} onClick={exportFile} data-testid="v3-style-export">{T.stylesExport}</button>
        <button type="button" className="v3-button v3-small" onClick={() => fileRef.current?.click()} data-testid="v3-style-import">{T.stylesImport}</button>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={importFile} data-testid="v3-style-file" />
      </div>
      {note && <p className="v3-tool-note" role="status" data-testid="v3-style-note">{note}</p>}
    </ToolFrame>
  );
}
