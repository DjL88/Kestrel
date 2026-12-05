/**
 * Share's finishing panel (in the dock wrapper): tabs Overlay | Watermark | Border, one at a time, and "Apply to:
 * Selected shapes | All shapes | All N photos". Every change reaches all the targets as ONE Undo step.
 *
 * - Overlay: OFF until "Text on photo" is turned on (owner: nothing is written on a photo regardless). V2-style rows
 *   built from {fields} (overlayRows.ts): drag or ↑ ↓ to reorder, show or hide, remove, + Add row, + a field, saved
 *   presets. Each row has V2's look: one of the bundled fonts, size, weight, text colour, capitals. The block lines up
 *   left, centre or right, can have a box behind it (colour, opacity, padding, corners), and snaps to 9 points or is
 *   dragged freely on the photo.
 * - Watermark: V2's library: the InFlight kite, your own PNGs or SVGs and signatures (kept in this browser only, never
 *   uploaded); size, opacity, light / dark / auto ink, signature font, 9-point snap or free.
 * - Border: none / warm white / black / from the photo / any colour, width, deeper bottom. It shrinks the photo.
 */
import { useId, useRef, useState, type ReactNode } from 'react';
import { MAX_BORDER_PERCENT, type BorderKind } from '../../../core/borderLayout';
import {
  addRow, appendField, applyPreset, cleanBox, moveRow, NINE_POINTS, OVERLAY_FIELD_NAMES, OVERLAY_FONT_FACES, OVERLAY_FONTS, removeRow, rowLook, rowText,
  savePreset, updateRow, type NinePoint, type OverlayAlign, type OverlayFacts, type OverlayFontId, type OverlayPreset, type OverlayRow,
  type OverlayRowStyle, type OverlayWeight,
} from '../../../core/overlayRows';
import { clearPlainBackground } from '../../../core/markBackground';
import type { HAlign, VAlign } from '../../../core/overlayPlace';
import type { ApplyScope, MarkTone, ShareFinish, ShareWatermark } from '../../../core/shareDoc';
import { MAX_PLACE_CHARS } from '../../../core/shareDoc';
import { T, say, type TextKey } from '../text';
import { MAX_LIBRARY, MAX_LOGO_BYTES, type LibraryMark } from './shareState';

export type FinishTab = 'overlay' | 'watermark' | 'border';

const AT_WORDS: Record<NinePoint, TextKey> = {
  'top-left': 'atTopLeft', top: 'atTop', 'top-right': 'atTopRight', left: 'atLeft', centre: 'atCentre', right: 'atRight',
  'bottom-left': 'atBottomLeft', bottom: 'atBottom', 'bottom-right': 'atBottomRight',
};
const STYLE_WORDS: Record<OverlayRowStyle, TextKey> = { title: 'styleTitle', normal: 'styleNormal', small: 'styleSmall' };
const BORDER_WORDS: Record<BorderKind, TextKey> = { none: 'borderNone', warmWhite: 'borderWarmWhite', black: 'borderBlack', fromPhoto: 'borderFromPhoto', custom: 'borderCustom' };
const WEIGHT_WORDS: Record<OverlayWeight, TextKey> = { 400: 'weightRegular', 500: 'weightMedium', 600: 'weightSemibold', 700: 'weightBold' };
const ALIGN_WORDS: Record<OverlayAlign, TextKey> = { left: 'alignLeft', centre: 'alignCentre', right: 'alignRight' };
const INK_WORDS: Record<MarkTone, TextKey> = { light: 'inkLight', dark: 'inkDark', auto: 'inkAuto' };

/** Nine buttons in a 3 × 3 grid; the chosen one is marked with a dot and a tick for screen readers (never colour alone). */
function NineGrid({ value, onPick, label, free = false }: { value: NinePoint; onPick: (at: NinePoint) => void; label: string; free?: boolean }) {
  return (
    <>
      <div className="v3-share-nine" role="radiogroup" aria-label={label}>
        {NINE_POINTS.map((at) => (
          <button key={at} type="button" role="radio" aria-checked={!free && value === at} aria-label={T[AT_WORDS[at]]} title={T[AT_WORDS[at]]}
            onClick={() => onPick(at)} className="v3-share-nine-dot">
            <span aria-hidden="true">{!free && value === at ? '●' : '·'}</span>
          </button>
        ))}
      </div>
      <p className="v3-muted v3-small">{free ? `✎ ${T.placeFree} · ` : ''}{T.placeDragHint}</p>
    </>
  );
}

const LINE_WORDS: Record<HAlign | VAlign, TextKey> = { left: 'lineLeft', centre: 'lineCentre', right: 'lineRight', top: 'lineTop', middle: 'lineMiddle', bottom: 'lineBottom' };
const LINE_ICON: Record<HAlign | VAlign, string> = { left: '⇤', centre: '↔', right: '⇥', top: '⤒', middle: '↕', bottom: '⤓' };

