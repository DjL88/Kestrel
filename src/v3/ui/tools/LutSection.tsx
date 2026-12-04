/**
 * Edit › More › Styles › Colour LUTs (.cube), behind a disclosure (B6). A .cube file is read and checked on this device
 * (src/core/cubeLut.ts: 1D or 3D, at most 65 points per side and 12 MB), kept on the device (src/providers/lutStore.ts)
 * and put on the photo as a small reference with an amount: one engine call, so one Undo step, and the same pass for the
 * screen and every export. A photo whose LUT is not on this device says so in words; nothing is guessed in its place.
 */
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { lutById, MAX_CUBE_BYTES, parseCube } from '../../../core/cubeLut';
import { keepLut, loadStoredLuts, onLutsChange, removeLut, storedLuts } from '../../../providers/lutStore';
import { CommitSlider } from '../CommitSlider';
import type { EditTabSlotProps } from '../editTabSlots';
import { T, percent, say } from '../text';

export function LutSection({ engine, id, recipe, ready }: Pick<EditTabSlotProps, 'engine' | 'id' | 'recipe'> & { ready: boolean }) {
  const [luts, setLuts] = useState(storedLuts);
  const [loaded, setLoaded] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const off = onLutsChange(() => setLuts(storedLuts()));
    void loadStoredLuts().then(() => setLoaded(true));
    return off;
  }, []);
  useEffect(() => setNote(null), [id]);

  const ref = recipe?.lut;
  const missing = Boolean(ref && loaded && !lutById(ref.id));

  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > MAX_CUBE_BYTES) { setNote(T.lutTooBig); return; }
    const result = parseCube(await file.text(), file.name);
    if (!result.ok) { setNote(result.error === 'badSize' || result.error === 'tooBig' ? T.lutTooBig : T.lutBad); return; }
    const kept = await keepLut(result.lut);
    if (kept === 'full') { setNote(T.lutFull); return; }
    setNote(kept === 'session' ? `${say('lutAdded', { name: result.lut.name })} ${T.lutSession}` : say('lutAdded', { name: result.lut.name }));
    if (ready) engine.updateRecipe(id, { lut: { id: result.lut.id, name: result.lut.name, amount: 1 } });
  };

  return (
    <details className="v3-style-more" data-testid="v3-luts" open={Boolean(ref) || undefined}>
      <summary>{T.lutTitle}</summary>
      <p className="v3-muted v3-tool-hint">{T.lutHint}</p>
      {missing && ref && <p className="v3-tool-note" role="status" data-testid="v3-lut-missing">{say('lutMissing', { name: ref.name })}</p>}
      {ref && (
        <section className="v3-style-strength" aria-label={T.lutAmount} data-testid="v3-lut-amount">
          <CommitSlider label={`${T.lutAmount}: ${ref.name}`} min={0} max={100} step={5} value={Math.round(ref.amount * 100)} format={percent}
            disabled={!ready} onCommit={(value) => engine.updateRecipe(id, { lut: { ...ref, amount: value / 100 } })} />
          <button type="button" className="v3-button v3-small" disabled={!ready} onClick={() => engine.updateRecipe(id, { lut: undefined })}
            data-testid="v3-lut-remove">{T.lutRemove}</button>
        </section>
      )}
      {luts.length ? (
        <ul className="v3-style-list" data-testid="v3-lut-list">
          {luts.map((lut) => {
            const on = ref?.id === lut.id;
            return (
              <li key={lut.id} className="v3-lut-row" data-testid="v3-lut">
                <button type="button" className="v3-button v3-small" data-applied={on} disabled={!ready} aria-pressed={on}
                  aria-label={say('lutUse', { name: lut.name })}
                  onClick={() => engine.updateRecipe(id, { lut: { id: lut.id, name: lut.name, amount: on && ref ? ref.amount : 1 } })}>
                  {lut.name}
                </button>
                <span className="v3-muted">{lut.kind.toUpperCase()} · {lut.size}</span>
                {on && <span className="v3-style-on"><span aria-hidden="true">✓ </span>{T.stylesApplied}</span>}
                <button type="button" className="v3-button v3-small" onClick={() => { void removeLut(lut.id); }}>{T.lutForget}</button>
              </li>
            );
          })}
        </ul>
      ) : <p className="v3-muted">{T.lutNone}</p>}
      <div className="v3-tool-row">
        <button type="button" className="v3-button v3-small" onClick={() => fileRef.current?.click()} data-testid="v3-lut-import">{T.lutImport}</button>
        <input ref={fileRef} type="file" accept=".cube,text/plain" hidden onChange={(e) => { void importFile(e); }} data-testid="v3-lut-file" />
      </div>
      {note && <p className="v3-tool-note" role="status" data-testid="v3-lut-note">{note}</p>}
    </details>
  );
}
