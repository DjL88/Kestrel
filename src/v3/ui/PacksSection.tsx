/**
 * Settings › Models (owner decisions of 30 Nov 2026). One row per V3 pack (src/core/v3ModelPacks.ts): a "Use" switch
 * (off: the built-in method does that job), then built into this copy (the desktop installer carries every licence-cleared
 * pack it could fetch, owner 1 Dec 2026: no download, nothing to remove), downloaded and running, the one-line consent
 * (said plainly to be a separate download because this copy does not carry the pack) with its size and
 * Download / Not now, or "using the built-in method" (switched off, refused by its licence, not offered on this device or
 * in this build). Also `PackConsentLine`, the same one-line consent shown where a pack is first useful (Choose's
 * subject groups). Everything goes through the licence-gated door (src/providers/v3Models/gate.ts), loaded only when
 * needed; nothing downloads without a press.
 */
import { useCallback, useEffect, useState } from 'react';
import { v3Pack, V3_MODEL_PACKS, type V3ModelPack, type V3ModelRole } from '../../core/v3ModelPacks';
import { num, say, T } from './text';
import { useOnline } from './useAccount';

type Gate = typeof import('../../providers/v3Models/gate');
type Row = { state: Awaited<ReturnType<Gate['v3PackState']>> | null; progress: number | null; failed: boolean; notNow: boolean; on: boolean; missingExtras: number };

const loadGate = (): Promise<Gate> => import('../../providers/v3Models/gate');
const empty = (): Row => ({ state: null, progress: null, failed: false, notNow: false, on: true, missingExtras: 0 });
const sizeText = (bytes: number) => `${num(Math.max(1, Math.round(bytes / 1_000_000)))} MB`;
const asks = (row: Row) => {
  const decision = row.state?.decision ?? null;
  return decision?.use === 'fallback' && (decision.why === 'needs-consent' || decision.why === 'not-downloaded') && !row.notNow;
};

/** One pack's row state, kept current with the door; with download and remove. */
function usePack(role: V3ModelRole) {
  const pack = v3Pack(role);
  const [row, setRow] = useState<Row>(empty);
  const patch = (change: Partial<Row>) => setRow((now) => ({ ...now, ...change }));
  const refresh = useCallback(async () => {
    try {
      const gate = await loadGate();
      const state = await gate.v3PackState(role, { bestOrPick: true }).catch(() => null);
      // Extras the pack works without but did not have when installed (a name list not published yet): said plainly.
      const missingExtras = state?.decision.use === 'model' ? (await gate.v3PackMissingExtras(pack.packId)).length : 0;
      setRow((now) => ({ ...now, state, on: gate.v3PackChoices()[role] ?? pack.defaultOn, missingExtras }));
    } catch { /* the door could not load (an old browser): the built-in method stays */ }
  }, [role, pack.defaultOn]);
  const download = async () => {
    patch({ progress: 0, failed: false });
    try {
      await (await loadGate()).downloadV3Pack(pack.packId, (fraction) => patch({ progress: fraction }));
      patch({ progress: null });
    } catch {
      patch({ progress: null, failed: true });
    }
    void refresh();
  };
  const remove = async () => {
    try { await (await loadGate()).removeV3Pack(pack.packId); } catch { /* nothing removed: the row says what is there */ }
    void refresh();
  };
  const setOn = async (on: boolean) => {
    patch({ on });
    try { (await loadGate()).setV3PackChoice(role, on); } catch { /* kept for this window only */ }
    void refresh();
  };
  return { pack, row, refresh, download, remove, setOn, notNow: () => patch({ notNow: true }) };
}

