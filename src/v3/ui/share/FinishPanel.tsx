/**
 * Share's finishing panel (in the dock wrapper): tabs Overlay | Watermark | Border, one at a time, and "Apply to:
 * Selected shapes | All shapes | All N photos". Every change reaches all the targets as ONE Undo step.
 *
 * - Overlay: V2-style rows built from {fields} (overlayRows.ts): drag or ↑ ↓ to reorder, a style per row, show or hide,
 *   remove, + Add row, + a field, saved presets; the rows block snaps as one to 9 points.
 * - Watermark: the InFlight kite, your own PNG or SVG (read in this window only, never uploaded), or a signature line;
 *   size, opacity, 9-point snap.
 * - Border: none / warm white / black / from the photo, width, deeper bottom. The border shrinks the photo.
 */
import { useId, useRef, useState, type ReactNode } from 'react';
import { MAX_BORDER_PERCENT, type BorderKind } from '../../../core/borderLayout';
import {
  addRow, appendField, applyPreset, moveRow, NINE_POINTS, OVERLAY_FIELD_NAMES, removeRow, rowText, savePreset, updateRow,
  type NinePoint, type OverlayFacts, type OverlayPreset, type OverlayRowStyle,
} from '../../../core/overlayRows';
import type { ApplyScope, ShareFinish, WatermarkKind } from '../../../core/shareDoc';
import { T, say, type TextKey } from '../text';

export type FinishTab = 'overlay' | 'watermark' | 'border';

const AT_WORDS: Record<NinePoint, TextKey> = {
  'top-left': 'atTopLeft', top: 'atTop', 'top-right': 'atTopRight', left: 'atLeft', centre: 'atCentre', right: 'atRight',
  'bottom-left': 'atBottomLeft', bottom: 'atBottom', 'bottom-right': 'atBottomRight',
};
const STYLE_WORDS: Record<OverlayRowStyle, TextKey> = { title: 'styleTitle', normal: 'styleNormal', small: 'styleSmall' };
const MARK_WORDS: Record<WatermarkKind, TextKey> = { none: 'markNone', kite: 'markKite', image: 'markOwn', signature: 'markSignature' };
const BORDER_WORDS: Record<BorderKind, TextKey> = { none: 'borderNone', warmWhite: 'borderWarmWhite', black: 'borderBlack', fromPhoto: 'borderFromPhoto' };

