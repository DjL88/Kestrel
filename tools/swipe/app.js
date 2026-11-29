// InFlight Swipe: the page. Everything runs on this device. There are no network calls anywhere in this file.
import { APP_VERSION } from './lib/version.js';
import { IdbBackend, MemoryBackend, LabelStore } from './lib/store.js';
import { mulberry32, seedFrom } from './lib/rng.js';
import { planOrder } from './lib/queue.js';
import { planCard, reshufflePlan } from './lib/plan.js';
import { readSource, prepareImage, renderVariant } from './lib/prepare.js';
import { buildExport, parseExport } from './lib/exchange.js';

const $ = (id) => document.getElementById(id);
const PRELOAD = 5;
// 25 minutes. `?breakMinutes=0.05` shortens it, for testing only.
const BREAK_MINUTES = Number(new URLSearchParams(location.search).get('breakMinutes')) || 25;
const SWIPE_PX = 70;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---- time that only counts while the page is visible
let hiddenTotal = 0; let hiddenSince = null;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenSince = performance.now();
  else if (hiddenSince !== null) { hiddenTotal += performance.now() - hiddenSince; hiddenSince = null; }
});
const activeNow = () => performance.now() - hiddenTotal - (hiddenSince !== null ? performance.now() - hiddenSince : 0);

// ---- storage: IndexedDB, with memory as a last resort (and a plain warning)
let store; let storageNote = '';
async function openStore() {
  try {
    const backend = new IdbBackend();
    await backend.open();
    store = await new LabelStore(backend).load();
  } catch {
    store = await new LabelStore(new MemoryBackend()).load();
    storageNote = 'This browser would not let answers be saved on the phone, so they will be lost when the page closes. Export before leaving.';
  }
}

// ---- state for the current batch
const S = { mode: 'pick', files: [], order: [], pos: 0, planByIndex: new Map(), planByPos: new Map(), firstRecord: new Map(),
  built: new Map(), chain: Promise.resolve(), history: [], done: new Set(), failed: 0, already: 0, token: 0, shownAt: 0, rand: null,
  sessionStart: null, nextBreak: BREAK_MINUTES, current: null, cards: 0 };

const MODE_CONTROLS = {
  judge: [
    { id: 'good', label: 'Good', key: 'ArrowRight', shown: '→' }, { id: 'bad', label: 'Bad', key: 'ArrowLeft', shown: '←' },
    { id: 'too_bright', label: 'Too bright', key: 'ArrowUp', shown: '↑' }, { id: 'too_dark', label: 'Too dark', key: 'ArrowDown', shown: '↓' },
    { id: 'too_warm', label: 'Too warm', key: 'w', shown: 'W' }, { id: 'too_cool', label: 'Too cool', key: 'c', shown: 'C' },
    { id: 'too_saturated', label: 'Too saturated', key: 'v', shown: 'V' }, { id: 'too_dull', label: 'Too dull', key: 'd', shown: 'D' },
    { id: 'cast', tags: ['green'], label: 'Green cast', key: 'g', shown: 'G' }, { id: 'cast', tags: ['magenta'], label: 'Magenta cast', key: 'm', shown: 'M' },
    { id: 'all_fine', label: 'All fine', key: 'f', shown: 'F' }, { id: 'skip', label: 'Unsure, skip', key: 'u', shown: 'U' },
  ],
  pick: [
    { id: 'none', label: 'None look right', key: 'n', shown: 'N' }, { id: 'all_fine', label: 'All fine', key: 'f', shown: 'F' },
    { id: 'skip', label: 'Unsure, skip', key: 'u', shown: 'U' },
  ],
  ab: [
    { id: 'both_fine', label: 'Both fine', key: 'b', shown: 'B' }, { id: 'neither', label: 'Neither', key: 'n', shown: 'N' },
    { id: 'skip', label: 'Unsure, skip', key: 'u', shown: 'U' },
  ],
};
const SWIPES = { right: 'good', left: 'bad', up: 'too_bright', down: 'too_dark' };
const SWIPE_WORDS = { good: 'Good', bad: 'Bad', too_bright: 'Too bright', too_dark: 'Too dark' };

// ---- small helpers
const show = (id) => { for (const s of ['start', 'play', 'done']) $(s).hidden = s !== id; };
const say = (el, text) => { el.textContent = text; };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const sessionMinutes = () => (S.sessionStart === null ? 0 : (activeNow() - S.sessionStart) / 60000);

