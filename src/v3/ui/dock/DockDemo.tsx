/**
 * A check page for docking and the dial (v3.html?check=dock): a stand-in photo and a panel with one real V3 slider,
 * inside the real shell. Edit (P5) and Share (P7) put their own panels in `DockLayout`; until they land, this page is
 * how the docking, the dial and the pencil set-up are checked in the browser tests. It shows no photo of anyone's and
 * changes nothing in the engine.
 */
import { useState } from 'react';
import { CommitSlider } from '../CommitSlider';
import { T } from '../text';
import { DockLayout } from './DockLayout';

export function DockDemo() {
  const [value, setValue] = useState(0);
  const [commits, setCommits] = useState(0);
  return (
    <DockLayout
      panelId="check"
      title={T.placeEdit}
      panel={(
        // The slider says its Auto value (0), so a dial press can put it back (see input/sliderDial.ts).
        <div className="v3-dock-demo-panel" ref={(element) => element?.querySelector('input[type="range"]')?.setAttribute('data-auto-value', '0')}>
          <CommitSlider label="Exposure" min={-5} max={5} step={0.1} value={value}
            format={(v) => (v > 0 ? `+${v.toFixed(1)}` : v.toFixed(1))}
            onCommit={(next) => { setValue(next); setCommits((n) => n + 1); }} />
          <p data-testid="v3-demo-commits">{commits}</p>
        </div>
      )}
    >
      <div className="v3-dock-demo-photo" data-testid="v3-demo-photo" role="img" aria-label="A drawn stand-in picture" />
    </DockLayout>
  );
}

export const isDockCheck = () => typeof location !== 'undefined' && new URLSearchParams(location.search).get('check') === 'dock';
