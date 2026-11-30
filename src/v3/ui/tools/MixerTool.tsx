/**
 * Colour mixer: eight colours, each named in words with a swatch (never colour alone), and Hue, Saturation and Brightness
 * for the chosen one (the PhotoEdit `mixer`, `MIXER_*` in src/core/curveMixer.ts; greys and near-greys are left alone).
 * Sliders draft to the GPU preview while they move and make one Undo step on release.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { MIXER_BANDS, isNeutralMixer, type ColourMixer } from '../../../core/curveMixer';
import type { EditTabSlotProps } from '../editTabSlots';
import { T, say, type TextKey } from '../text';
import { MIXER_CHANNELS, bandChanged, mixerOf, mixerValue, resetBand, withMixerValue, type MixerChannel } from '../toolsLogic';
import { DraftSlider, ToolFrame } from './toolKit';

const BAND_WORDS: Record<typeof MIXER_BANDS[number], TextKey> = {
  red: 'mixerRed', orange: 'mixerOrange', yellow: 'mixerYellow', green: 'mixerGreen', aqua: 'mixerAqua', blue: 'mixerBlue', purple: 'mixerPurple', magenta: 'mixerMagenta',
};
/** Swatch colours beside each name (the word always says which colour it is). */
const SWATCH = ['#d8443a', '#e2873a', '#e3cb3c', '#4fae4c', '#3fb5b3', '#3f6fd8', '#8a55c9', '#cf4fa8'];
const CHANNEL_WORDS: Record<MixerChannel, [TextKey, TextKey]> = {
  hue: ['mixerHue', 'mixerHueTip'], saturation: ['mixerSaturation', 'mixerSaturationTip'], luminance: ['mixerLuminance', 'mixerLuminanceTip'],
};
const signed = (value: number) => (value > 0 ? `+${value}` : value < 0 ? `−${Math.abs(value)}` : '0');

export function MixerTool({ engine, id, photo, recipe, onDraft, onCommit, onBack }: EditTabSlotProps & { onBack: () => void }) {
  const ready = Boolean(recipe) && (photo.edit.status === 'ready' || photo.edit.status === 'left-as-shot');
  const mixer = useMemo(() => mixerOf(recipe?.mixer), [recipe?.mixer]);
  const [band, setBand] = useState(0);
  const bandsRef = useRef<HTMLDivElement>(null);
  useEffect(() => () => onDraft(null), [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = (next: ColourMixer) => {
    if (!ready) return;
    engine.updateRecipe(id, { mixer: next });
    onCommit();
  };
  const name = T[BAND_WORDS[MIXER_BANDS[band]]];

  const onBandKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    const to = event.key === 'Home' ? 0 : event.key === 'End' ? MIXER_BANDS.length - 1 : step ? (band + step + MIXER_BANDS.length) % MIXER_BANDS.length : null;
    if (to === null) return;
    event.preventDefault();
    event.stopPropagation(); // the arrows choose a colour, never the photo
    setBand(to);
    bandsRef.current?.querySelector<HTMLButtonElement>(`[data-band="${to}"]`)?.focus();
  };

  return (
    <ToolFrame title={T.toolMixer} tip={T.toolMixerTip} onBack={onBack} testId="v3-tool-mixer">
      <div className="v3-mixer-bands" role="radiogroup" aria-label={T.mixerColour} ref={bandsRef} onKeyDown={onBandKeys}>
        {MIXER_BANDS.map((key, index) => {
          const word = T[BAND_WORDS[key]];
          const changed = bandChanged(mixer, index);
          return (
            <button key={key} type="button" role="radio" aria-checked={band === index} tabIndex={band === index ? 0 : -1} data-band={index}
              className="v3-mixer-band" onClick={() => setBand(index)} data-testid="v3-mixer-band"
              aria-label={changed ? say('mixerBandChanged', { colour: word }) : word}>
              <span className="v3-mixer-swatch" aria-hidden="true" style={{ background: SWATCH[index] }} />
              <span className="v3-mixer-name">{word}</span>
              {changed && <span className="v3-mixer-changed" aria-hidden="true">•</span>}
            </button>
          );
        })}
      </div>
      {MIXER_CHANNELS.map((channel) => (
        <DraftSlider key={`${channel}-${band}`} label={`${name} · ${T[CHANNEL_WORDS[channel][0]]}`} tip={T[CHANNEL_WORDS[channel][1]]}
          min={-100} max={100} step={1} value={mixerValue(mixer, channel, band)} format={signed} disabled={!ready}
          testId={`v3-mixer-${channel}`}
          onDraft={(value) => { if (recipe) onDraft({ ...recipe, mixer: withMixerValue(mixer, channel, band, value) }); }}
          onCommit={(value) => save(withMixerValue(mixer, channel, band, value))} />
      ))}
      <p className="v3-muted v3-tool-hint">{T.mixerGreys}</p>
      <div className="v3-tool-row">
        <button type="button" className="v3-button v3-small" disabled={!ready || !bandChanged(mixer, band)} onClick={() => save(resetBand(mixer, band))} data-testid="v3-mixer-reset-band">
          {say('mixerResetBand', { colour: name })}
        </button>
        <button type="button" className="v3-button v3-small" disabled={!ready || isNeutralMixer(mixer)} onClick={() => save(mixerOf(undefined))} data-testid="v3-mixer-reset-all">
          {T.mixerResetAll}
        </button>
      </div>
    </ToolFrame>
  );
}
