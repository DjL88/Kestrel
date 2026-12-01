/**
 * "Your subjects" and "Places" under the Add card on the home screen (owner-approved board "Add (home)", 1 Dec 2026):
 * short lists from the open shoot, most photos first, each with a small photo and its count. "See all" opens Choose
 * grouped that way. Only names a person typed or confirmed are listed, and places come from the files' own GPS, worked
 * out on this device (homeInsights.ts). Nothing shows when there is nothing to list: no empty headings.
 */
import { useMemo } from 'react';
import type { V3Photo } from '../contract';
import { homePlaces, homeSubjects, type HomeRow } from './homeInsights';
import { T, photoCount } from './text';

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

export function HomeInsights({ photos, onSeeSubjects, onSeePlaces }: {
  photos: readonly V3Photo[];
  onSeeSubjects: () => void;
  onSeePlaces: () => void;
}) {
  const subjects = useMemo(() => homeSubjects(photos), [photos]);
  const places = useMemo(() => homePlaces(photos), [photos]);
  if (!subjects.length && !places.length) return null;
  return (
    <div className="v3-home-insights">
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