function updateProgress() {
  if (S.sessionStart === null) { say($('progress'), ''); return; }
  const done = store.sessionCount();
  const m = Math.round(sessionMinutes());
  say($('progress'), `${done} done, ${m < 1 ? 'less than a minute' : `about ${plural(m, 'minute', 'minutes')}`} in`);
  if (!$('play').hidden && sessionMinutes() >= S.nextBreak) $('break').hidden = false;
}
setInterval(updateProgress, 15000);

function updateSaved() {
  const eff = store.effective();
  let text = eff.length ? `${plural(eff.length, 'answer', 'answers')} saved on this phone.` : 'No answers saved on this phone yet.';
  try {
    const last = JSON.parse(localStorage.getItem('swipe.lastExport') || 'null');
    if (last) text += ` Last exported ${new Date(last.at).toLocaleString('en-GB')}; ${plural(Math.max(0, eff.length - last.count), 'answer', 'answers')} since.`;
    else if (eff.length) text += ' Not exported yet.';
  } catch { /* storage may be unavailable */ }
  if (storageNote) text += ' ' + storageNote;
  say($('saved'), text);
}

// ---- building a card: decode, plan, render. One at a time, up to PRELOAD ahead.
function build(pos) {
  if (!S.built.has(pos)) {
    const job = S.chain.then(() => buildNow(pos)).catch(() => ({ skip: 'error' }));
    S.chain = job.then(() => {}, () => {});
    S.built.set(pos, job);
  }
  return S.built.get(pos);
}

async function buildNow(pos) {
  const entry = S.order[pos];
  const file = S.files[entry.index];
  const { bytes, srcHash } = await readSource(file);
  if (!entry.reshow && S.done.has(srcHash)) return { skip: 'done' };
  let plan = S.planByPos.get(pos);
  if (!plan) {
    if (entry.reshow) {
      const first = S.planByIndex.get(entry.index);
      if (!first) return { skip: 'quiet' }; // the first showing was skipped, so there is nothing to repeat
      plan = reshufflePlan(first, S.rand);
    } else plan = planCard(S.mode, S.rand);
  }
  let img;
  try { img = await prepareImage(file, bytes); } catch { return { skip: 'error' }; }
  S.planByPos.set(pos, plan);
  if (!entry.reshow) S.planByIndex.set(entry.index, plan);
  const canvases = plan.variants.map((v) => renderVariant(img.linear, v.params, img.workWidth, img.workHeight));
  const { linear, ...meta } = img;
  return { entry, srcHash, plan, canvases, meta };
}

function preload() {
  for (let p = S.pos; p < Math.min(S.order.length, S.pos + PRELOAD); p++) build(p);
  for (const p of S.built.keys()) if (p < S.pos - 3) S.built.delete(p);
}

// ---- showing a card
async function showCurrent() {
  const token = ++S.token;
  $('break').hidden = sessionMinutes() < S.nextBreak;
  for (;;) {
    if (S.pos >= S.order.length) { finishBatch(true); return; }
    preload();
    const card = await build(S.pos);
    if (token !== S.token) return;
    if (!card.skip) { render(card); return; }
    if (card.skip === 'error') { S.failed++; say($('notice'), "Can't open this one here. On to the next."); }
    else if (card.skip === 'done') S.already++;
    S.pos++;
  }
}

function labelFor(i, n) { return n === 2 ? (i === 0 ? 'Left' : 'Right') : `Choice ${i + 1}`; }

function render(card) {
  S.current = card;
  const stage = $('stage'); stage.replaceChildren();
  stage.dataset.card = String(++S.cards); // counts cards shown (lets tests wait for the next one)
  const { mode } = S; const n = card.canvases.length;
  if (mode === 'judge') {
    const wrap = document.createElement('div'); wrap.className = 'card settle';
    const c = card.canvases[0]; c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'The photo to judge');
    const hint = document.createElement('p'); hint.className = 'hint'; hint.setAttribute('aria-hidden', 'true');
    wrap.append(c, hint); stage.append(wrap); attachSwipe(wrap, hint);
  } else {
    const grid = document.createElement('div'); grid.className = n === 2 ? 'grid two' : 'grid';
    card.canvases.forEach((c, i) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'choice';
      b.setAttribute('aria-label', `${mode === 'pick' ? 'Pick' : 'Prefer'} ${labelFor(i, n)}`);
      const word = document.createElement('span'); word.textContent = `${labelFor(i, n)}  (${n === 2 ? ['←', '→'][i] : i + 1})`;
      c.setAttribute('aria-hidden', 'true'); b.append(c, word);
      b.addEventListener('click', () => answer({ verdict: 'pick', picked: card.plan.variants[i].key }));
      grid.append(b);
    });
    stage.append(grid);
  }
  const controls = $('controls'); controls.replaceChildren();
  for (const c of MODE_CONTROLS[mode]) {
    const b = document.createElement('button'); b.type = 'button';
    b.append(c.label, ' ');
    const k = document.createElement('span'); k.className = 'key'; k.textContent = `(${c.shown})`; b.append(k);
    b.addEventListener('click', () => answer({ verdict: c.id, tags: c.tags || [] }));
    controls.append(b);
  }
  $('undo').disabled = !S.history.length;
  S.shownAt = activeNow();
  if (S.pos === 0 || !$('notice').textContent.startsWith("Can't")) say($('notice'), '');
  else setTimeout(() => { if ($('notice').textContent.startsWith("Can't")) say($('notice'), ''); }, 4000);
  preload(); updateProgress();
}

