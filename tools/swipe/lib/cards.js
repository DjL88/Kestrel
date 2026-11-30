// Card tasks, the card manifest, and the one record schema. Pure: no DOM, so it runs in node tests too.
//
// Manifest (`cards.json`, format `inflight-swipe-cards/1`), picked on the phone together with its images:
//   { "format": "inflight-swipe-cards/1", "round": 0, "items": [
//     { "item_id": "p1", "image": "p1.jpg", "task": "crop", "candidate_id": "c1",
//       "candidate": { "kind": "box", "box": [x, y, w, h] } },                         // 0..1 of the upright image, origin top left
//     { "item_id": "p1", "image": "p1.jpg", "task": "mask", "candidate_id": "m1",
//       "candidate": { "kind": "polygon", "polygons": [[[x, y], ...]] } },             // 0..1, even-odd, one or more rings
//     { "item_id": "p1", "image": "p1.jpg", "task": "mask", "candidate_id": "m2",
//       "candidate": { "kind": "alpha", "file": "p1.m2.png" } },                       // alpha (or grey) PNG, any size, stretched to the image
//     { "item_id": "p1", "image": "p1.after.jpg", "task": "edit", "candidate_id": "e1",
//       "candidate": { "kind": "before_after", "before": "p1.before.jpg", "steps": [{ "key": "didLift", "value": 0.4 }], "recipe": {} } } ],
//     "files": { "p1.after.jpg": "data:image/jpeg;base64,..." } }                       // optional: pictures inside the manifest, so a pack can be one file
// `candidate.source` is a free label for the producer. It is saved but never shown (blind judging).
export const CARDS_FORMAT = 'inflight-swipe-cards/1';
export const TASKS = ['cull', 'crop', 'mask', 'edit', 'colour'];
export const PACK_TASKS = ['cull', 'crop', 'mask', 'edit'];
// Reasons the person can tick on a cull card before choosing keep, reject or maybe.
export const CULL_REASONS = [['blurry', 'Blurry'], ['bad_exposure', 'Bad exposure'], ['subject_too_small', 'Subject too small'], ['eyes_closed', 'Eyes closed'], ['bad_composition', 'Bad composition'], ['duplicate', 'Duplicate'], ['other', 'Other']];

// verdict ids, labels and keys per pack task; swipes are the first four of each, in the order right, left, up, down
export const TASK_CONTROLS = {
  cull: [
    { id: 'keep', label: 'Keep', key: 'ArrowRight', shown: '→' }, { id: 'reject', label: 'Reject', key: 'ArrowLeft', shown: '←' },
    { id: 'maybe', label: 'Maybe', key: 'ArrowUp', shown: '↑' }, { id: 'skip', label: 'Unsure, skip', key: 'u', shown: 'U' },
  ],
  crop: [
    { id: 'good', label: 'Good', key: 'ArrowRight', shown: '→' }, { id: 'bad', label: 'Bad', key: 'ArrowLeft', shown: '←' },
    { id: 'too_tight', label: 'Too tight', key: 'ArrowUp', shown: '↑' }, { id: 'too_loose', label: 'Too loose', key: 'ArrowDown', shown: '↓' },
    { id: 'cuts_subject', label: 'Cuts the subject', key: 'x', shown: 'X' }, { id: 'skip', label: 'Unsure, skip', key: 'u', shown: 'U' },
  ],
  mask: [
    { id: 'good', label: 'Good', key: 'ArrowRight', shown: '→' }, { id: 'wrong_thing', label: 'Wrong thing', key: 'ArrowLeft', shown: '←' },
    { id: 'close', label: 'Close', key: 'ArrowUp', shown: '↑' }, { id: 'missed', label: 'Missed', key: 'ArrowDown', shown: '↓' },
    { id: 'skip', label: 'Unsure, skip', key: 'u', shown: 'U' },
  ],
  // An automatic edit, shown as the photo before and after it.
  edit: [
    { id: 'good', label: 'Good edit', key: 'ArrowRight', shown: '→' }, { id: 'bad', label: 'Bad edit', key: 'ArrowLeft', shown: '←' },
    { id: 'too_strong', label: 'Too strong', key: 'ArrowUp', shown: '↑' }, { id: 'too_weak', label: 'Too weak', key: 'ArrowDown', shown: '↓' },
    { id: 'skip', label: 'Unsure, skip', key: 'u', shown: 'U' },
  ],
};
export const SWIPE_DIRS = ['right', 'left', 'up', 'down'];
export const swipeVerdicts = (task) => Object.fromEntries(TASK_CONTROLS[task].slice(0, 4).map((c, i) => [SWIPE_DIRS[i], c]));

