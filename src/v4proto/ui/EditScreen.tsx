/**
 * Edit: the photo as large as the screen allows, one overlay at a time, the one helper (Suggestions), Adjust (one
 * group open at a time) and the list of changes with Undo. Every photo starts with the automatic edit, explained in
 * plain lines, and Undo goes back to the original. Keys: ← → photos, hold \ for before, Ctrl+Z / Ctrl+Shift+Z.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { V4Engine } from '../engine/engine';
import { RANGES, type Recipe, type SliderKey } from '../engine/types';
import { colourPatches, familyMap, findConfusions, type VisionMode } from '../advice/colourVision';
import { colourCheck } from '../advice/colourCheck';
import { photoChecks } from '../advice/checks';
import { Icon } from './Icon';
import { measureLook } from '../advice/look';
import { shownSuggestions, suggest } from '../advice/helper';
import { editList, useSnapshot } from './App';
import { OverlayCanvas, overlayLegend, type OverlayKind } from './Overlays';

/** Which sliders each line of the automatic edit set, so each line can be switched off and on. */
const AUTO_KEYS: Record<string, SliderKey[]> = {
  Exposure: ['exposure'], Highlights: ['highlights'], Shadows: ['shadows'], Clarity: ['clarity'], Vibrance: ['vibrance'],
  Noise: ['noise', 'colourNoise'], Sharpen: ['sharpen'],
};

const GROUPS: { name: string; sliders: { key: SliderKey; label: string; step: number }[] }[] = [
  { name: 'Light', sliders: [
    { key: 'exposure', label: 'Exposure (stops)', step: 0.05 }, { key: 'contrast', label: 'Contrast', step: 0.05 },
    { key: 'highlights', label: 'Highlights', step: 0.05 }, { key: 'shadows', label: 'Shadows', step: 0.05 },
    { key: 'whites', label: 'Whites', step: 0.05 }, { key: 'blacks', label: 'Blacks', step: 0.05 }] },
  { name: 'Colour', sliders: [
    { key: 'temperature', label: 'Temperature', step: 0.02 }, { key: 'tint', label: 'Tint', step: 0.02 },
    { key: 'vibrance', label: 'Vibrance', step: 0.05 }, { key: 'saturation', label: 'Saturation', step: 0.05 }] },
  { name: 'Presence', sliders: [
    { key: 'texture', label: 'Texture', step: 0.05 }, { key: 'clarity', label: 'Clarity', step: 0.05 },
    { key: 'dehaze', label: 'Dehaze', step: 0.05 }] },
  { name: 'Detail and noise', sliders: [
    { key: 'sharpen', label: 'Sharpening', step: 0.05 }, { key: 'noise', label: 'Noise reduction', step: 0.05 },
    { key: 'colourNoise', label: 'Colour noise reduction', step: 0.05 }] },
];

const fmt = (key: SliderKey, v: number) => (key === 'exposure' ? `${v > 0 ? '+' : ''}${v.toFixed(2)}` : `${v > 0 && RANGES[key][0] < 0 ? '+' : ''}${Math.round(v * 100)}`);
const inField = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'SELECT');

function Slider({ label, k, value, step, disabled, onCommit }: { label: string; k: SliderKey; value: number; step: number; disabled: boolean; onCommit: (v: number) => void }) {
  const [live, setLive] = useState<number | null>(null);
  const shown = live ?? value;
  const commit = () => { if (live !== null && live !== value) onCommit(live); setLive(null); };
  const id = `v4-s-${k}`;
  return (
    <div className="v4-slider">
      <div className="head"><label htmlFor={id}>{label}</label><span>{fmt(k, shown)}</span></div>
      <input id={id} type="range" min={RANGES[k][0]} max={RANGES[k][1]} step={step} value={shown} disabled={disabled}
        onChange={(e) => setLive(Number(e.currentTarget.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit}
        onDoubleClick={() => onCommit(0)} />
    </div>
  );
}

/** Brightness histogram of the picture as it now looks: darks left, brights right. */
function Histogram({ data }: { data: Uint8ClampedArray }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const bins = new Float32Array(64);
    for (let i = 0; i < data.length; i += 4) bins[Math.min(63, Math.floor((0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 4))] += 1;
    const peak = Math.max(...bins.slice(1, 63), 1);
    c.width = 256; c.height = 64;
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, 256, 64);
    g.fillStyle = getComputedStyle(c).color;
    bins.forEach((v, i) => { const h = Math.min(64, (v / peak) * 60); g.fillRect(i * 4, 64 - h, 3, h); });
  }, [data]);
  return <canvas ref={ref} className="if-hist" role="img" aria-label="Brightness histogram: darks on the left, brights on the right" />;
}