// ---- answering
function answer(fields) {
  const card = S.current; if (!card || $('play').hidden) return;
  S.current = null;
  const { entry, plan, meta, srcHash } = card;
  const ms = Math.min(120000, Math.round(activeNow() - S.shownAt));
  if (S.sessionStart === null) S.sessionStart = activeNow() - ms;
  const { rec, saved } = store.addVerdictNow({
    mode: S.mode, itemId: `i_${srcHash.slice(0, 16)}`, hash: meta.hash, srcHash,
    width: meta.width, height: meta.height, thumbWidth: meta.thumbWidth, thumbHeight: meta.thumbHeight, captured: meta.captured,
    variants: plan.variants.map((v, pos) => ({ pos, key: v.key, params: v.params })),
    verdict: fields.verdict, picked: fields.picked ?? null, tags: fields.tags || [], ms,
    reshowOf: entry.reshow ? S.firstRecord.get(entry.index) ?? null : null,
  });
  saved.catch(() => say($('notice'), 'That answer could not be saved on this phone. Please export soon.'));
  if (!entry.reshow) { S.firstRecord.set(entry.index, rec.id); S.done.add(srcHash); }
  S.history.push({ pos: S.pos, id: rec.id, srcHash, reshow: entry.reshow });
  S.pos++;
  navigator.storage?.persist?.().catch(() => {});
  showCurrent();
}

async function undo() {
  if (!S.history.length || $('play').hidden) return;
  const last = S.history.pop();
  try { await store.undoLast(); } catch { say($('notice'), 'Could not record the undo.'); }
  if (!last.reshow) S.done.delete(last.srcHash);
  S.pos = last.pos; S.current = null;
  S.built.delete(last.pos);
  say($('notice'), 'Undone. Here it is again.');
  showCurrent();
}

// ---- swipe on the single card
function attachSwipe(card, hint) {
  let start = null;
  const dirOf = (dx, dy) => (Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
  const reset = () => { card.style.transform = ''; hint.textContent = ''; start = null; };
  card.addEventListener('pointerdown', (e) => { start = { x: e.clientX, y: e.clientY }; card.setPointerCapture(e.pointerId); });
  card.addEventListener('pointermove', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x; const dy = e.clientY - start.y;
    if (!reduced) card.style.transform = `translate(${dx}px, ${dy}px)`;
    hint.textContent = Math.max(Math.abs(dx), Math.abs(dy)) > 30 ? SWIPE_WORDS[SWIPES[dirOf(dx, dy)]] + (Math.max(Math.abs(dx), Math.abs(dy)) >= SWIPE_PX ? ' – let go' : '') : '';
  });
  card.addEventListener('pointerup', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x; const dy = e.clientY - start.y;
    const far = Math.max(Math.abs(dx), Math.abs(dy)) >= SWIPE_PX;
    const verdict = SWIPES[dirOf(dx, dy)];
    reset();
    if (far) answer({ verdict });
  });
  card.addEventListener('pointercancel', reset);
}

// ---- keyboard
document.addEventListener('keydown', (e) => {
  if ($('play').hidden || e.ctrlKey || e.metaKey || e.altKey || e.target.matches?.('input, textarea')) return;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (k === 'z' || k === 'Backspace') { e.preventDefault(); undo(); return; }
  if (S.mode === 'judge') {
    const c = MODE_CONTROLS.judge.find((x) => x.key === k);
    if (c) { e.preventDefault(); answer({ verdict: c.id, tags: c.tags || [] }); }
  } else {
    const n = S.current?.canvases.length || 0;
    let idx = -1;
    if (S.mode === 'ab' && (k === 'ArrowLeft' || k === 'ArrowRight')) idx = k === 'ArrowLeft' ? 0 : 1;
    else if (/^[1-4]$/.test(k) && +k <= n) idx = +k - 1;
    if (idx >= 0 && S.current) { e.preventDefault(); answer({ verdict: 'pick', picked: S.current.plan.variants[idx].key }); return; }
    const c = MODE_CONTROLS[S.mode].find((x) => x.key === k);
    if (c) { e.preventDefault(); answer({ verdict: c.id, tags: c.tags || [] }); }
  }
});

