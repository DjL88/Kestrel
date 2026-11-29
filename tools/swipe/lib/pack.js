// Browser only: a "pack" is a cards.json plus the images (and mask PNGs) it names, all picked together with the file picker,
// or one manifest that carries its pictures inside (`files`).
// File names are used only to match a card to its picture. They are never saved.
import { parseCards, dataUrlBytes } from './cards.js';

export async function loadPack(files) {
  const manifestFile = files.find((f) => /\.json$/i.test(f.name) || f.type === 'application/json');
  if (!manifestFile) return { ok: false, message: 'Pick the cards.json file together with its pictures.' };
  const parsed = parseCards(await manifestFile.text());
  if (!parsed.ok) return { ok: false, message: parsed.problems[0] };
  const byName = new Map(files.filter((f) => f !== manifestFile).map((f) => [f.name, f]));
  // Pictures inside the manifest (a one-file pack); a picked file of the same name wins.
  for (const [name, url] of Object.entries(parsed.files || {})) {
    if (byName.has(name)) continue;
    const got = dataUrlBytes(url);
    if (got) byName.set(name, new File([got.bytes], name, { type: got.type }));
  }
  const items = []; let missing = 0;
  for (const it of parsed.items) {
    const image = byName.get(it.image);
    const maskFile = it.candidate.kind === 'alpha' ? byName.get(it.candidate.file) : null;
    const beforeFile = it.candidate.kind === 'before_after' ? byName.get(it.candidate.before) : null;
    if (!image || (it.candidate.kind === 'alpha' && !maskFile) || (it.candidate.kind === 'before_after' && !beforeFile)) { missing++; continue; }
    items.push({ ...it, imageFile: image, maskFile, beforeFile });
  }
  return { ok: true, items, round: parsed.round, problems: parsed.problems, missing };
}

export async function decodeMask(file) {
  const blob = new Blob([await file.arrayBuffer()], { type: 'image/png' });
  return createImageBitmap(blob);
}