/** Line up left / centre / right and top / middle / bottom: one axis moves, the other stays. Words and an arrow, never colour. */
function LineUp({ onLineUp, testId }: { onLineUp: (align: HAlign | VAlign) => void; testId: string }) {
  return (
    <div className="v3-share-lineup" role="group" aria-label={T.lineUp} data-testid={testId}>
      {(['left', 'centre', 'right', 'top', 'middle', 'bottom'] as const).map((a) => (
        <button key={a} type="button" className="v3-button v3-small" aria-label={say('lineUpTip', { where: T[LINE_WORDS[a]] })} title={say('lineUpTip', { where: T[LINE_WORDS[a]] })}
          data-align={a} onClick={() => onLineUp(a)}>
          <span aria-hidden="true">{LINE_ICON[a]}</span> {T[LINE_WORDS[a]]}
        </button>
      ))}
    </div>
  );
}

/** Snap while dragging: a switch with its words, and Alt to drag freely. */
function SnapSwitch({ snap, onSnap }: { snap: boolean; onSnap: (on: boolean) => void }) {
  return (
    <label className="v3-check v3-share-switch" title={T.snapTip}>
      <input type="checkbox" role="switch" checked={snap} data-testid="v3-share-snap" onChange={(event) => onSnap(event.currentTarget.checked)} />
      <span>{T.snapOn}</span>
    </label>
  );
}

/** A colour well: the system picker with its value in words beside it (never colour alone). */
function ColourField({ label, value, onCommit, testId }: { label: string; value: string; onCommit: (hex: string) => void; testId?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value;
  const done = () => { if (draft !== null && draft !== value) onCommit(draft); setDraft(null); };
  return (
    <label className="v3-share-colour" title={label}>
      <span>{label}</span>
      <input type="color" value={shown} aria-label={label} data-testid={testId}
        onChange={(event) => setDraft(event.currentTarget.value)} onBlur={done} onKeyUp={(event) => { if (event.key === 'Enter') done(); }}
        onPointerUp={done} />
      <code aria-hidden="true">{shown.toUpperCase()}</code>
    </label>
  );
}

/** The bundled fonts, each shown in its own typeface. */
function FontSelect({ label, value, onPick, testId }: { label: string; value: OverlayFontId; onPick: (font: OverlayFontId) => void; testId?: string }) {
  return (
    <label className="v3-share-field">
      <span>{T.fontLabel}</span>
      <select className="v3-share-select" aria-label={label} value={value} data-testid={testId} style={{ fontFamily: OVERLAY_FONT_FACES[value].css }}
        onChange={(event) => onPick(event.currentTarget.value as OverlayFontId)}>
        {OVERLAY_FONTS.map((f) => <option key={f} value={f} style={{ fontFamily: OVERLAY_FONT_FACES[f].css }}>{OVERLAY_FONT_FACES[f].label}</option>)}
      </select>
    </label>
  );
}

function Segmented<V extends string>({ label, value, options, onPick, testId }: { label: string; value: V; options: readonly { value: V; text: string }[]; onPick: (v: V) => void; testId?: string }) {
  return (
    <div className="v3-share-seg" role="radiogroup" aria-label={label} data-testid={testId}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onPick(o.value)}>{o.text}</button>
      ))}
    </div>
  );
}

/** A text field whose change is one Undo step when it is left (or Enter is pressed), not one per letter. */
function TextField({ value, label, onCommit }: { value: string; label: string; onCommit: (text: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const done = () => { if (draft !== null && draft !== value) onCommit(draft); setDraft(null); };
  return (
    <input className="v3-share-input" value={draft ?? value} aria-label={label}
      onChange={(event) => setDraft(event.currentTarget.value)} onBlur={done}
      onKeyDown={(event) => { if (event.key === 'Enter') done(); }} />
  );
}

type FinishChange = (finish: ShareFinish) => ShareFinish;
type FinishPreviewCommit = (change: FinishChange) => void;
type FinishPreview = (change: FinishChange | null) => void;

function Slider({ label, value, min, max, step, show, onCommit, onDraft }: {
  label: string; value: number; min: number; max: number; step: number; show: (v: number) => string;
  onCommit: (v: number) => void; onDraft?: (v: number | null) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<number | null>(null);
  const latest = useRef<number | null>(null);
  const shown = draft ?? value;
  const clear = () => { latest.current = null; setDraft(null); onDraft?.(null); };
  const done = () => {
    const next = latest.current;
    if (next === null) return;
    clear();
    if (next !== value) onCommit(next);
  };
  return (
    <div className="v3-share-slider">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="range" min={min} max={max} step={step} value={shown} aria-valuetext={show(shown)}
        onChange={(event) => {
          const next = Number(event.currentTarget.value);
          latest.current = next;
          setDraft(next);
          onDraft?.(next);
        }}
        onPointerUp={done} onPointerCancel={clear} onKeyUp={done} onBlur={done}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || latest.current === null) return;
          event.preventDefault();
          event.stopPropagation();
          clear();
        }} />
      <output htmlFor={id}>{show(shown)}</output>
    </div>
  );
}

