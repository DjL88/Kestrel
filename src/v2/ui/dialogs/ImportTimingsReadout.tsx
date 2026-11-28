import { useState, useSyncExternalStore } from 'react';
import { previewOn, previewsVersion, subscribePreviews } from '../../../core/previewFeatures';
import { formatImportTimings, platformName } from '../../../core/importTimings';
import { importTimingsVersion, lastImportTimings, subscribeImportTimings } from '../../../providers/importTimingRecorder';
import { importTimingsText as t } from '../../../i18n/areas/importTimings';
import { language } from '../../../i18n/messages';

function seconds(value: number): string {
  try {
    return new Intl.NumberFormat(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
  } catch {
    return value.toFixed(1);
  }
}

/**
 * Settings → Build information → Import timings (a preview, off by default). Release builds have no developer tools,
 * so this is how the owner reads the last import's step timings on Windows or Mac: one button copies a plain table,
 * held in memory for this session only. It never changes an import and includes no photos, file names or paths.
 */
export default function ImportTimingsReadout({ revision, builtAt }: { revision: string | null; builtAt: string | null }) {
  useSyncExternalStore(subscribePreviews, previewsVersion, previewsVersion);
  useSyncExternalStore(subscribeImportTimings, importTimingsVersion, importTimingsVersion);
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [report, setReport] = useState<string | null>(null);
  if (!previewOn('importTimings')) return null;

  const summary = lastImportTimings();
  const line = !summary ? t.none
    : summary.running ? t.running(summary.picked)
    : t.finished(summary.added ?? 0, seconds(summary.elapsedS));

  const copy = async () => {
    const latest = lastImportTimings();
    if (!latest) return;
    const text = formatImportTimings(latest, { revision, builtAt, platform: platformName(typeof navigator === 'undefined' ? '' : navigator.userAgent) });
    setReport(text);
    try {
      if (!navigator.clipboard?.writeText) throw new Error('No clipboard');
      await navigator.clipboard.writeText(text);
      setStatus('copied');
    } catch {
      // Shown in full instead, to select and copy by hand.
      setStatus('failed');
    }
  };

  return (
    <div data-testid="v2-import-timings" className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
      <h4 id="import-timings-title" className="text-xs font-semibold text-[var(--text-primary)]">{t.heading}</h4>
      <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{t.hint}</p>
      <p data-testid="v2-import-timings-summary" className="text-xs text-[var(--text-primary)]">{line}</p>
      <button type="button" onClick={() => { void copy(); }} disabled={!summary}
        className="min-h-11 rounded-[var(--radius-md)] border border-[var(--border-default)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:cursor-not-allowed disabled:opacity-40">
        {t.copy}
      </button>
      <p role="status" className="text-xs text-[var(--text-primary)]">
        {status === 'copied' ? t.copied : status === 'failed' ? t.copyFailed : ''}
      </p>
      {status === 'failed' && report && (
        <textarea readOnly aria-labelledby="import-timings-title" value={report} rows={14}
          onFocus={(event) => event.currentTarget.select()}
          className="w-full rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--bg-input)] p-2 font-mono text-[0.6875rem] text-[var(--text-primary)]" />
      )}
    </div>
  );
}