const num01 = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
const bareName = (f) => typeof f === 'string' && f !== '' && !f.includes('/') && !f.includes('\\') && f !== '.' && f !== '..';
const MAX_RECIPE_CHARS = 100000;
// Pictures carried inside a manifest: bare file name -> base64 data URL of a JPEG, PNG or WebP.
const DATA_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;

// Checks one candidate. Returns a cleaned copy, or null when it cannot be drawn.
export function cleanCandidate(task, c) {
  if (task === 'cull') c = c && typeof c === 'object' ? c : {};
  if (!c || typeof c !== 'object') return null;
  const source = typeof c.source === 'string' ? c.source : undefined;
  if (task === 'cull') return { kind: 'photo', ...(source ? { source } : {}) };
  if (task === 'crop') {
    if (c.kind !== 'box' || !Array.isArray(c.box) || c.box.length !== 4 || !c.box.every(num01)) return null;
    const [x, y, w, h] = c.box;
    if (w <= 0 || h <= 0 || x + w > 1.0000001 || y + h > 1.0000001) return null;
    return { kind: 'box', box: [x, y, w, h], ...(source ? { source } : {}) };
  }
  if (task === 'mask') {
    if (c.kind === 'polygon') {
      const rings = c.polygons;
      if (!Array.isArray(rings) || !rings.length) return null;
      for (const ring of rings) {
        if (!Array.isArray(ring) || ring.length < 3 || !ring.every((p) => Array.isArray(p) && p.length === 2 && num01(p[0]) && num01(p[1]))) return null;
      }
      return { kind: 'polygon', polygons: rings.map((r) => r.map((p) => [p[0], p[1]])), ...(source ? { source } : {}) };
    }
    if (c.kind === 'alpha' && typeof c.file === 'string' && c.file && !c.file.includes('/') && !c.file.includes('\\')) return { kind: 'alpha', file: c.file, ...(source ? { source } : {}) };
  }
  if (task === 'edit') {
    // The card's `image` is the edited picture; `before` is the same photo as it was. Steps and recipe are saved, never shown.
    if (c.kind !== 'before_after' || !bareName(c.before)) return null;
    const steps = Array.isArray(c.steps) ? c.steps : [];
    if (!steps.every((st) => st && typeof st.key === 'string' && st.key && (st.value === undefined || (typeof st.value === 'number' && Number.isFinite(st.value))))) return null;
    let recipe;
    if (c.recipe !== undefined) {
      if (!c.recipe || typeof c.recipe !== 'object' || Array.isArray(c.recipe)) return null;
      const text = JSON.stringify(c.recipe);
      if (text.length > MAX_RECIPE_CHARS) return null;
      recipe = JSON.parse(text);
    }
    return { kind: 'before_after', before: c.before, steps: steps.map((st) => (st.value === undefined ? { key: st.key } : { key: st.key, value: st.value })),
      ...(recipe ? { recipe } : {}), ...(source ? { source } : {}) };
  }
  return null;
}

// Reads manifest text. Returns { items, round, problems } where problems are plain sentences. Bad items are skipped, not fatal.
export function parseCards(text) {
  let obj;
  try { obj = JSON.parse(text); } catch { return { items: [], round: 0, problems: ['That file is not valid JSON.'], ok: false }; }
  if (!obj || obj.format !== CARDS_FORMAT || !Array.isArray(obj.items)) return { items: [], round: 0, problems: [`That is not a ${CARDS_FORMAT} file.`], ok: false };
  const items = []; const problems = []; const seen = new Set();
  obj.items.forEach((it, i) => {
    const task = it?.task;
    const candidate = PACK_TASKS.includes(task) ? cleanCandidate(task, it.candidate) : null;
    if (!it || typeof it.item_id !== 'string' || !it.item_id || typeof it.image !== 'string' || !it.image || !candidate) { problems.push(`Item ${i + 1} could not be used.`); return; }
    const candidateId = typeof it.candidate_id === 'string' && it.candidate_id ? it.candidate_id : `c${i}`;
    const key = `${task}:${it.item_id}:${candidateId}`;
    if (seen.has(key)) { problems.push(`Item ${i + 1} repeats ${key}.`); return; }
    seen.add(key);
    items.push({ key, task, itemId: it.item_id, image: it.image, candidateId, candidate,
      modelScore: num01(it.model_score) ? it.model_score : null, uncertainty: num01(it.uncertainty) ? it.uncertainty : null,
      round: Number.isInteger(it.round) ? it.round : (Number.isInteger(obj.round) ? obj.round : 0), holdout: it.holdout === true });
  });
  // Optional pictures inside the manifest (one-file packs). Bad entries are skipped and counted, like bad items.
  const files = {};
  if (obj.files && typeof obj.files === 'object' && !Array.isArray(obj.files)) {
    for (const [name, url] of Object.entries(obj.files)) {
      if (bareName(name) && typeof url === 'string' && DATA_URL.test(url)) files[name] = url;
      else problems.push(`A picture inside the pack (${bareName(name) ? name : 'bad name'}) could not be used.`);
    }
  }
  return { items, round: Number.isInteger(obj.round) ? obj.round : 0, problems, files, ok: true };
}