/** This photo's {Place}: the person's own words (empty = none), the place from its GPS position, and how to change them. */
export interface SharePlaceField { own: string; auto: string | null; onChange: (text: string | null) => void }

/**
 * The {Place} words for this photo: what its GPS position is near ("Near Rhayader, Powys", worked out on this device),
 * shown as the hint, and the person's own words, which win. Empty clears them; "Use the GPS place" goes back.
 */
function PlaceField({ place }: { place: SharePlaceField }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const done = () => { if (draft !== null && draft !== place.own) place.onChange(draft.trim() ? draft : null); setDraft(null); };
  return (
    <div className="v3-share-place" data-testid="v3-share-place">
      <label htmlFor={id} className="v3-small-heading">{T.sharePlaceLabel}</label>
      <input id={id} className="v3-share-input" value={draft ?? place.own} placeholder={place.auto ?? T.sharePlaceNone}
        maxLength={MAX_PLACE_CHARS} data-testid="v3-share-place-input"
        onChange={(event) => setDraft(event.currentTarget.value)} onBlur={done} onKeyDown={(event) => { if (event.key === 'Enter') done(); }} />
      <span className="v3-muted v3-small">{place.own ? T.sharePlaceYours : place.auto ? T.sharePlaceFromGps : T.sharePlaceNoneHint}</span>
      {place.own && place.auto && (
        <button type="button" className="v3-button v3-small" onClick={() => { setDraft(null); place.onChange(null); }} data-testid="v3-share-place-reset">{T.sharePlaceReset}</button>
      )}
    </div>
  );
}

export function FinishPanel({ tab, onTab, finish, facts, scope, onScope, counts, onChange, onPreview, presets, onPresets, library, onLibrary, markLocked = false, footer, place, snap = true, onSnap, canPaste = false, onCopy, onPaste, onTypeOnPhoto, onLineUp }: {
  tab: FinishTab;
  onTab: (tab: FinishTab) => void;
  finish: ShareFinish;
  facts: OverlayFacts;
  scope: ApplyScope;
  onScope: (scope: ApplyScope) => void;
  counts: { selected: number; shapes: number; photos: number };
  onChange: FinishPreviewCommit;
  onPreview?: FinishPreview;
  presets: OverlayPreset[];
  onPresets: (presets: OverlayPreset[]) => void;
  library: LibraryMark[];
  onLibrary: (marks: LibraryMark[]) => void;
  /** Basic (plans switch on): the InFlight kite stays; the other marks show as Pro only. */
  markLocked?: boolean;
  footer: ReactNode;
  /** This photo's {Place} words (absent: no field, e.g. in a test of the panel alone). */
  place?: SharePlaceField;
  snap?: boolean;
  onSnap?: (on: boolean) => void;
  canPaste?: boolean;
  onCopy?: () => void;
  onPaste?: () => void;
  onTypeOnPhoto?: () => void;
  onLineUp?: (what: 'text' | 'mark', align: HAlign | VAlign) => void;
}) {
  const tabs: { id: FinishTab; key: TextKey }[] = [{ id: 'overlay', key: 'tabOverlay' }, { id: 'watermark', key: 'tabWatermark' }, { id: 'border', key: 'tabBorder' }];
  return (
    <div className="v3-share-finish" data-testid="v3-share-finish">
      <div className="v3-share-tabs" role="tablist" aria-label={T.finishTabs}>
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" id={`v3-share-tab-${t.id}`} aria-selected={tab === t.id} aria-controls="v3-share-tabpanel"
            onClick={() => onTab(t.id)}>{T[t.key]}</button>
        ))}
      </div>
      <fieldset className="v3-share-apply">
        <legend>{T.applyTo}</legend>
        <Segmented label={T.applyTo} value={scope} onPick={onScope} testId="v3-share-apply" options={[
          { value: 'selected', text: say('applySelected', { count: counts.selected }) },
          { value: 'all-shapes', text: T.applyAllShapes },
          { value: 'all-photos', text: say('applyAllPhotos', { count: counts.photos }) },
        ]} />
      </fieldset>
      <div className="v3-share-clip">
        <button type="button" className="v3-button v3-small" onClick={onCopy} title={T.copyTip} aria-label={T.copyTip} data-testid="v3-share-copy">{T.copyOverlay}</button>
        <button type="button" className="v3-button v3-small" onClick={onPaste} disabled={!canPaste} title={canPaste ? T.pasteTip : T.pasteNothing} aria-label={T.pasteTip} data-testid="v3-share-paste">{T.pasteOverlay}</button>
      </div>
      <div id="v3-share-tabpanel" role="tabpanel" aria-labelledby={`v3-share-tab-${tab}`} className="v3-share-tabpanel">
        {tab === 'overlay' && <OverlayTab finish={finish} facts={facts} onChange={onChange} onPreview={onPreview} presets={presets} onPresets={onPresets}
          place={place} positionTools={<>
            {onLineUp && <LineUp testId="v3-share-lineup-text" onLineUp={(a) => onLineUp('text', a)} />}
            {onSnap && <SnapSwitch snap={snap} onSnap={onSnap} />}
          </>}
          onTypeOnPhoto={onTypeOnPhoto} />}
        {tab === 'watermark' && <WatermarkTab locked={markLocked} finish={finish} onChange={onChange} onPreview={onPreview} library={library} onLibrary={onLibrary}
          place={<>
            {onLineUp && <LineUp testId="v3-share-lineup-mark" onLineUp={(a) => onLineUp('mark', a)} />}
            {onSnap && <SnapSwitch snap={snap} onSnap={onSnap} />}
          </>} />}
        {tab === 'border' && <BorderTab finish={finish} onChange={onChange} onPreview={onPreview} />}
      </div>
      {footer}
    </div>
  );
}