function PackRow({ role, open, online }: { role: V3ModelRole; open: boolean; online: boolean }) {
  const { pack, row, refresh, download, remove, setOn, notNow } = usePack(role);
  useEffect(() => { if (open) void refresh(); }, [open, refresh]);
  const decision = row.state?.decision ?? null;
  let body;
  if (row.progress !== null) body = <span role="status">{say('packDownloading', { value: Math.round(row.progress * 100) })}</span>;
  else if (!decision) body = null;
  else if (decision.use === 'model' && row.state?.bundled) {
    // Carried by this installer (owner 1 Dec 2026): nothing was downloaded and there is no separate copy to remove.
    body = <span data-testid={`v3-pack-builtin-${pack.role}`}>{T.packBuiltIn}</span>;
  } else if (decision.use === 'model') {
    body = (
      <>
        <span>{T.packReady}</span>
        <button type="button" className="v3-shell-button" onClick={() => void remove()} aria-label={`${T.packRemove}: ${T[pack.nameKey]}`}>{T.packRemove}</button>
        {row.missingExtras > 0 && (
          <span className="v3-muted" data-testid={`v3-pack-extras-${pack.role}`}>
            {' '}{T.packExtrasLater}{' '}
            <button type="button" className="v3-shell-button" disabled={!online} onClick={() => void download()}>{T.packCheckAgain}</button>
          </span>
        )}
      </>
    );
  } else if (asks(row)) {
    body = (
      <>
        <span className="v3-muted">{T.packNotBuiltIn}</span>{' '}
        <span>{say(pack.consentKey, { size: sizeText(row.state?.bytes ?? 0) })}</span>
        <button type="button" className="v3-shell-button" disabled={!online} onClick={() => void download()} data-testid={`v3-pack-download-${pack.role}`}>{T.packConsentYes}</button>
        <button type="button" className="v3-shell-button" onClick={notNow}>{T.packConsentNo}</button>
      </>
    );
  } else body = <span className="v3-muted">{T.packOff}</span>;
  return (
    <li className="v3-pack-row" data-testid={`v3-pack-${pack.role}`}>
      <label className="v3-switch-row" title={T.tipPackUse}>
        <input type="checkbox" checked={row.on} onChange={(event) => void setOn(event.currentTarget.checked)} data-testid={`v3-pack-use-${pack.role}`} />
        <strong>{T[pack.nameKey]}</strong>
      </label>{' '}
      {body}
      {row.failed && <p className="v3-muted" role="alert">{T.packFailed}</p>}
    </li>
  );
}

export function PacksSection({ open }: { open: boolean }) {
  // Offline, downloads wait (said once for the section, each Download button off); the built-in methods work meanwhile.
  const online = useOnline();
  return (
    <section className="v3-settings-section" aria-labelledby="v3-set-packs" data-testid="v3-packs">
      <h3 id="v3-set-packs">{T.packsHeading}</h3>
      <p className="v3-muted">{T.packsIntro}</p>
      {!online && <p className="v3-muted" role="status" data-testid="v3-packs-offline">{T.offlinePacks}</p>}
      <ul className="v3-pack-list">
        {V3_MODEL_PACKS.map((pack: V3ModelPack) => <PackRow key={pack.role} role={pack.role} open={open} online={online} />)}
      </ul>
    </section>
  );
}

/**
 * The one-line consent where a pack is first useful (shown once per device until answered): "Download subject labels
 * (95 MB) …? Download / Not now". Nothing at all when the pack is ready, switched off, refused or not offered here.
 */
export function PackConsentLine({ role }: { role: V3ModelRole }) {
  const { pack, row, refresh, download, notNow } = usePack(role);
  const [dismissed, setDismissed] = useState(() => readDismissed().includes(role));
  // Offline the offer waits (a Download that cannot start is not offered); it comes back when the connection does.
  const online = useOnline();
  useEffect(() => { void refresh(); }, [refresh]);
  if (dismissed) return null;
  if (row.progress !== null) return <p className="v3-hint v3-pack-consent" role="status" data-testid="v3-pack-consent">{say('packDownloading', { value: Math.round(row.progress * 100) })}</p>;
  if (!asks(row) || !online) return null;
  const later = () => { notNow(); setDismissed(true); writeDismissed(role); };
  return (
    <p className="v3-hint v3-pack-consent" data-testid="v3-pack-consent">
      <span>{say(pack.consentKey, { size: sizeText(row.state?.bytes ?? 0) })}</span>{' '}
      <button type="button" className="v3-button v3-small" onClick={() => void download()}>{T.packConsentYes}</button>{' '}
      <button type="button" className="v3-button v3-small v3-quiet" onClick={later}>{T.packConsentNo}</button>
    </p>
  );
}

const DISMISSED_KEY = 'inflight.v3.packConsentLater.v1';
function readDismissed(): string[] {
  try { const v = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
}
function writeDismissed(role: string): void {
  try { localStorage.setItem(DISMISSED_KEY, JSON.stringify([...new Set([...readDismissed(), role])])); } catch { /* asked again next visit */ }
}