export function EditScreen({ engine, opened, onOpened, vision, onVision, focus, onNext, onBack }: { engine: V4Engine; opened: string | null; onOpened: (id: string) => void; vision: VisionMode; onVision: (v: VisionMode) => void; focus: boolean; onNext: () => void; onBack: () => void }) {
  useSnapshot(engine);
  const photos = editList(engine, opened);
  const currentId = opened, setCurrentId = onOpened;
  const [before, setBefore] = useState(false);
  const [compare, setCompare] = useState<number | null>(null);
  const [overlay, setOverlay] = useState<OverlayKind>('none');
  const [open, setOpen] = useState<string | null>(null);
  const [aside, setAside] = useState<Record<string, string[]>>({});
  const index = Math.max(0, photos.findIndex((p) => p.id === currentId));
  const photo = photos[index] ?? null;
  const view = photo ? engine.edit(photo.id) : null;

  useEffect(() => { if (photo) void engine.openEdit(photo.id); }, [engine, photo?.id]);

  const measured = useMemo(() => {
    if (!view?.look) return null;
    const { data, width, height, subject } = view.look;
    const look = measureLook({ data, width, height, subject });
    const patches = colourPatches(data, width, height);
    const blueShare = patches.filter((p) => p.family === 'blue' || p.family === 'teal').reduce((s, p) => s + p.share, 0);
    return { look, patches, families: familyMap(data, width, height), blueShare, colour: colourCheck({ data, width, height }, look, blueShare) };
  }, [view?.look]);
  const confusions = useMemo(() => (measured && vision !== 'off' ? findConfusions(measured.patches, vision) : []), [measured, vision]);
  const m = photo?.measures;
  const checks = useMemo(() => (measured ? photoChecks({ subjectSharpness: m?.subjectSharpness.known && m.subject.known ? m.subjectSharpness.value : null, look: measured.look, colour: measured.colour }) : null), [measured, m]);
  const suggestions = useMemo(() => {
    if (!measured || !view || !photo) return [];
    return suggest({
      look: measured.look, recipe: view.recipe, iso: photo.exif.iso, noise: m?.noise.known ? m.noise.value : null, vision, confusions,
      blueShare: measured.blueShare,
      subjectSharpness: m?.subjectSharpness.known ? m.subjectSharpness.value : null,
      subjectTrusted: Boolean(m?.subject.known && m.subject.confidence !== 'low'),
    });
  }, [measured, view?.recipe, photo, vision, confusions]);

  const go = (d: number) => { const next = photos[Math.max(0, Math.min(photos.length - 1, index + d))]; if (next) { setCurrentId(next.id); setBefore(false); } };
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (!photo || inField(e.target)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) engine.redo(photo.id); else engine.undo(photo.id); return; }
      if (e.key === 'ArrowRight') go(1); else if (e.key === 'ArrowLeft') go(-1); else if (e.key === '\\') setBefore(true);
      else if (e.key.toLowerCase() === 'c' && !e.ctrlKey && !e.metaKey) setCompare((c) => (c === null ? 50 : null)); else return;
      e.preventDefault();
    };
    const up = (e: KeyboardEvent) => { if (e.key === '\\') setBefore(false); };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  });

  if (!photo || !view) {
    return <main className="v4-main"><section className="v4-add"><p>No photos to edit yet. Keep some on Choose first.</p><button type="button" className="btn main" onClick={onBack}>Back to Choose</button></section></main>;
  }

  const ready = view.status === 'ready';
  const picture = before ? (view.beforeUrl ?? view.afterUrl) : view.afterUrl;
  const legend = overlayLegend(overlay, measured?.look ?? null, confusions[0] ?? null, vision !== 'off');
  const setAsideHere = new Set(aside[photo.id] ?? []);
  const { shown, more } = shownSuggestions(suggestions, setAsideHere);
  const setSlider = (key: SliderKey, value: number, label: string) => {
    const recipe: Recipe = { ...view.recipe, sliders: { ...view.recipe.sliders, [key]: Math.round(value * 100) / 100 } };
    engine.change(photo.id, `${label} ${fmt(key, recipe.sliders[key])}`, recipe);
  };
  const similar = photos.filter((p) => p.id !== photo.id && p.exif.model === photo.exif.model && Math.abs((p.exif.takenAt ?? 0) - (photo.exif.takenAt ?? 0)) < 15 * 60_000);

  return (
    <>
      <main className="v4-main">
        <div className={`v4-edit${focus ? ' focus' : ''}`}>
          {!focus && (
            <nav aria-label="Photos to edit">
              <ol className="v4-strip">
                {photos.map((p, i) => (
                  <li key={p.id}><button type="button" aria-current={p.id === photo.id} onClick={() => { setCurrentId(p.id); setBefore(false); }}>
                    {p.thumbUrl && <img className="photo" src={p.thumbUrl} alt="" />}<span className="name">{i + 1}. {p.name}{p.edited ? '' : ''}</span>
                  </button></li>
                ))}
              </ol>
            </nav>
          )}
          <section className="v4-stage" aria-label={photo.name}>
            <div className="v4-row">
              <button type="button" className="btn quiet" onClick={() => go(-1)} disabled={index === 0}>← Previous</button>
              <span className="grow muted">Photo {index + 1} of {photos.length} · {photo.name}</span>
              <button type="button" className="btn quiet" onClick={() => go(1)} disabled={index >= photos.length - 1}>Next →</button>
            </div>
            <div className="v4-frame">
              {picture ? (
                <span className="v4-picture">
                  <img className="photo" src={picture} alt={photo.name} draggable={false} />
                  {compare !== null && !before && view.beforeUrl && (
                    <>
                      <img className="photo if-compare-before" src={view.beforeUrl} alt="" draggable={false} style={{ clipPath: `inset(0 ${100 - compare}% 0 0)` }} />
                      <span className="if-compare-line" style={{ left: `${compare}%` }} aria-hidden="true" />
                      <span className="v4-label if-compare-b">Before</span>
                      <input className="if-compare-range" type="range" min={0} max={100} value={compare} onChange={(e) => setCompare(Number(e.currentTarget.value))} aria-label="Compare: drag to move the line between before and after" data-testid="v4-compare-range" />
                    </>
                  )}
                  {!before && <OverlayCanvas kind={overlay} look={measured?.look ?? null} families={measured?.families ?? null} confusion={confusions[0] ?? null} />}
                </span>
              ) : <span className="muted">{view.message ?? 'Opening the photo.'}</span>}
              {picture && <span className={`v4-label${compare !== null && !before ? ' if-compare-a' : ''}`}>{before ? 'Before' : 'After'}</span>}
              {view.status === 'working' && picture && <span className="v4-working">Updating</span>}
            </div>
            <div className="v4-row">
              <button type="button" className="btn hold" aria-pressed={before} disabled={!view.afterUrl}
                onContextMenu={(e) => e.preventDefault()}
                onPointerDown={() => setBefore(true)} onPointerUp={() => setBefore(false)} onPointerLeave={() => setBefore(false)}
                onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); setBefore(true); } }} onKeyUp={() => setBefore(false)}>
                Hold for before <kbd>\</kbd>
              </button>
              <button type="button" className="btn quiet" aria-pressed={compare !== null} disabled={!view.beforeUrl} onClick={() => setCompare(compare === null ? 50 : null)} data-testid="v4-compare">Compare <kbd>C</kbd></button>
              <button type="button" className="btn quiet" aria-pressed={overlay === 'thirds'} onClick={() => setOverlay(overlay === 'thirds' ? 'none' : 'thirds')} data-testid="v4-grid">Grid</button>
              {overlay !== 'none' && overlay !== 'thirds' && <button type="button" className="btn quiet" onClick={() => setOverlay('none')}><Icon name="eyeOff" /> Hide marks</button>}
            </div>
            {legend && <p className="v4-legend" data-testid="v4-legend">{legend}</p>}
            <p className="v4-source">
              {view.source === 'sensor' ? 'Developed from the RAW sensor data' : photo.kind === 'raw' ? 'Embedded preview only (the RAW could not be developed here)' : `From the ${photo.kind.toUpperCase()} file`}
              {view.pixels ? ` · working copy ${view.pixels.width.toLocaleString('en-GB')} × ${view.pixels.height.toLocaleString('en-GB')}, export at full size` : ''}
            </p>
          </section>
          <aside className="v4-stage" aria-label="Suggestions and adjustments">
            {view.autoNotes.length > 0 && view.autoRecipe && (
              <section className="v4-panel" data-testid="v4-what-changed" aria-labelledby="v4-what-title">
                <h2 id="v4-what-title">Auto edit</h2>
                <ul className="if-changes small">
                  {view.autoNotes.map((n) => {
                    const [what, why] = n.split(' — ');
                    const name = what.split(' ')[0];
                    const keys = AUTO_KEYS[name] ?? [];
                    const auto = view.autoRecipe!.sliders;
                    const on = keys.length > 0 && keys.every((k) => view.recipe.sliders[k] === auto[k]);
                    const flip = () => {
                      const sliders = { ...view.recipe.sliders };
                      for (const k of keys) sliders[k] = on ? 0 : auto[k];
                      engine.change(photo.id, `${name} ${on ? 'off' : 'on'}`, { ...view.recipe, sliders });
                    };
                    return (
                      <li key={n}>
                        <label>
                          <input type="checkbox" role="switch" checked={on} disabled={keys.length === 0 || !view.pixels} onChange={flip} data-testid={`v4-auto-${name.toLowerCase()}`} />
                          <span className="what">{what}</span><span className="why muted">{why}</span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
            {checks && (
              <section className="v4-panel" data-testid="v4-colour-check" aria-labelledby="v4-checks-title">
                <h2 id="v4-checks-title">Checks</h2>
                {view.look && <Histogram data={view.look.data} />}
                <ul className="if-checks small">
                  {checks.map((c) => (
                    <li key={c.id} data-state={c.state}>
                      <button type="button" disabled={!c.show} aria-pressed={c.show ? overlay === c.show : undefined}
                        onClick={() => c.show && setOverlay(overlay === c.show ? 'none' : c.show)} data-testid={`v4-check-${c.id}`}>
                        <Icon name={c.state === 'ok' ? 'check' : c.state === 'warn' ? 'alert' : 'eye'} />
                        <span className="area">{c.area}</span>
                        <span className="t">{c.title}{c.detail && <span className="d muted">{c.detail}</span>}</span>
                        {c.show && <span className="show" aria-hidden="true"><Icon name={overlay === c.show ? 'eyeOff' : 'eye'} /></span>}
                      </button>
                    </li>
                  ))}
                </ul>
                <details className="if-more small">
                  <summary>Colour-blind preview</summary>
                  <select value={vision} onChange={(e) => { onVision(e.currentTarget.value as VisionMode); setOverlay(e.currentTarget.value === 'off' ? 'none' : 'colour'); }} data-testid="v4-vision" aria-label="Colour-blind preview">
                    <option value="off">Off</option>
                    <option value="red-green">Red-green</option>
                    <option value="blue-yellow">Blue-yellow</option>
                  </select>
                </details>
              </section>
            )}
            <section className="v4-panel" data-testid="v4-helper" aria-labelledby="v4-sug-title">
              <h2 id="v4-sug-title">Suggestions{shown.length ? ` (${shown.length} of ${shown.length + more})` : ''}</h2>
              {!ready && !measured ? <p className="muted small">Looking at the picture.</p>
                : shown.length === 0 ? <p className="muted small">Nothing to suggest for this photo.</p>
                  : (
                    <ul className="v4-sugs">
                      {shown.map((s) => (
                        <li key={s.id} className="v4-sug" data-kind={s.id}>
                          <p className="t">{s.title}</p>
                          <p className="r">{s.reason}</p>
                          <div className="v4-row">
                            {s.apply ? (
                              <>
                                <button type="button" className="btn" onClick={() => { engine.change(photo.id, s.label, s.apply!(view.recipe)); setAside((a) => ({ ...a, [photo.id]: [...(a[photo.id] ?? []), s.id] })); }}>Apply</button>
                                <button type="button" className="btn quiet" onClick={() => setAside((a) => ({ ...a, [photo.id]: [...(a[photo.id] ?? []), s.id] }))}>Not now</button>
                              </>
                            ) : <button type="button" className="btn quiet" onClick={() => setAside((a) => ({ ...a, [photo.id]: [...(a[photo.id] ?? []), s.id] }))}>OK</button>}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
            </section>
            <section className="v4-panel" aria-label="Adjust">
              {GROUPS.map((group) => (
                <div key={group.name} className="v4-group">
                  <button type="button" aria-expanded={open === group.name} onClick={() => setOpen(open === group.name ? null : group.name)}>
                    <span aria-hidden="true">{open === group.name ? '▾' : '▸'}</span>{group.name}
                  </button>
                  {open === group.name && group.sliders.map((s) => (
                    <Slider key={s.key} k={s.key} label={s.label} step={s.step} value={view.recipe.sliders[s.key]} disabled={!view.pixels}
                      onCommit={(v) => setSlider(s.key, v, s.label)} />
                  ))}
                </div>
              ))}
            </section>
            <section className="v4-panel hide-in-focus" aria-labelledby="v4-changes">
              <h2 id="v4-changes">Changes</h2>
              {view.history.labels.length === 0 ? <p className="muted small">Original.</p> : (
                <ol className="v4-history">
                  {view.history.labels.map((label, i) => <li key={`${label}-${i}`} className={i >= view.history.position ? 'future' : undefined}>{label}</li>)}
                </ol>
              )}

              <div className="v4-row">
                <button type="button" className="btn" disabled={view.history.position === 0} onClick={() => engine.undo(photo.id)}>Undo</button>
                <button type="button" className="btn" disabled={view.history.position >= view.history.labels.length} onClick={() => engine.redo(photo.id)}>Redo</button>
                <button type="button" className="btn quiet" disabled={view.history.position === 0} onClick={() => engine.change(photo.id, 'Back to original', { ...view.recipe, sliders: { ...view.recipe.sliders, ...Object.fromEntries(Object.keys(view.recipe.sliders).map((k) => [k, 0])) }, subject: null })}>Back to original</button>
              </div>
            </section>
          </aside>
        </div>
      </main>
      <footer className="v4-foot">
        <span className="grow v4-status">Every change can be undone<span className="keys"> (<kbd>Ctrl</kbd>+<kbd>Z</kbd>)</span>. Originals are never changed.</span>
        {similar.length > 0 && <button type="button" className="btn hide-in-focus" onClick={() => engine.copyRecipe(photo.id, similar.map((p) => p.id))}>Copy this edit to {similar.length} similar</button>}
        <button type="button" className="btn main" onClick={onNext}>Next: Export</button>
      </footer>
    </>
  );
}