/** Nine buttons in a 3 × 3 grid; the chosen one is marked with a dot and a tick for screen readers (never colour alone). */
function NineGrid({ value, onPick, label }: { value: NinePoint; onPick: (at: NinePoint) => void; label: string }) {
  return (
    <div className="v3-share-nine" role="radiogroup" aria-label={label}>
      {NINE_POINTS.map((at) => (
        <button key={at} type="button" role="radio" aria-checked={value === at} aria-label={T[AT_WORDS[at]]} title={T[AT_WORDS[at]]}
          onClick={() => onPick(at)} className="v3-share-nine-dot">
          <span aria-hidden="true">{value === at ? '●' : '·'}</span>
        </button>
      ))}
    </div>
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

function Slider({ label, value, min, max, step, show, onCommit }: { label: string; value: number; min: number; max: number; step: number; show: (v: number) => string; onCommit: (v: number) => void }) {
  const id = useId();
  const [draft, setDraft] = useState<number | null>(null);
  const shown = draft ?? value;
  const done = () => { if (draft !== null && draft !== value) onCommit(draft); setDraft(null); };
  return (
    <div className="v3-share-slider">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="range" min={min} max={max} step={step} value={shown} aria-valuetext={show(shown)}
        onChange={(event) => setDraft(Number(event.currentTarget.value))} onPointerUp={done} onKeyUp={done} onBlur={done} />
      <output htmlFor={id}>{show(shown)}</output>
    </div>
  );
}

export function FinishPanel({ tab, onTab, finish, facts, scope, onScope, counts, onChange, presets, onPresets, footer }: {
  tab: FinishTab;
  onTab: (tab: FinishTab) => void;
  finish: ShareFinish;
  facts: OverlayFacts;
  scope: ApplyScope;
  onScope: (scope: ApplyScope) => void;
  counts: { selected: number; shapes: number; photos: number };
  onChange: (change: (finish: ShareFinish) => ShareFinish) => void;
  presets: OverlayPreset[];
  onPresets: (presets: OverlayPreset[]) => void;
  footer: ReactNode;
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
      <div id="v3-share-tabpanel" role="tabpanel" aria-labelledby={`v3-share-tab-${tab}`} className="v3-share-tabpanel">
        {tab === 'overlay' && <OverlayTab finish={finish} facts={facts} onChange={onChange} presets={presets} onPresets={onPresets} />}
        {tab === 'watermark' && <WatermarkTab finish={finish} onChange={onChange} />}
        {tab === 'border' && <BorderTab finish={finish} onChange={onChange} />}
      </div>
      {footer}
    </div>
  );
}

function OverlayTab({ finish, facts, onChange, presets, onPresets }: {
  finish: ShareFinish; facts: OverlayFacts; onChange: (change: (f: ShareFinish) => ShareFinish) => void; presets: OverlayPreset[]; onPresets: (p: OverlayPreset[]) => void;
}) {
  const block = finish.overlay;
  const setBlock = (next: (b: typeof block) => typeof block) => onChange((f) => ({ ...f, overlay: next(f.overlay) }));
  const dragging = useRef<number | null>(null);
  const [presetName, setPresetName] = useState('');
  const [chosen, setChosen] = useState('');
  return (
    <div className="v3-share-rows">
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
              <select className="v3-share-select" aria-label={say('rowStyle', { n })} value={row.style}
                onChange={(event) => { const style = event.currentTarget.value as OverlayRowStyle; setBlock((b) => updateRow(b, row.id, { style })); }}>
                {(['title', 'normal', 'small'] as const).map((s) => <option key={s} value={s}>{T[STYLE_WORDS[s]]}</option>)}
              </select>
              <label className="v3-share-eye" title={say('rowShow', { n })}>
                <input type="checkbox" checked={row.shown} aria-label={say('rowShow', { n })}
                  onChange={(event) => { const shown = event.currentTarget.checked; setBlock((b) => updateRow(b, row.id, { shown })); }} />
              </label>
              <span className="v3-share-row-moves">
                <button type="button" className="v3-icon-button" aria-label={say('rowUp', { n })} title={say('rowUp', { n })} disabled={i === 0} onClick={() => setBlock((b) => moveRow(b, i, i - 1))}>↑</button>
                <button type="button" className="v3-icon-button" aria-label={say('rowDown', { n })} title={say('rowDown', { n })} disabled={i === block.rows.length - 1} onClick={() => setBlock((b) => moveRow(b, i, i + 1))}>↓</button>
                <button type="button" className="v3-icon-button" aria-label={say('rowRemove', { n })} title={say('rowRemove', { n })} onClick={() => setBlock((b) => removeRow(b, row.id))}>✕</button>
              </span>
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
      <h3 className="v3-small-heading">{T.placeOn}</h3>
      <NineGrid value={block.at} label={T.placeOn} onPick={(at) => setBlock((b) => ({ ...b, at }))} />
      <h3 className="v3-small-heading">{T.presetsLabel}</h3>
      {presets.length === 0 ? <p className="v3-muted v3-small">{T.presetNone}</p> : (
        <div className="v3-row">
          <select className="v3-share-select" aria-label={T.presetsLabel} value={chosen} onChange={(event) => setChosen(event.currentTarget.value)}>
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
    </div>
  );
}

function WatermarkTab({ finish, onChange }: { finish: ShareFinish; onChange: (change: (f: ShareFinish) => ShareFinish) => void }) {
  const mark = finish.watermark;
  const file = useRef<HTMLInputElement>(null);
  const [bad, setBad] = useState(false);
  const set = (patch: Partial<typeof mark>) => onChange((f) => ({ ...f, watermark: { ...f.watermark, ...patch } }));
  return (
    <div className="v3-share-mark">
      <Segmented label={T.tabWatermark} value={mark.kind} onPick={(kind) => { if (kind === 'image' && !mark.imageData) file.current?.click(); else set({ kind }); }}
        options={(['none', 'kite', 'image', 'signature'] as const).map((k) => ({ value: k, text: T[MARK_WORDS[k]] }))} />
      <input ref={file} type="file" accept="image/png,image/svg+xml" hidden onChange={(event) => {
        const picked = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!picked) return;
        if (!/^image\/(png|svg\+xml)$/.test(picked.type) || picked.size > 4_000_000) { setBad(true); return; }
        setBad(false);
        const reader = new FileReader();
        reader.onload = () => { if (typeof reader.result === 'string') set({ kind: 'image', imageData: reader.result }); };
        reader.readAsDataURL(picked);
      }} />
      {mark.kind === 'image' && <button type="button" className="v3-button v3-small" onClick={() => file.current?.click()}>{T.markOwnPick}</button>}
      {bad && <p role="alert">{T.markOwnBad}</p>}
      {mark.kind === 'signature' && (
        <label className="v3-share-field">
          <span>{T.markSignatureText}</span>
          <TextField value={mark.text} label={T.markSignatureText} onCommit={(text) => set({ text })} />
        </label>
      )}
      {mark.kind !== 'none' && (
        <>
          <Slider label={T.markSize} value={Math.round(mark.size * 100)} min={2} max={30} step={1} show={(v) => say('percent', { value: v })} onCommit={(v) => set({ size: v / 100 })} />
          <Slider label={T.markOpacity} value={Math.round(mark.opacity * 100)} min={10} max={100} step={5} show={(v) => say('percent', { value: v })} onCommit={(v) => set({ opacity: v / 100 })} />
          <h3 className="v3-small-heading">{T.placeOn}</h3>
          <NineGrid value={mark.at} label={T.placeOn} onPick={(at) => set({ at })} />
        </>
      )}
    </div>
  );
}

function BorderTab({ finish, onChange }: { finish: ShareFinish; onChange: (change: (f: ShareFinish) => ShareFinish) => void }) {
  const border = finish.border;
  const set = (patch: Partial<typeof border>) => onChange((f) => ({ ...f, border: { ...f.border, ...patch } }));
  return (
    <div className="v3-share-border">
      <Segmented label={T.tabBorder} value={border.kind} testId="v3-share-border-kind"
        onPick={(kind) => set({ kind, width: kind === 'none' ? 0 : border.width > 0 ? border.width : 4 })}
        options={(['none', 'warmWhite', 'black', 'fromPhoto'] as const).map((k) => ({ value: k, text: T[BORDER_WORDS[k]] }))} />
      {border.kind !== 'none' && (
        <>
          <Slider label={T.borderWidth} value={border.width} min={1} max={MAX_BORDER_PERCENT} step={1} show={(v) => say('percent', { value: v })} onCommit={(width) => set({ width })} />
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