// ---- batches
function startBatch(files) {
  if (!files.length) return;
  S.mode = document.querySelector('input[name=mode]:checked').value;
  S.files = files; S.pos = 0; S.history = []; S.failed = 0; S.already = 0; S.token++;
  S.planByIndex = new Map(); S.planByPos = new Map(); S.firstRecord = new Map(); S.built = new Map(); S.chain = Promise.resolve();
  S.done = store.doneSources(S.mode);
  S.rand = mulberry32(seedFrom(`${store.sessionId}:${S.mode}:${files.length}:${S.done.size}`));
  S.order = planOrder(files.length, { rand: S.rand });
  if (S.sessionStart === null) S.sessionStart = activeNow();
  $('stage').replaceChildren(); $('controls').replaceChildren(); // no leftover card from the last batch
  say($('notice'), ''); show('play'); $('main').focus();
  showCurrent();
}

function finishBatch(completed) {
  S.token++; S.current = null;
  $('break').hidden = true;
  updateSaved(); updateProgress();
  if (completed) {
    const bits = [`${plural(store.sessionCount(), 'answer', 'answers')} so far this time.`];
    if (S.already) bits.push(`${plural(S.already, 'photo was', 'photos were')} skipped because you had already done ${S.already === 1 ? 'it' : 'them'}.`);
    if (S.failed) bits.push(`${plural(S.failed, 'photo', 'photos')} could not be opened here.`);
    say($('done-text'), bits.join(' ')); show('done');
  } else show('start');
  $('main').focus();
}

// ---- export and import
async function exportAnswers(statusEl) {
  const raw = store.rawRecords();
  if (!raw.length) { say(statusEl, 'Nothing to export yet.'); return; }
  const ex = buildExport(raw);
  const files = [new File([ex.jsonl], ex.jsonlName, { type: 'text/plain' }), new File([ex.summary], ex.summaryName, { type: 'application/json' })];
  let how = 'downloaded';
  try {
    if (navigator.canShare?.({ files })) { await navigator.share({ files, title: 'InFlight Swipe answers' }); how = 'shared'; }
    else download(files);
  } catch (e) {
    if (e?.name === 'AbortError') { say(statusEl, 'Not shared. Your answers are still saved on this phone.'); return; }
    download(files);
  }
  try { localStorage.setItem('swipe.lastExport', JSON.stringify({ at: Date.now(), count: store.effective().length })); } catch { /* optional */ }
  updateSaved();
  say(statusEl, `${plural(store.effective().length, 'answer', 'answers')} ${how} as ${ex.jsonlName}.`);
}
function download(files) {
  for (const f of files) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
}
async function importAnswers(file) {
  const out = $('exchange-status');
  if (!file) return;
  const { header, records, bad } = parseExport(await file.text());
  if (!header && !records.length) { say(out, "That file doesn't look like an InFlight Swipe export."); return; }
  const added = await store.importRecords(records);
  updateSaved();
  say(out, `Added ${plural(added, 'record', 'records')}; ${records.length - added} already here${bad ? `; ${plural(bad, 'line', 'lines')} could not be read` : ''}.`);
}

// ---- wiring
$('choose').addEventListener('click', () => $('files').click());
$('files').addEventListener('change', (e) => { const files = [...e.target.files]; e.target.value = ''; startBatch(files); });
$('undo').addEventListener('click', undo);
$('finish').addEventListener('click', () => finishBatch(false));
$('export').addEventListener('click', () => exportAnswers($('exchange-status')));
$('done-export').addEventListener('click', () => exportAnswers($('done-text')));
$('done-back').addEventListener('click', () => { show('start'); updateSaved(); });
$('import').addEventListener('click', () => $('import-file').click());
$('import-file').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; importAnswers(f); });
$('break-on').addEventListener('click', () => { S.nextBreak += BREAK_MINUTES; $('break').hidden = true; });
$('break-stop').addEventListener('click', () => { S.nextBreak += BREAK_MINUTES; finishBatch(false); });

(async function init() {
  await openStore();
  updateSaved();
  say($('start-status'), `Version ${APP_VERSION}. Works without a network once open.`);
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
  else say($('start-status'), `Version ${APP_VERSION}. Not set up for offline use here (that needs https or localhost), but everything still works while the page is open.`);
  document.documentElement.dataset.ready = '1';
})();