function OverlayTab({ finish, facts, onChange, onPreview, presets, onPresets, place, positionTools, onTypeOnPhoto }: {
  finish: ShareFinish; facts: OverlayFacts; onChange: FinishPreviewCommit; onPreview?: FinishPreview; presets: OverlayPreset[]; onPresets: (p: OverlayPreset[]) => void;
  place?: SharePlaceField; positionTools?: ReactNode; onTypeOnPhoto?: () => void;
}) {
  const block = finish.overlay;
  const setBlock = (next: (b: typeof block) => typeof block) => onChange((f) => ({ ...f, overlay: next(f.overlay) }));
  const dragging = useRef<number | null>(null);
  const [presetName, setPresetName] = useState('');
  const [chosen, setChosen] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const on = block.on !== false;
  const box = cleanBox(block.box);
  const boxChange = (patch: Partial<typeof box>): FinishChange => (f) => ({ ...f, overlay: { ...f.overlay, box: { ...cleanBox(f.overlay.box), ...patch } } });
  const setBox = (patch: Partial<typeof box>) => onChange(boxChange(patch));
  return (
    <div className="v3-share-rows">
      <label className="v3-check v3-share-switch">
        <input type="checkbox" role="switch" checked={on} data-testid="v3-share-text-on" onChange={(event) => { const next = event.currentTarget.checked; setBlock((b) => ({ ...b, on: next })); }} />
        <span>{T.textOn}</span>
      </label>
      {!on && <p className="v3-muted v3-small">{T.textOffHint}</p>}
      {onTypeOnPhoto && (
        <button type="button" className="v3-button v3-small" onClick={onTypeOnPhoto} title={T.typeOnPhotoTip} data-testid="v3-share-type-on-photo">✎ {T.typeOnPhoto}</button>
      )}
      {on && (<>
      <ol className="v3-share-row-list">
        {block.rows.map((row, i) => {
          const n = i + 1;
          const shows = rowText(row.text, facts);
          return (
            <li key={row.id} className={`v3-share-row${row.shown ? '' : ' is-hidden'}`} draggable
              onDragStart={(event) => { dragging.current = i; event.dataTransfer.effectAllowed = 'move'; }}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => { event.preventDefault(); const from = dragging.current; dragging.current = null; if (from !== null && from !== i) setBlock((b) => moveRow(b, from, i)); }}>
              <span className="v3-share-grip" aria-hidden="true">⠿</span>
              <div className="v3-share-row-main">
                <TextField value={row.text} label={say('rowText', { n })} onCommit={(text) => setBlock((b) => updateRow(b, row.id, { text }))} />
                <span className="v3-muted v3-small">{shows ? say('rowShows', { text: shows }) : T.rowNothing}</span>
              </div>
              <button type="button" className="v3-button v3-small v3-share-look-button" aria-expanded={open === row.id} aria-label={say('rowLook', { n })} title={say('rowLook', { n })}
                data-testid="v3-share-row-look" onClick={() => setOpen(open === row.id ? null : row.id)}>
                <span aria-hidden="true" style={{ fontFamily: OVERLAY_FONT_FACES[rowLook(row).font].css, fontWeight: rowLook(row).weight }}>Aa</span>
              </button>
              <label className="v3-share-eye" title={say('rowShow', { n })}>
                <input type="checkbox" checked={row.shown} aria-label={say('rowShow', { n })}
                  onChange={(event) => { const shown = event.currentTarget.checked; setBlock((b) => updateRow(b, row.id, { shown })); }} />
              </label>
              <span className="v3-share-row-moves">
                <button type="button" className="v3-button v3-small" aria-label={say('rowUp', { n })} title={say('rowUp', { n })} disabled={i === 0} onClick={() => setBlock((b) => moveRow(b, i, i - 1))}><span aria-hidden="true">{T.rowUpWord}</span></button>
                <button type="button" className="v3-button v3-small" aria-label={say('rowDown', { n })} title={say('rowDown', { n })} disabled={i === block.rows.length - 1} onClick={() => setBlock((b) => moveRow(b, i, i + 1))}><span aria-hidden="true">{T.rowDownWord}</span></button>
                <button type="button" className="v3-button v3-small" aria-label={say('rowRemove', { n })} title={say('rowRemove', { n })} onClick={() => setBlock((b) => removeRow(b, row.id))}><span aria-hidden="true">{T.rowRemoveWord}</span></button>
              </span>
              {open === row.id && <RowLook row={row} n={n} onPatch={(patch) => setBlock((b) => updateRow(b, row.id, patch))} onSizeDraft={(size) => onPreview?.(size === null ? null : (f) => ({ ...f, overlay: updateRow(f.overlay, row.id, { size }) }))} />}
            </li>
          );
        })}
      </ol>
      <div className="v3-row">
        <button type="button" className="v3-button v3-small" onClick={() => setBlock((b) => addRow(b))} data-testid="v3-share-add-row">+ {T.addRow}</button>
        <select className="v3-share-select" aria-label={T.addField} value="" onChange={(event) => {
          const field = event.currentTarget.value as (typeof OVERLAY_FIELD_NAMES)[number];
          if (!field) return;
          const last = block.rows[block.rows.length - 1];
          if (last) setBlock((b) => updateRow(b, last.id, { text: appendField(last.text, field) }));
          else setBlock((b) => addRow(b, `{${field}}`));
        }}>
          <option value="">+ {T.addField}</option>
          {OVERLAY_FIELD_NAMES.map((f) => <option key={f} value={f}>{`{${f}}`}</option>)}
        </select>
      </div>
      {place && <PlaceField place={place} />}
      <h3 className="v3-small-heading">{T.alignLabel}</h3>
      <Segmented label={T.alignLabel} value={block.align ?? 'left'} testId="v3-share-align" onPick={(align) => setBlock((b) => ({ ...b, align }))}
        options={(['left', 'centre', 'right'] as const).map((a) => ({ value: a, text: T[ALIGN_WORDS[a]] }))} />
      <label className="v3-check">
        <input type="checkbox" checked={box.on} data-testid="v3-share-box" onChange={(event) => setBox({ on: event.currentTarget.checked })} />
        <span>{T.boxOn}</span>
      </label>
      {box.on && (
        <div className="v3-share-box-controls">
          <ColourField label={T.boxColour} value={box.colour} onCommit={(colour) => setBox({ colour })} testId="v3-share-box-colour" />
          <Slider label={T.boxOpacity} value={Math.round(box.opacity * 100)} min={0} max={100} step={5} show={(v) => say('percent', { value: v })} onDraft={(v) => onPreview?.(v === null ? null : boxChange({ opacity: v / 100 }))} onCommit={(v) => setBox({ opacity: v / 100 })} />
          <Slider label={T.boxPadding} value={Math.round(box.padding * 100)} min={0} max={200} step={10} show={(v) => say('percent', { value: v })} onDraft={(v) => onPreview?.(v === null ? null : boxChange({ padding: v / 100 }))} onCommit={(v) => setBox({ padding: v / 100 })} />
          <Slider label={T.boxRadius} value={Math.round(box.radius * 100)} min={0} max={100} step={5} show={(v) => say('percent', { value: v })} onDraft={(v) => onPreview?.(v === null ? null : boxChange({ radius: v / 100 }))} onCommit={(v) => setBox({ radius: v / 100 })} />
        </div>
      )}
      <h3 className="v3-small-heading">{T.placeOn}</h3>
      <NineGrid value={block.at} free={!!block.free} label={T.placeOn} onPick={(at) => setBlock((b) => ({ ...b, at, free: null }))} />
      {positionTools}
      </>)}
      {/* Saved overlays are a rare, keep-for-later tool: folded away like Settings' advanced parts, with a count. */}
      <details className="v3-share-presets" data-testid="v3-share-presets">
      <summary className="v3-small-heading">{T.savedLooksHeading}{presets.length ? ` (${presets.length})` : ''}</summary>
      {presets.length === 0 ? <p className="v3-muted v3-small">{T.presetNone}</p> : (
        <div className="v3-row">
          <select className="v3-share-select" aria-label={T.savedLooksHeading} value={chosen} onChange={(event) => setChosen(event.currentTarget.value)}>
            <option value="" />
            {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button type="button" className="v3-button v3-small" disabled={!chosen} onClick={() => {
            const preset = presets.find((p) => p.id === chosen);
            if (preset) setBlock(() => applyPreset(preset));
          }}>{T.presetApply}</button>
        </div>
      )}
      <div className="v3-row">
        <input className="v3-share-input" value={presetName} aria-label={T.presetName} placeholder={T.presetName} onChange={(event) => setPresetName(event.currentTarget.value)} />
        <button type="button" className="v3-button v3-small" disabled={!presetName.trim()} onClick={() => { onPresets(savePreset(presets, presetName, block)); setPresetName(''); }}>{T.presetSaveAs}</button>
      </div>
      </details>
    </div>
  );
}

