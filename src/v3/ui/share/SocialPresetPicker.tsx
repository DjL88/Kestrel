import { useId, useState, type ReactNode } from 'react';
import { PLATFORM_NAMES, SHARE_PRESETS, SOCIAL_PLATFORMS, ratioLabel, type SharePreset, type SocialPlatformId } from '../../../core/shareShapes';
import { T, type TextKey } from '../text';
import { PlatformMark } from './PlatformLogo';
import './socialPicker.css';

/** V2-style quick choices, then just the sizes for the chosen destination. No preset or crop state lives here. */
export function SocialPresetPicker({ presetButton }: { presetButton: (preset: SharePreset, label: string) => ReactNode }) {
  const [platform, setPlatform] = useState<SocialPlatformId>(SOCIAL_PLATFORMS[0]);
  const optionsId = useId();
  return (
    <>
      <h3 className="v3-small-heading">{T.shareGroupSocial}</h3>
      <p className="v3-muted v3-small">{T.platformSizesNote}</p>
      <div className="v3-share-social-picker" role="group" aria-label={T.shareGroupSocial} data-testid="v3-share-platforms">
        {SOCIAL_PLATFORMS.map((id) => (
          <button key={id} type="button" className="v3-button v3-share-social-platform" data-platform={id}
            aria-pressed={platform === id} aria-controls={optionsId} onClick={() => setPlatform(id)}>
            <PlatformMark platform={id} />
            <span>{PLATFORM_NAMES[id]}</span>
          </button>
        ))}
      </div>
      <div id={optionsId} className="v3-share-presets v3-share-social-sizes" role="group" aria-label={PLATFORM_NAMES[platform]} data-testid="v3-share-social-sizes">
        {SHARE_PRESETS.filter((p) => p.platform === platform).map((p) => presetButton(p, `${T[`use${p.use}` as TextKey]} ${ratioLabel(p.aspect ?? 1)}`))}
      </div>
    </>
  );
}
