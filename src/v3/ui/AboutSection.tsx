/**
 * Settings › About (owner, 1 Dec 2026: "Put the credits within 'about' and 'licences' within the settings or file/edit
 * on desktop"): Credits and Licences, each folded until opened. This is the ONE V3 place where a model's own name
 * appears (src/v3/plainWords.test.ts): everything here is read from the committed licence registry
 * (models/licences.json, the source of docs/notices/THIRD-PARTY-MODELS.md), the licence texts in docs/notices/ and the
 * open-source notices (NOTICE.md), so nothing is written twice and nothing is claimed that the registry does not say.
 * Licence texts load only when opened. On the desktop app, Help › Build information… opens this section too.
 */
import { useEffect, useState } from 'react';
import { LICENCE_REGISTRY } from '../../core/licenceRegistry';
import type { LicenceEntry } from '../../core/modelLicences';
import { T } from './text';

/** Models and data the app ships or offers (never a RED model, which must not ship, nor tooling that never runs here). */
export function aboutEntries(entries: readonly LicenceEntry[] = LICENCE_REGISTRY.models): { models: LicenceEntry[]; data: LicenceEntry[] } {
  const shown = entries.filter((entry) => entry.verdict !== 'red' && entry.where !== 'tooling');
  const byName = (a: LicenceEntry, b: LicenceEntry) => a.name.localeCompare(b.name);
  return { models: shown.filter((entry) => entry.where !== 'data').sort(byName), data: shown.filter((entry) => entry.where === 'data').sort(byName) };
}

/** The licence texts in docs/notices/, loaded only when one is opened. */
const NOTICE_FILES: Record<string, () => Promise<string>> = (() => {
  try {
    const files = import.meta.glob('../../../docs/notices/*.txt', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;
    return Object.fromEntries(Object.entries(files).map(([path, load]) => [path.replace(/^.*\/docs\//, 'docs/'), load]));
  } catch {
    return {};
  }
})();

function LicenceText({ load }: { load: (() => Promise<string>) | null }) {
  const [text, setText] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    if (!load) { setText(null); return undefined; }
    load().then((value) => { if (live) setText(value); }, () => { if (live) setText(null); });
    return () => { live = false; };
  }, [load]);
  if (text === undefined) return <p className="v3-muted">{T.licenceLoading}</p>;
  if (text === null) return <p className="v3-muted">{T.licenceMissing}</p>;
  return <pre className="v3-licence-text" tabIndex={0}>{text}</pre>;
}

/** One folded licence text, loaded when opened. */
function Folded({ summary, load, testId }: { summary: string; load: (() => Promise<string>) | null; testId?: string }) {
  const [opened, setOpened] = useState(false);
  return (
    <details className="v3-licence-fold" data-testid={testId} onToggle={(event) => { if (event.currentTarget.open) setOpened(true); }}>
      <summary>{summary}</summary>
      {opened && <LicenceText load={load} />}
    </details>
  );
}

const openSourceNotices = () => import('../../../NOTICE.md?raw').then((module) => module.default as string);

export type AboutPart = 'credits' | 'licences';

export function AboutSection({ open }: {
  /** Which part to show opened (the desktop menu's Help items); both folded otherwise. */
  open?: AboutPart | null;
}) {
  const { models, data } = aboutEntries();
  return (
    <section className="v3-settings-section" id="v3-set-about" aria-labelledby="v3-set-about-heading" data-testid="v3-about">
      <h3 id="v3-set-about-heading">{T.aboutHeading}</h3>
      <p className="v3-muted">{T.aboutIntro}</p>

      <details className="v3-about-part" open={open === 'credits' || undefined} data-testid="v3-credits">
        <summary><strong>{T.creditsHeading}</strong></summary>
        <p>{T.creditsIntro}</p>
        <h4 className="v3-small-heading">{T.creditsModels}</h4>
        <ul className="v3-about-list">{models.map((entry) => <li key={entry.id}>{entry.name}</li>)}</ul>
        {data.length > 0 && (
          <>
            <h4 className="v3-small-heading">{T.creditsData}</h4>
            <ul className="v3-about-list">{data.map((entry) => <li key={entry.id}>{entry.name}</li>)}</ul>
          </>
        )}
      </details>

      <details className="v3-about-part" open={open === 'licences' || undefined} data-testid="v3-licences">
        <summary><strong>{T.licencesHeading}</strong></summary>
        <p>{T.licencesIntro}</p>
        <ul className="v3-about-list v3-licence-list">
          {[...models, ...data].map((entry) => (
            <li key={entry.id} data-testid="v3-licence-entry">
              <strong>{entry.name}</strong>
              <dl className="v3-build-info">
                <dt>{T.licenceCode}</dt><dd>{entry.codeLicence}</dd>
                <dt>{T.licenceWeights}</dt><dd>{entry.weightsLicence}</dd>
                <dt>{T.licenceTraining}</dt><dd>{entry.trainingData}</dd>
                <dt>{T.licenceNotice}</dt><dd>{entry.notice}</dd>
              </dl>
              {entry.noticeFile && <Folded summary={T.licenceShowText} load={NOTICE_FILES[entry.noticeFile] ?? null} />}
            </li>
          ))}
        </ul>
        <Folded summary={T.licenceOpenSource} load={openSourceNotices} testId="v3-open-source-notices" />
      </details>
    </section>
  );
}