/** One row's look (V2's row settings): style preset, font, size, weight, colour, capitals. */
function RowLook({ row, n, onPatch, onSizeDraft }: { row: OverlayRow; n: number; onSizeDraft?: (size: number | null) => void; onPatch: (patch: Partial<Omit<OverlayRow, 'id'>>) => void }) {
  const look = rowLook(row);
  return (
    <div className="v3-share-look" role="group" aria-label={say('rowLook', { n })}>
      <Segmented label={say('rowStyle', { n })} value={row.style}
        onPick={(style: OverlayRowStyle) => onPatch({ style, size: undefined, weight: undefined, font: undefined })}
        options={(['title', 'normal', 'small'] as const).map((st) => ({ value: st, text: T[STYLE_WORDS[st]] }))} />
      <FontSelect label={say('rowLook', { n })} value={look.font} onPick={(font) => onPatch({ font })} testId="v3-share-row-font" />
      <Slider label={T.rowSize} value={Math.round(look.size * 1000) / 10} min={1.2} max={12} step={0.2} show={(v) => say('percent', { value: v })}
        onDraft={(v) => onSizeDraft?.(v === null ? null : v / 100)} onCommit={(v) => onPatch({ size: v / 100 })} />
      <Segmented label={T.weightLabel} value={String(look.weight) as `${OverlayWeight}`}
        onPick={(w) => onPatch({ weight: Number(w) as OverlayWeight })}
        options={([400, 500, 600, 700] as const).map((w) => ({ value: String(w) as `${OverlayWeight}`, text: T[WEIGHT_WORDS[w]] }))} />
      <div className="v3-row">
        <ColourField label={T.textColour} value={look.colour ?? '#ffffff'} onCommit={(colour) => onPatch({ colour })} testId="v3-share-row-colour" />
        {look.colour && <button type="button" className="v3-button v3-small" onClick={() => onPatch({ colour: undefined })}>{T.textColourAuto}</button>}
      </div>
      <label className="v3-check">
        <input type="checkbox" checked={look.upper} onChange={(event) => onPatch({ upper: event.currentTarget.checked })} />
        <span>{T.capitals}</span>
      </label>
    </div>
  );
}

