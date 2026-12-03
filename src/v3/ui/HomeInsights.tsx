/**
 * "Your subjects" and "Places" under the Add card on the home screen (owner-approved board "Add (home)", 1 Dec 2026):
 * short lists from the open shoot, most photos first, each with a small photo and its count. "See all" opens Choose
 * grouped that way. Only names a person typed or confirmed are listed, and places come from the files' own GPS, worked
 * out on this device (homeRows.ts). Nothing shows when there is nothing to list: no empty headings.
 */
import { useMemo, useState } from 'react';
import type { V3Photo } from '../contract';
import { homePlaces, homeSubjects, type HomeRow } from './homeRows';
import { T, photoCount } from './text';
import { photographedRows } from './photographedRows';
import { kindWord, speciesWord, useSpeciesNames } from './subjectWords';
import './homePhotographed.css';

function List({ id, title, note, seeAll, seeAllLabel, rows, onSeeAll }: {
  id: string; title: string; note: string; seeAll: string; seeAllLabel: string; rows: readonly HomeRow[]; onSeeAll: () => void;
}) {
  return (
    <section className="v3-home-list" aria-labelledby={id} data-testid={id}>
      <div className="v3-home-list-head">
        <h3 id={id} className="v3-small-heading">{title}</h3>
        <button type="button" className="v3-link-button" onClick={onSeeAll} aria-label={seeAllLabel} title={seeAllLabel}>{seeAll}</button>
      </div>
      <ul className="v3-home-rows">
        {rows.map((row) => (
          <li key={row.name} className="v3-home-row">
            <span className="v3-home-row-thumb" aria-hidden="true">{row.thumbUrl && <img src={row.thumbUrl} alt="" />}</span>
            <span className="v3-home-row-name">{row.name}</span>
            <span className="v3-muted v3-home-row-count">{photoCount(row.count)}</span>
          </li>
        ))}
      </ul>
      <p className="v3-muted v3-home-list-note">{note}</p>
    </section>
  );
}

function Photographed({ photos }: { photos: readonly V3Photo[] }) {
  const [open, setOpen] = useState(false);
  const rows = useMemo(() => open ? photographedRows(photos) : [], [open, photos]);
  const names = useSpeciesNames(rows.some((row) => row.type === 'suggested'));
  return (
    <details className="v3-home-photographed" data-testid="v3-home-photographed" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="v3-small-heading">{T.homePhotographed}</summary>
      {open && <>
        <p className="v3-muted v3-home-list-note">{T.homePhotographedNote}</p>
        <ul className="v3-plain-list">
          {rows.map((row) => {
            const word = row.type === 'person' ? row.name
              : row.type === 'suggested' ? `${speciesWord(row.name, names, row.scientific)} (${T.foundSuggested})`
                : row.type === 'kind' ? kindWord(row.kind)
                  : row.type === 'tentative' ? T.foundNotSure
                    : row.type === 'unknown' ? T.homePhotographedUnknown
                      : row.type === 'pending' ? T.homePhotographedPending : T.unreadable;
            return <li key={row.key}>{word} · {photoCount(row.count)}</li>;
          })}
        </ul>
      </>}
    </details>
  );
}

export function HomeInsights({ photos, activeProjectId, onSeeSubjects, onSeePlaces }: {
  photos: readonly V3Photo[];
  activeProjectId?: string;
  onSeeSubjects: () => void;
  onSeePlaces: () => void;
}) {
  const subjects = useMemo(() => homeSubjects(photos), [photos]);
  const places = useMemo(() => homePlaces(photos), [photos]);
  const showPhotographed = Boolean(activeProjectId && photos.some((photo) => !photo.copyOf && !photo.made));
  if (!subjects.length && !places.length && !showPhotographed) return null;
  return (
    <div className="v3-home-insights">
      {showPhotographed && <Photographed key={activeProjectId} photos={photos} />}
      {subjects.length > 0 && (
        <List id="v3-home-subjects" title={T.homeSubjects} note={T.homeSubjectsNote} seeAll={T.homeSeeAll} seeAllLabel={T.homeSeeAllSubjects}
          rows={subjects} onSeeAll={onSeeSubjects} />
      )}
      {places.length > 0 && (
        <List id="v3-home-places" title={T.homePlaces} note={T.homePlacesNote} seeAll={T.homeSeeAll} seeAllLabel={T.homeSeeAllPlaces}
          rows={places} onSeeAll={onSeePlaces} />
      )}
    </div>
  );
}
