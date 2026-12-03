/** Counts original photos in the current project from results already in its snapshot. No inference or persistence. */
import type { V3Photo } from '../contract';
import { isSubjectKind, type SubjectKind } from '../../core/subjectKinds';
import { subjectNameOf } from './subjectNames';

type Photo = Pick<V3Photo, 'stage' | 'found' | 'subjectName' | 'ready' | 'copyOf' | 'made'>;
type Bucket =
  | { type: 'person' | 'suggested'; name: string; scientific?: string }
  | { type: 'kind'; kind: SubjectKind }
  | { type: 'tentative' | 'unknown' | 'pending' | 'unreadable' };
export type PhotographedRow = Bucket & { key: string; count: number };

function bucket(photo: Photo): Bucket {
  if (photo.stage === 'unreadable') return { type: 'unreadable' };
  if (photo.stage !== 'measured') return { type: 'pending' };
  const name = subjectNameOf(photo);
  if (name?.source === 'person') return { type: 'person', name: name.name };
  if (name?.sure) return { type: 'suggested', name: name.name, scientific: name.scientific };
  if (name) return { type: 'tentative' };
  const kind = photo.found?.kind;
  if (isSubjectKind(kind)) return { type: 'kind', kind };
  if (photo.ready && [photo.ready.labels, photo.ready.species].some((stage) => stage === 'waiting' || stage === 'running')) {
    return { type: 'pending' };
  }
  return { type: 'unknown' };
}

export function photographedRows(photos: readonly Photo[]): PhotographedRow[] {
  const counts = new Map<string, PhotographedRow>();
  for (const photo of photos) {
    if (photo.copyOf || photo.made) continue;
    const row = bucket(photo);
    const key = 'name' in row ? `${row.type}:${(row.scientific ?? row.name).toLowerCase()}`
      : row.type === 'kind' ? `kind:${row.kind}` : row.type;
    const count = counts.get(key);
    if (count) count.count += 1;
    else counts.set(key, { ...row, key, count: 1 });
  }
  const rank = { person: 0, suggested: 0, kind: 0, tentative: 1, unknown: 2, pending: 3, unreadable: 4 };
  return [...counts.values()].sort((a, b) => rank[a.type] - rank[b.type] || b.count - a.count || a.key.localeCompare(b.key));
}