/** A library entry as a button: what it is, drawn small, with its name. */
function MarkTile({ label, chosen, onPick, onRemove, children, testId, proOnly = false }: { label: string; chosen: boolean; onPick: () => void; onRemove?: () => void; children: ReactNode; testId?: string; proOnly?: boolean }) {
  // Pro only on Basic: still listed, said in words (never by colour or greying alone), and it cannot be chosen.
  const name = proOnly ? say('markProOnly', { name: label }) : label;
  return (
    <div className={`v3-share-mark-tile${chosen ? ' is-chosen' : ''}`}>
      <button type="button" role="radio" aria-checked={chosen} disabled={proOnly} onClick={onPick} title={name} data-testid={testId}>
        <span className="v3-share-mark-art" aria-hidden="true">{children}</span>
        <span className="v3-share-mark-name">{chosen ? '✓ ' : ''}{name}</span>
      </button>
      {onRemove && <button type="button" className="v3-icon-button v3-share-mark-remove" aria-label={say('markRemove', { name: label })} title={say('markRemove', { name: label })} onClick={onRemove}>✕</button>}
    </div>
  );
}

const KITE_PATH = 'M71.8,2.1 C75.8,2.1 79.6,4 82.1,7.2 C102.6,34.8 123.1,62.4 143.6,90 C121,76.2 91.5,62.5 71.8,52.6 C52.1,62.5 22.6,76.2 0,90 C20.5,62.4 41,34.8 61.5,7.2 C63.9,4 67.8,2.1 71.8,2.1Z';

/** A picture file as a PNG data URL at its own full size (a JPEG logo becomes a PNG so its ground can be cleared). */
function asPng(dataUrl: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) { reject(new Error('no canvas')); return; }
      ctx.drawImage(img, 0, 0);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('unreadable'));
    img.src = dataUrl;
  });
}

/** Clear a logo's plain ground (markBackground.ts) at its full size; null when no plain ground was found. */
async function withoutGround(dataUrl: string): Promise<string | null> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = dataUrl; });
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || !canvas.width || !canvas.height) return null;
  ctx.drawImage(img, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const result = clearPlainBackground(pixels.data, canvas.width, canvas.height);
  if (result.cleared <= 0) return null;
  ctx.putImageData(pixels, 0, 0);
  return canvas.toDataURL('image/png');
}

