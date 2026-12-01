/**
 * Settings › Build information in V3, as in V2 (src/v2/ui/dialogs/SettingsDialog.tsx): the commit, when it was built and
 * what kind of build it is, so Windows and Mac installations can be compared. Values are stamped at build time
 * (scripts/build-provenance.mjs); anything unknown says so.
 */
import { buildKindLabel, thisBuild } from '../../core/buildInfo';
import { projectsText } from '../../i18n/areas/projects';

const BUILD = thisBuild();

export function BuildInfoSection() {
  const words = projectsText.licence;
  return (
    <section className="v3-settings-section" aria-labelledby="v3-set-build" data-testid="v3-build-information">
      <h3 id="v3-set-build">{words.buildTitle}</h3>
      <p className="v3-muted">{words.buildHint}</p>
      <dl className="v3-build-info">
        <dt>{words.sourceRevision}</dt>
        <dd data-testid="v3-build-revision" title={BUILD.fullRevision ?? undefined}>{BUILD.revision ?? words.unavailable}</dd>
        <dt>{words.builtAt}</dt>
        <dd data-testid="v3-build-time">{BUILD.builtAt ?? words.unavailable}</dd>
        <dt>{words.buildKind}</dt>
        <dd data-testid="v3-build-kind">{buildKindLabel(BUILD.kind, words)}</dd>
      </dl>
    </section>
  );
}
