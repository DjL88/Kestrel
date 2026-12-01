/**
 * Settings: appearance (theme, text size, calm motion, calm readouts, left-handed), how an area is shown on the photo,
 * Auto Correct for camera and lens names (AutoCorrectSection.tsx), which gestures are on, whether the graphics processor may draw the edit picture (only behind the 'gpu-finish' flag until it is wired), the optional model packs (PacksSection.tsx), the language, and Controls (macro pads, dials, TourBox-type controllers, game controllers,
 * pencil), and Learn my style from my library (StyleLearnSection.tsx), then About (Credits and Licences, AboutSection.tsx)
 * and Build information. Every change applies at once and is kept in this browser only.
 */
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { chordLabel, eventChord } from '../../v2/ui/commands/keymap';
import { LANGUAGES, type LanguageCode } from '../../core/locale';
import { chooseLanguage, language } from '../../i18n/messages';
import {
  BUTTON_COMMANDS, BUTTON_SLOTS, DIAL_MODES, DIAL_SLOTS, canLearn, commandForSlot, withButtonCommand, withFunctionKeys, withLearntChord,
  type DialMode, type PadSlot,
} from './input/controls';
import { commandById, type V3CommandId } from './input/commands';
import { lastPointerKind, subscribePointerKind } from './input/pen';
import { slotName } from './KeySheet';
import { BuildInfoSection } from './BuildInfoSection';
import { AboutSection, type AboutPart } from './AboutSection';
import { PacksSection } from './PacksSection';
import { CloudSection } from './CloudSection';
import { AiSection } from './AiSection';
import { AutoCorrectSection } from './AutoCorrectSection';
import { readPrewarmEnabled, savePrewarmEnabled } from '../../providers/prewarmSettings';
import { readPlaceInFiles, savePlaceInFiles } from '../../providers/placeInFiles';
import { StyleLearnSection } from './StyleLearnSection';
import type { V3Engine } from '../contract';
import { Sheet } from './Sheet';
import {
  OVERLAY_COLOURS, OVERLAY_HEX, OVERLAY_STYLES, TEXT_SCALES, updateSettings, useV3Settings,
  type GestureSwitches, type LookChoice, type OverlayColour, type OverlayStyle, type ThemeChoice,
} from './settings';
import { gpuFinishFlagOn, type GraphicsChoice } from '../../providers/gpu/gpuFlag';
import { T, say } from './text';

