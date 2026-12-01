#!/usr/bin/env node
/**
 * CC0 / public-domain photos for the V3 subject-model check (tests/v3-models-real.spec.ts, scripts/v3/measure-packs.mjs).
 * Downloaded at run time from Wikimedia Commons as 1920 px renditions, never committed (node_modules/.cache/kestrel-v3-subject-photos/,
 * is gitignored). Each entry records its Commons page and licence as Commons states it; `kind` is what the photo shows,
 * written by hand from the photo, so the measurements can say right or wrong.
 *
 *     node scripts/v3/subject-photos.mjs     # fetch any that are missing, print where they are
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const PHOTO_DIR = join(process.cwd(), 'node_modules', '.cache', 'kestrel-v3-subject-photos');

/** kind: the app's subject kind it should get; living: a species model may run; sub: aircraft type, for the sub-label check. */
export const SUBJECT_PHOTOS = [
  { file: 'robin.jpg', commons: 'Rotkehlchen (März 2025).jpg', licence: 'CC0', kind: 'bird', living: true },
  { file: 'heron.jpg', commons: 'Heron at Yoyogi Park.jpg', licence: 'CC0', kind: 'bird', living: true },
  { file: 'fox.jpg', commons: 'Red fox in yard, Charlton MA 2025-12-26.jpg', licence: 'CC0', kind: 'mammal', living: true },
  { file: 'airliner.jpg', commons: 'Saudia.jpg', licence: 'CC0', kind: 'aircraft', living: false, sub: 'airliner' },
  { file: 'cessna.jpg', commons: 'N66168 Cessna 172.jpg', licence: 'CC0', kind: 'aircraft', living: false, sub: 'light aircraft' },
  { file: 'f15j.jpg', commons: '20181208 Mitsubishi F-15J landing Naha Air Show 2018-67.jpg', licence: 'CC0', kind: 'aircraft', living: false, sub: 'jet' },
  { file: 'helicopter.jpg', commons: '2018, DHFS, Fairford, Juno HT1, RAF, ZM530 - 8000 (54063502118).jpg', licence: 'CC0', kind: 'aircraft', living: false, sub: 'helicopter' },
];

export const pageOf = (entry) => `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(entry.commons.replaceAll(' ', '_'))}`;
/** The 1920 px thumbnail on upload.wikimedia.org (Commons' own hashed path: md5 of the file name). */
const renditionOf = (entry) => {
  const name = entry.commons.replaceAll(' ', '_');
  const md5 = createHash('md5').update(name).digest('hex');
  return `https://upload.wikimedia.org/wikipedia/commons/thumb/${md5[0]}/${md5.slice(0, 2)}/${encodeURIComponent(name)}/1920px-${encodeURIComponent(name)}`;
};

export async function fetchSubjectPhotos() {
  mkdirSync(PHOTO_DIR, { recursive: true });
  const out = [];
  for (const entry of SUBJECT_PHOTOS) {
    const path = join(PHOTO_DIR, entry.file);
    if (!existsSync(path) || statSync(path).size === 0) {
      let response;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        response = await fetch(renditionOf(entry), { redirect: 'follow', headers: { 'User-Agent': 'KestrelFixtureFetch/1.0 (test fixtures)' } });
        if (response.status !== 429) break;
        await new Promise((resolve) => setTimeout(resolve, 10_000 * (attempt + 1))); // Commons asks clients to slow down
      }
      if (!response.ok) throw new Error(`${entry.commons}: HTTP ${response.status}`);
      writeFileSync(path, Buffer.from(await response.arrayBuffer()));
      await new Promise((resolve) => setTimeout(resolve, 1500)); // gentle with Commons
    }
    out.push({ ...entry, path, page: pageOf(entry) });
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const photo of await fetchSubjectPhotos()) console.log(`${photo.file}\t${photo.licence}\t${photo.page}`);
}
