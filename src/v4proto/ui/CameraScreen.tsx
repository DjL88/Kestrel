/**
 * Camera: shoot straight into the shoot. Every lens the device offers (ultra wide, main, tele, front), zoom and
 * exposure where the browser allows, a thirds grid, and a live check for lost brights and darks before you press.
 * Full camera resolution where the browser can take a still (ImageCapture); otherwise it says it is using
 * video-size frames. Each shot is added at once and is an original like any other: never changed afterwards.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { captureName, frameClipping, lensList, type Lens } from '../capture/lenses';
import { Icon } from './Icon';

interface Caps { zoom?: { min: number; max: number; step: number }; exposureCompensation?: { min: number; max: number; step: number }; torch?: boolean }
type StillCapture = { takePhoto(settings?: object): Promise<Blob>; getPhotoCapabilities?(): Promise<{ imageWidth?: { max: number }; imageHeight?: { max: number } }> };
declare const ImageCapture: { new (track: MediaStreamTrack): StillCapture } | undefined;

export function CameraScreen({ onShot, onClose }: { onShot: (file: File) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const probe = useRef<HTMLCanvasElement | null>(null);
  const [lenses, setLenses] = useState<Lens[]>([]);
  const [lens, setLens] = useState<string | null>(null);
  const [track, setTrack] = useState<MediaStreamTrack | null>(null);
  const [caps, setCaps] = useState<Caps>({});
  const [zoom, setZoom] = useState(1);
  const [ev, setEv] = useState(0);
  const [grid, setGrid] = useState(true);
  const [still, setStill] = useState<{ width: number; height: number } | null>(null);
  const [clip, setClip] = useState<{ bright: number; dark: number }>({ bright: 0, dark: 0 });
  const [shots, setShots] = useState<{ url: string; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);

  // Open a camera: the chosen lens, else the back camera; ask for its largest size.
  useEffect(() => {
    let stream: MediaStream | null = null, live = true;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: lens ? { deviceId: { exact: lens }, width: { ideal: 4096 }, height: { ideal: 3072 } } : { facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 3072 } } });
        if (!live) { stream.getTracks().forEach((t) => t.stop()); return; }
        const t = stream.getVideoTracks()[0];
        if (video.current) { video.current.srcObject = stream; await video.current.play().catch(() => undefined); }
        setTrack(t); setError(null);
        const c = (t.getCapabilities?.() ?? {}) as Caps;
        setCaps(c); setZoom(1); setEv(0);
        const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
        setLenses(lensList(devices));
        if (!lens) setLens(t.getSettings().deviceId ?? null);
        if (typeof ImageCapture !== 'undefined') {
          const capture = new ImageCapture(t);
          const pc = await capture.getPhotoCapabilities?.().catch(() => undefined);
          setStill(pc?.imageWidth?.max && pc.imageHeight?.max ? { width: pc.imageWidth.max, height: pc.imageHeight.max } : null);
        } else setStill(null);
      } catch (e) {
        setError(e instanceof DOMException && e.name === 'NotAllowedError' ? 'Camera access was not allowed. You can allow it in the browser settings.' : 'No camera could be opened here.');
      }
    })();
    return () => { live = false; stream?.getTracks().forEach((t) => t.stop()); };
  }, [lens]);

  // Live check, twice a second, on a tiny copy of the viewfinder.
  useEffect(() => {
    const timer = setInterval(() => {
      const v = video.current; if (!v || !v.videoWidth) return;
      probe.current ??= document.createElement('canvas');
      const c = probe.current; c.width = 64; c.height = Math.max(1, Math.round((64 * v.videoHeight) / v.videoWidth));
      const g = c.getContext('2d', { willReadFrequently: true }); if (!g) return;
      g.drawImage(v, 0, 0, c.width, c.height);
      setClip(frameClipping(g.getImageData(0, 0, c.width, c.height).data));
    }, 500);
    return () => clearInterval(timer);
  }, []);

  const apply = (constraint: object) => { void track?.applyConstraints({ advanced: [constraint] } as MediaTrackConstraints).catch(() => undefined); };

  const shoot = useCallback(async () => {
    if (!track || !video.current) return;
    setFlash(true); setTimeout(() => setFlash(false), 120);
    let blob: Blob | null = null;
    try { if (typeof ImageCapture !== 'undefined') blob = await new ImageCapture(track).takePhoto(); } catch { blob = null; }
    if (!blob) {
      const v = video.current, c = document.createElement('canvas');
      c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext('2d')!.drawImage(v, 0, 0);
      blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.95));
    }
    if (!blob) return;
    const name = captureName(new Date(), shots.length ? shots.length : 0);
    const file = new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() });
    onShot(file);
    setShots((s) => [{ url: URL.createObjectURL(blob!), name }, ...s].slice(0, 30));
  }, [track, onShot, shots.length]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); void shoot(); } else if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [shoot, onClose]);
  useEffect(() => () => shots.forEach((s) => URL.revokeObjectURL(s.url)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const size = video.current?.videoWidth ? `${video.current.videoWidth} × ${video.current.videoHeight}` : '';
  const warn = clip.bright > 0.02 ? `Bright areas lost (${Math.round(clip.bright * 100)}%)` : clip.dark > 0.08 ? `Dark areas lost (${Math.round(clip.dark * 100)}%)` : null;

  return (
    <div className="if-camera" role="dialog" aria-label="Camera" data-testid="v4-camera">
      <div className="if-finder">
        <video ref={video} playsInline muted aria-label="Viewfinder" />
        {grid && <div className="if-thirds" aria-hidden="true" />}
        {flash && <div className="if-flash" aria-hidden="true" />}
        <div className="if-cam-top">
          <button type="button" className="if-round" onClick={onClose} aria-label="Close camera"><span aria-hidden="true">✕</span></button>
          <span className={`if-cam-check${warn ? ' warn' : ''}`} data-testid="v4-cam-check"><Icon name={warn ? 'alert' : 'check'} size={16} />{warn ?? 'Light looks fine'}</span>
          <button type="button" className="if-round" aria-pressed={grid} onClick={() => setGrid(!grid)} aria-label="Grid">#</button>
        </div>
        {error && <p className="if-cam-error">{error}</p>}
      </div>
      <div className="if-cam-controls">
        {caps.zoom && caps.zoom.max > caps.zoom.min && (
          <label className="if-cam-slider">Zoom {zoom.toFixed(1)}×
            <input type="range" min={caps.zoom.min} max={caps.zoom.max} step={caps.zoom.step || 0.1} value={zoom} onChange={(e) => { const z = Number(e.currentTarget.value); setZoom(z); apply({ zoom: z }); }} />
          </label>
        )}
        {caps.exposureCompensation && (
          <label className="if-cam-slider">Brightness {ev > 0 ? '+' : ''}{ev.toFixed(1)}
            <input type="range" min={caps.exposureCompensation.min} max={caps.exposureCompensation.max} step={caps.exposureCompensation.step || 0.1} value={ev} onChange={(e) => { const v = Number(e.currentTarget.value); setEv(v); apply({ exposureCompensation: v }); }} />
          </label>
        )}
        {lenses.length > 1 && (
          <div className="if-chips if-lenses" role="group" aria-label="Lens">
            {lenses.map((l) => <button key={l.id} type="button" className="chip" aria-pressed={l.id === lens} onClick={() => setLens(l.id)}>{l.name}</button>)}
          </div>
        )}
        <div className="if-cam-row">
          <span className="if-cam-last">{shots[0] && <img src={shots[0].url} alt={`Last shot, ${shots[0].name}`} />}{shots.length > 0 && <b>{shots.length}</b>}</span>
          <button type="button" className="if-shutter" onClick={() => void shoot()} disabled={!track} aria-label="Take photo" data-testid="v4-shutter" />
          <span className="if-cam-res small">{still ? `${still.width} × ${still.height}` : size}<br /><span className="muted">{still ? 'full camera' : 'video frame'}</span></span>
        </div>
      </div>
    </div>
  );
}