function Choice<V extends string | number>({ legend, name, value, options, onChange }: {
  legend: string;
  name: string;
  value: V;
  options: readonly { value: V; label: string; swatch?: string }[];
  onChange: (value: V) => void;
}) {
  return (
    <fieldset className="v3-choice">
      <legend>{legend}</legend>
      <div className="v3-choice-options">
        {options.map((option) => (
          <label key={String(option.value)} className="v3-choice-option">
            <input type="radio" name={name} checked={value === option.value} onChange={() => onChange(option.value)} />
            {option.swatch && <span className="v3-swatch" style={{ background: option.swatch }} aria-hidden="true" />}
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Switch({ label, hint, checked, onChange, testId }: { label: string; hint?: string; checked: boolean; onChange: (on: boolean) => void; testId?: string }) {
  return (
    <label className="v3-switch-row">
      <input type="checkbox" role="switch" checked={checked} onChange={(event) => onChange(event.currentTarget.checked)} data-testid={testId} />
      <span className="v3-switch-text"><span>{label}</span>{hint && <span className="v3-muted">{hint}</span>}</span>
      <span className="v3-switch-word" aria-hidden="true">{checked ? '✓' : ''}</span>
    </label>
  );
}

const COLOUR_WORDS: Record<OverlayColour, 'colourCopper' | 'colourBlue' | 'colourYellow' | 'colourMagenta' | 'colourWhite'> = {
  copper: 'colourCopper', blue: 'colourBlue', yellow: 'colourYellow', magenta: 'colourMagenta', white: 'colourWhite',
};
const STYLE_WORDS: Record<OverlayStyle, 'overlayTint' | 'overlayOutline' | 'overlayGrey'> = { tint: 'overlayTint', outline: 'overlayOutline', grey: 'overlayGrey' };
const DIAL_WORDS: Record<DialMode, 'dialSlider' | 'dialPhotos' | 'dialZoom'> = { slider: 'dialSlider', photos: 'dialPhotos', zoom: 'dialZoom' };
const GESTURE_WORDS: Record<keyof GestureSwitches, 'gestureSwipe' | 'gesturePinch' | 'gestureDoubleTap' | 'gestureHold' | 'gestureTwoFingerTap'> = {
  swipe: 'gestureSwipe', pinch: 'gesturePinch', doubleTap: 'gestureDoubleTap', hold: 'gestureHold', twoFingerTap: 'gestureTwoFingerTap',
};

export function SettingsSheet({ open, onClose, isMac, gamepadName, onLearnt, account, learning: learningSection, engine, about = null }: {
  /** Open Settings at About with this part unfolded (the desktop menu's Help › Build information…). */
  about?: AboutPart | null;
  open: boolean;
  /** The engine, so "Learn my style from my library" runs as a Jobs item (optional: without it, it runs here). */
  engine?: V3Engine | null;
  /** Settings › Account (optional; from V2). */
  account?: ReactNode;
  /** Settings › Learning from your edits (EditLearningSection.tsx). */
  learning?: ReactNode;
  onClose: () => void;
  isMac: boolean;
  gamepadName: string | null;
  onLearnt: (text: string) => void;
}) {
  const settings = useV3Settings();
  const [learning, setLearning] = useState<PadSlot | null>(null);
  const [prewarm, setPrewarm] = useState(() => readPrewarmEnabled());
  const [placeInFiles, setPlaceInFiles] = useState(() => readPlaceInFiles());
  const pointer = useSyncExternalStore(subscribePointerKind, lastPointerKind, () => null);

  // Opened at About (Help › Build information… on the desktop app): bring it into view, calmly.
  useEffect(() => {
    if (!open || !about) return undefined;
    const timer = window.setTimeout(() => document.getElementById('v3-set-about')?.scrollIntoView({ block: 'start' }), 0);
    return () => window.clearTimeout(timer);
  }, [open, about]);

  // Learn: the next key pressed (from the device) is that slot's key. Esc cancels. Nothing else sees that key.
  useEffect(() => {
    if (!learning) return undefined;
    const take = (event: KeyboardEvent) => {
      const chord = eventChord(event, isMac);
      if (!chord) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (chord === 'Escape' || !canLearn(chord)) { setLearning(null); return; }
      updateSettings((now) => ({ ...now, controls: withLearntChord(now.controls, learning, chord) }));
      onLearnt(say('msgLearned', { slot: slotName(learning), chord: chordLabel(chord, isMac) }));
      setLearning(null);
    };
    window.addEventListener('keydown', take, true);
    return () => window.removeEventListener('keydown', take, true);
  }, [learning, isMac, onLearnt]);

  const controls = settings.controls;
  const commandOptions: { value: V3CommandId | ''; label: string }[] = [
    { value: '', label: T.nothing },
    ...BUTTON_COMMANDS.map((id) => ({ value: id, label: T[commandById(id).label] })),
  ];

  const slotRow = (slot: PadSlot) => (
    <tr key={slot}>
      <th scope="row">{slotName(slot)}</th>
      <td>
        {learning === slot
          ? <span className="v3-learning" role="status">{T.learnWaiting}</span>
          : <kbd>{controls.chords[slot] ? chordLabel(controls.chords[slot], isMac) : T.notSet}</kbd>}
      </td>
      <td>
        <button type="button" className="v3-shell-button" onClick={() => setLearning(learning === slot ? null : slot)}
          aria-pressed={learning === slot} aria-label={`${T.learn}: ${slotName(slot)}`}>{T.learn}</button>
      </td>
      <td>
        {(BUTTON_SLOTS as readonly string[]).includes(slot) ? (
          <select aria-label={`${T.doesCommand}: ${slotName(slot)}`} value={controls.buttons[slot as (typeof BUTTON_SLOTS)[number]] ?? ''}
            onChange={(event) => {
              const value = event.currentTarget.value as V3CommandId | '';
              updateSettings((now) => ({ ...now, controls: withButtonCommand(now.controls, slot as (typeof BUTTON_SLOTS)[number], value || null) }));
            }}>
            {commandOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        ) : <span className="v3-muted">{T[commandById(commandForSlot(controls, slot) ?? 'slider.reset').label]}</span>}
      </td>
    </tr>
  );

  return (
    <Sheet open={open} title={T.settingsTitle} onClose={() => { setLearning(null); onClose(); }} testId="v3-settings" wide>
      {account}
      <section className="v3-settings-section" aria-labelledby="v3-set-appearance">
        <h3 id="v3-set-appearance">{T.appearanceHeading}</h3>
        <Choice<ThemeChoice> legend={T.theme} name="v3-theme" value={settings.theme}
          options={[{ value: 'auto', label: T.themeSystem }, { value: 'dark', label: T.themeDark }, { value: 'light', label: T.themeLight }]}
          onChange={(theme) => updateSettings((now) => ({ ...now, theme }))} />
        <Choice<LookChoice> legend={T.look} name="v3-look" value={settings.look}
          options={[{ value: 'classic', label: T.lookClassic }, { value: 'clay', label: T.lookClay }, { value: 'tide', label: T.lookTide }, { value: 'graphite', label: T.lookGraphite }]}
          onChange={(look) => updateSettings((now) => ({ ...now, look }))} />
        <Choice legend={T.textSize} name="v3-text" value={settings.textScale}
          options={TEXT_SCALES.map((scale) => ({ value: scale, label: say('jobPercent', { value: Math.round(scale * 100) }) }))}
          onChange={(textScale) => updateSettings((now) => ({ ...now, textScale }))} />
        <Switch label={T.calmMotion} hint={T.calmMotionHint} checked={settings.calmMotion} testId="v3-calm-motion"
          onChange={(calmMotion) => updateSettings((now) => ({ ...now, calmMotion }))} />
        <Switch label={T.calmReadouts} hint={T.calmReadoutsHint} checked={settings.calmReadouts}
          onChange={(calmReadouts) => updateSettings((now) => ({ ...now, calmReadouts }))} />
        <Switch label={T.leftHanded} hint={T.leftHandedHint} checked={settings.leftHanded} testId="v3-left-handed"
          onChange={(leftHanded) => updateSettings((now) => ({ ...now, leftHanded }))} />
      </section>

      <section className="v3-settings-section" aria-labelledby="v3-set-overlay">
        <h3 id="v3-set-overlay">{T.overlayHeading}</h3>
        <Choice<OverlayColour> legend={T.overlayColour} name="v3-overlay-colour" value={settings.overlay.colour}
          options={OVERLAY_COLOURS.map((colour) => ({ value: colour, label: T[COLOUR_WORDS[colour]], swatch: OVERLAY_HEX[colour] }))}
          onChange={(colour) => updateSettings((now) => ({ ...now, overlay: { ...now.overlay, colour } }))} />
        <Choice<OverlayStyle> legend={T.overlayStyle} name="v3-overlay-style" value={settings.overlay.style}
          options={OVERLAY_STYLES.map((style) => ({ value: style, label: T[STYLE_WORDS[style]] }))}
          onChange={(style) => updateSettings((now) => ({ ...now, overlay: { ...now.overlay, style } }))} />
      </section>

      <AutoCorrectSection />

      <section className="v3-settings-section" aria-labelledby="v3-set-gestures">
        <h3 id="v3-set-gestures">{T.gesturesHeading}</h3>
        {(Object.keys(GESTURE_WORDS) as (keyof GestureSwitches)[]).map((gesture) => (
          <Switch key={gesture} label={T[GESTURE_WORDS[gesture]]} checked={settings.gestures[gesture]}
            onChange={(on) => updateSettings((now) => ({ ...now, gestures: { ...now.gestures, [gesture]: on } }))} />
        ))}
      </section>

      <section className="v3-settings-section" aria-labelledby="v3-set-prewarm">
        <h3 id="v3-set-prewarm">{T.prewarmHeading}</h3>
        <Switch label={T.prewarmSwitch} hint={T.prewarmNote} checked={prewarm} testId="v3-prewarm-switch"
          onChange={(on) => setPrewarm(savePrewarmEnabled(on))} />
      </section>

      <section className="v3-settings-section" aria-labelledby="v3-set-place-names">
        <h3 id="v3-set-place-names">{T.placeNamesHeading}</h3>
        <p className="v3-muted">{T.placeNamesNote}</p>
        <Switch label={T.placeInFilesSwitch} hint={T.placeInFilesNote} checked={placeInFiles} testId="v3-place-in-files"
          onChange={(on) => setPlaceInFiles(savePlaceInFiles(on))} />
      </section>

      {/* Only behind the 'gpu-finish' flag (off by default): until the engine wiring lands, the choice reaches nothing
          the edit picture uses, so showing it to everyone would promise behaviour that does not exist yet. */}
      {gpuFinishFlagOn() && (
        <section className="v3-settings-section" aria-labelledby="v3-set-graphics" data-testid="v3-graphics">
          <h3 id="v3-set-graphics">{T.graphicsHeading}</h3>
          <Choice<GraphicsChoice> legend={T.graphicsWhen} name="v3-graphics" value={settings.graphics}
            options={[{ value: 'auto', label: T.graphicsAuto }, { value: 'off', label: T.graphicsOff }]}
            onChange={(graphics) => updateSettings((now) => ({ ...now, graphics }))} />
          <p className="v3-muted">{T.graphicsNote}</p>
        </section>
      )}

      <PacksSection open={open} />

      {learningSection}

      <CloudSection />

      <AiSection />

      <StyleLearnSection engine={engine} />

      <section className="v3-settings-section" aria-labelledby="v3-set-language">
        <h3 id="v3-set-language">{T.languageHeading}</h3>
        <label className="v3-field">
          <span className="v3-sr-only">{T.languageHeading}</span>
          <select value={language} onChange={(event) => chooseLanguage(event.currentTarget.value as LanguageCode)}>
            {LANGUAGES.map((option) => <option key={option.code} value={option.code} lang={option.code}>{option.nativeName}</option>)}
          </select>
        </label>
        <p className="v3-muted">{T.languageRestart}</p>
      </section>

      <section className="v3-settings-section" aria-labelledby="v3-set-controls" data-testid="v3-controls">
        <h3 id="v3-set-controls">{T.controlsHeading}</h3>
        <p className="v3-muted">{T.controlsIntro}</p>
        <Choice<DialMode> legend={T.dialDoes} name="v3-dial" value={controls.dial}
          options={DIAL_MODES.map((mode) => ({ value: mode, label: T[DIAL_WORDS[mode]] }))}
          onChange={(dial) => updateSettings((now) => ({ ...now, controls: { ...now.controls, dial } }))} />
        <div className="v3-table-wrap">
          <table className="v3-controls-table">
            <caption className="v3-sr-only">{T.controlsHeading}</caption>
            <thead><tr><th scope="col"><span className="v3-sr-only">{T.buttonsHeading}</span></th><th scope="col">{T.sendsKey}</th><th scope="col"><span className="v3-sr-only">{T.learn}</span></th><th scope="col">{T.doesCommand}</th></tr></thead>
            <tbody>
              {DIAL_SLOTS.map(slotRow)}
              {BUTTON_SLOTS.map(slotRow)}
            </tbody>
          </table>
        </div>
        <button type="button" className="v3-shell-button" onClick={() => updateSettings((now) => ({ ...now, controls: withFunctionKeys(now.controls) }))}>
          {T.useFunctionKeys}
        </button>
        <Switch label={T.gamepadSwitch} hint={controls.gamepad ? (gamepadName ? say('gamepadConnected', { name: gamepadName }) : T.gamepadNone) : undefined}
          checked={controls.gamepad} onChange={(gamepad) => updateSettings((now) => ({ ...now, controls: { ...now.controls, gamepad } }))} />
        <h4 className="v3-small-heading">{T.penHeading}</h4>
        <p className="v3-muted">{T.penHint}</p>
        {pointer && <p className="v3-muted">{say('penSeen', { kind: pointer === 'pen' ? T.inputPen : pointer === 'touch' ? T.inputTouch : T.inputMouse })}</p>}
      </section>

      <AboutSection open={about} />

      <BuildInfoSection />
    </Sheet>
  );
}