// A data URL from `files` as bytes and a type, for turning into a File in the browser.
export function dataUrlBytes(url) {
  const m = DATA_URL.exec(url);
  if (!m) return null;
  const bin = atob(url.slice(url.indexOf(',') + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, type: `image/${m[1]}` };
}

// The one record schema. Old records (mode pick/judge/ab) are read as task `colour`/`edit`; new ones carry the fields directly.
const OLD_TASK = { pick: 'edit', ab: 'edit', judge: 'colour' };
export const taskOfMode = (mode) => OLD_TASK[mode] || mode;
export function toUnified(r) {
  const task = r.task || taskOfMode(r.mode);
  const candidate = r.candidate !== undefined ? r.candidate : (r.variants ? { variants: r.variants, picked: r.picked ?? null } : null);
  return {
    task, item_id: r.item_id ?? r.itemId ?? null, photo_hash: r.photo_hash ?? r.hash ?? null, candidate,
    verdict: r.verdict, tags: r.tags || [], ms: r.ms ?? null, reviewer: r.reviewer ?? null, round: r.round ?? 0,
    session: r.session ?? r.sessionId ?? null, app_version: r.app_version ?? r.appVersion ?? null,
  };
}

// Fields the page adds to every record it writes, whatever the mode.
export function unifiedFields({ task, itemId, hash, candidate, reviewer, round, sessionId, appVersion }) {
  return { task, item_id: itemId, photo_hash: hash, candidate: candidate ?? null, reviewer: reviewer || '', round: round ?? 0, session: sessionId, app_version: appVersion };
}

// Mask edge: pixels inside (value >= 128) that touch a pixel outside or the border. Returns a Uint8Array of 0/1.
export function maskEdge(values, w, h) {
  const inside = (x, y) => x >= 0 && y >= 0 && x < w && y < h && values[y * w + x] >= 128;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!inside(x, y)) continue;
    if (!inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1)) out[y * w + x] = 1;
  }
  return out;
}

// Grows a 0/1 map by r pixels (square). Used to make the dark half of the double stroke.
export function dilate(map, w, h, r) {
  let cur = map;
  for (let k = 0; k < r; k++) {
    const next = cur.slice();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (cur[y * w + x]) continue;
      if ((x > 0 && cur[y * w + x - 1]) || (x < w - 1 && cur[y * w + x + 1]) || (y > 0 && cur[(y - 1) * w + x]) || (y < h - 1 && cur[(y + 1) * w + x]) ||
        (x > 0 && y > 0 && cur[(y - 1) * w + x - 1]) || (x < w - 1 && y > 0 && cur[(y - 1) * w + x + 1]) ||
        (x > 0 && y < h - 1 && cur[(y + 1) * w + x - 1]) || (x < w - 1 && y < h - 1 && cur[(y + 1) * w + x + 1])) next[y * w + x] = 1;
    }
    cur = next;
  }
  return cur;
}

// Mask values from RGBA pixels: the alpha channel if the picture has any transparency, otherwise the red channel (grey PNG).
export function maskValuesFromRgba(rgba, n) {
  let hasAlpha = false;
  for (let i = 0; i < n; i++) if (rgba[i * 4 + 3] !== 255) { hasAlpha = true; break; }
  const v = new Uint8Array(n);
  for (let i = 0; i < n; i++) v[i] = hasAlpha ? rgba[i * 4 + 3] : rgba[i * 4];
  return v;
}

// Crop box in pixels of an image w x h, kept inside the picture and at least 1 px.
export function boxPixels(box, w, h) {
  const x = Math.min(w - 1, Math.max(0, Math.round(box[0] * w))); const y = Math.min(h - 1, Math.max(0, Math.round(box[1] * h)));
  return { x, y, w: Math.max(1, Math.min(w - x, Math.round(box[2] * w))), h: Math.max(1, Math.min(h - y, Math.round(box[3] * h))) };
}