function WatermarkTab({ finish, onChange, onPreview, library, onLibrary, place, locked = false }: { finish: ShareFinish; onChange: FinishPreviewCommit; onPreview?: FinishPreview; library: LibraryMark[]; onLibrary: (marks: LibraryMark[]) => void; place?: ReactNode; locked?: boolean }) {
  const mark = finish.watermark;
  const file = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<TextKey | null>(null);
  const [groundNote, setGroundNote] = useState<TextKey | null>(null);
  const [signing, setSigning] = useState<{ text: string; font: OverlayFontId } | null>(null);
  const markChange = (patch: Partial<ShareWatermark>): FinishChange => (f) => ({ ...f, watermark: { ...f.watermark, ...patch } });
  const set = (patch: Partial<ShareWatermark>) => onChange(markChange(patch));
  const use = (m: LibraryMark) => set(m.kind === 'image'
    ? { kind: 'image', imageData: m.imageData, libraryId: m.id }
    : { kind: 'signature', text: m.text ?? '', font: m.font ?? 'playfair', libraryId: m.id });
  const full = library.length >= MAX_LIBRARY;
  const add = (m: Omit<LibraryMark, 'id'>) => {
    const entry: LibraryMark = { ...m, id: `mark-${Date.now().toString(36)}-${library.length + 1}` };
    onLibrary([...library, entry]);
    use(entry);
  };
  return (
    <div className="v3-share-mark">
      <h3 className="v3-small-heading">{T.markLibrary}</h3>
      <div className="v3-share-mark-grid" role="radiogroup" aria-label={T.markLibrary} data-testid="v3-share-mark-library">
        <MarkTile label={T.markNone} chosen={mark.kind === 'none'} proOnly={locked} testId="v3-share-mark-none" onPick={() => set({ kind: 'none', libraryId: undefined })}><span>—</span></MarkTile>
        <MarkTile label={T.markKite} chosen={mark.kind === 'kite'} onPick={() => set({ kind: 'kite', libraryId: undefined })} testId="v3-share-mark-kite">
          <svg viewBox="0 0 144 92" width="36" height="23"><path d={KITE_PATH} fill="currentColor" /></svg>
        </MarkTile>
        {library.map((m) => (
          <MarkTile key={m.id} label={m.name || (m.kind === 'image' ? T.markOwn : T.markSignature)} chosen={mark.libraryId === m.id && mark.kind === m.kind} proOnly={locked}
            onPick={() => use(m)} onRemove={() => { onLibrary(library.filter((x) => x.id !== m.id)); if (mark.libraryId === m.id) set({ kind: 'none', libraryId: undefined }); }}>
            {m.kind === 'image' ? <img src={m.imageData} alt="" /> : <span style={{ fontFamily: OVERLAY_FONT_FACES[m.font ?? 'playfair'].css, fontStyle: 'italic' }}>{m.text}</span>}
          </MarkTile>
        ))}
      </div>
      {locked && <p className="v3-muted" role="note" data-testid="v3-share-mark-locked">{T.markLockedNote}</p>}
      <div className="v3-row">
        <button type="button" className="v3-button v3-small" disabled={full} onClick={() => file.current?.click()} data-testid="v3-share-mark-add-image">+ {T.markAddImage}</button>
        <button type="button" className="v3-button v3-small" disabled={full} onClick={() => setSigning({ text: '', font: 'playfair' })} data-testid="v3-share-mark-add-signature">+ {T.markAddSignature}</button>
      </div>
      <p className="v3-muted v3-small">{full ? T.markFull : T.markLocal}</p>
      <input ref={file} type="file" accept="image/png,image/svg+xml,image/jpeg" hidden data-testid="v3-share-mark-file" onChange={(event) => {
        const picked = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!picked) return;
        if (!/^image\/(png|svg\+xml|jpeg)$/.test(picked.type)) { setProblem('markOwnBadAny'); return; }
        const reader = new FileReader();
        reader.onload = async () => {
          if (typeof reader.result !== 'string') return;
          // A JPEG becomes a PNG (same pixels), so the library keeps one kind of picture and its ground can be cleared.
          let data = reader.result;
          if (picked.type === 'image/jpeg') { try { data = await asPng(data); } catch { setProblem('markOwnBadAny'); return; } }
          if (data.length > MAX_LOGO_BYTES) { setProblem('msgShareTooLarge'); return; }
          setProblem(null);
          add({ kind: 'image', name: picked.name.replace(/\.[a-z]+$/i, '').slice(0, 60), imageData: data });
        };
        reader.readAsDataURL(picked);
      }} />
      {problem && <p role="alert">{T[problem]}</p>}
      {signing && (
        <form className="v3-share-signing" onSubmit={(event) => {
          event.preventDefault();
          const text = signing.text.trim();
          if (!text) return;
          add({ kind: 'signature', name: text.slice(0, 60), text: text.slice(0, 80), font: signing.font });
          setSigning(null);
        }}>
          <label className="v3-share-field">
            <span>{T.markSignatureText}</span>
            <input className="v3-share-input" value={signing.text} autoFocus aria-label={T.markSignatureText} data-testid="v3-share-signature-text"
              style={{ fontFamily: OVERLAY_FONT_FACES[signing.font].css, fontStyle: 'italic' }}
              onChange={(event) => setSigning({ ...signing, text: event.currentTarget.value })} />
          </label>
          <FontSelect label={T.markFont} value={signing.font} onPick={(font) => setSigning({ ...signing, font })} />
          <div className="v3-row">
            <button type="submit" className="v3-button v3-small" disabled={!signing.text.trim()} data-testid="v3-share-signature-save">{T.markSaveSignature}</button>
            <button type="button" className="v3-button v3-small" onClick={() => setSigning(null)}>{T.cancel}</button>
          </div>
        </form>
      )}
      {mark.kind === 'signature' && (
        <>
          <label className="v3-share-field">
            <span>{T.markSignatureText}</span>
            <TextField value={mark.text} label={T.markSignatureText} onCommit={(text) => set({ text })} />
          </label>
          <FontSelect label={T.markFont} value={mark.font ?? 'playfair'} onPick={(font) => set({ font })} />
          <label className="v3-share-field">
            <span>{T.markSecondLine}</span>
            <TextField value={mark.text2 ?? ''} label={T.markSecondLine} onCommit={(text2) => set({ text2 })} />
          </label>
        </>
      )}
      {mark.kind === 'image' && mark.imageData && /^data:image\/png;/.test(mark.imageData) && (
        <div className="v3-row">
          <button type="button" className="v3-button v3-small" data-testid="v3-share-mark-clear-ground" title={T.markClearGround} onClick={async () => {
            const cleared = await withoutGround(mark.imageData!).catch(() => null);
            if (!cleared) { setGroundNote('markNoGround'); return; }
            if (cleared.length > MAX_LOGO_BYTES) { setGroundNote('msgShareTooLarge'); return; }
            setGroundNote('markGroundCleared');
            onLibrary(library.map((m) => (m.id === mark.libraryId ? { ...m, imageData: cleared } : m)));
            set({ imageData: cleared });
          }}>{T.markClearGround}</button>
          {groundNote && <span className="v3-muted v3-small" role="status" data-testid="v3-share-mark-ground-note">{T[groundNote]}</span>}
        </div>
      )}
      {mark.kind !== 'none' && (
        <>
          <Slider label={T.markSize} value={Math.round(mark.size * 100)} min={2} max={30} step={1} show={(v) => say('percent', { value: v })} onDraft={(v) => onPreview?.(v === null ? null : markChange({ size: v / 100 }))} onCommit={(v) => set({ size: v / 100 })} />
          <Slider label={T.markOpacity} value={Math.round(mark.opacity * 100)} min={10} max={100} step={5} show={(v) => say('percent', { value: v })} onDraft={(v) => onPreview?.(v === null ? null : markChange({ opacity: v / 100 }))} onCommit={(v) => set({ opacity: v / 100 })} />
          {mark.kind !== 'image' && (
            <>
              <h3 className="v3-small-heading">{T.markInk}</h3>
              <Segmented label={T.markInk} value={mark.tone ?? 'light'} onPick={(tone) => set({ tone })}
                options={(['light', 'dark', 'auto'] as const).map((t) => ({ value: t, text: T[INK_WORDS[t]] }))} />
            </>
          )}
          <label className="v3-check" title={T.markTileHint}>
            <input type="checkbox" checked={!!mark.tile} data-testid="v3-share-mark-tile" onChange={(event) => set({ tile: event.currentTarget.checked })} />
            <span>{T.markTile}</span>
          </label>
          {mark.tile ? <p className="v3-muted v3-small">{T.markTileHint}</p> : (
            <>
              <h3 className="v3-small-heading">{T.placeOn}</h3>
              <NineGrid value={mark.at} free={!!mark.free} label={T.placeOn} onPick={(at) => set({ at, free: null })} />
              {place}
            </>
          )}
        </>
      )}
    </div>
  );
}

function BorderTab({ finish, onChange, onPreview }: { finish: ShareFinish; onChange: FinishPreviewCommit; onPreview?: FinishPreview }) {
  const border = finish.border;
  const borderChange = (patch: Partial<typeof border>): FinishChange => (f) => ({ ...f, border: { ...f.border, ...patch } });
  const set = (patch: Partial<typeof border>) => onChange(borderChange(patch));
  return (
    <div className="v3-share-border">
      <Segmented label={T.tabBorder} value={border.kind} testId="v3-share-border-kind"
        onPick={(kind) => set({ kind, width: kind === 'none' ? 0 : border.width > 0 ? border.width : 4, ...(kind === 'custom' ? { colour: border.colour ?? '#2f4f4f' } : {}) })}
        options={(['none', 'warmWhite', 'black', 'fromPhoto', 'custom'] as const).map((k) => ({ value: k, text: T[BORDER_WORDS[k]] }))} />
      {border.kind !== 'none' && (
        <>
          {border.kind === 'custom' && <ColourField label={T.borderPick} value={border.colour ?? '#2f4f4f'} onCommit={(colour) => set({ colour })} testId="v3-share-border-colour" />}
          <Slider label={T.borderWidth} value={border.width} min={1} max={MAX_BORDER_PERCENT} step={1} show={(v) => say('percent', { value: v })} onDraft={(width) => onPreview?.(width === null ? null : borderChange({ width }))} onCommit={(width) => set({ width })} />
          <label className="v3-check">
            <input type="checkbox" checked={!!border.deeperBottom} onChange={(event) => set({ deeperBottom: event.currentTarget.checked })} />
            <span>{T.borderDeeper}</span>
          </label>
        </>
      )}
      <p className="v3-muted v3-small">{T.borderShrinks}</p>
    </div>
  );
}
