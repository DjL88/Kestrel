/** Runs inside the app's WebView. Records tile paints (not worker replies), relative to the zoom gesture. */
function watchZoom() {
  const batch = () => {
    const job = window.__inflightV3?.engine.snapshot().jobs.find((j) => j.kind === 'edit-best' && (j.status === 'running' || j.status === 'done'));
    return job ? { status: job.status, done: job.done, total: job.total } : null;
  };
  const selector = '[data-testid="v3-detail-tiles"][data-step="1"]';
  const frame = document.querySelector('[data-testid="v3-edit"] .v3-frame');
  if (!frame || document.querySelector(selector)) throw new Error('Start the detail benchmark on an unzoomed photo in Edit.');
  const box = frame.getBoundingClientRect();
  const started = performance.now();
  const result = { firstTileMs: null, viewportMs: null, batchAtZoom: batch(), batchAtFirstTile: null, batchAtViewport: null };
  const read = () => {
    const now = Math.round(performance.now() - started);
    const tiles = document.querySelector(selector);
    if (!(Number(tiles?.getAttribute('data-count')) > 0)) return;
    if (result.firstTileMs === null) { result.firstTileMs = now; result.batchAtFirstTile = batch(); }
    if (result.viewportMs === null && document.querySelector('[data-testid="v3-screen-word"][data-covered="yes"]')) {
      result.viewportMs = now;
      result.batchAtViewport = batch();
    }
  };
  const observer = new MutationObserver(read);
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-count', 'data-step', 'data-covered'] });
  window.__v3DetailProbe = {
    read: () => {
      const stage = performance.getEntriesByName('v3:detail-ready', 'mark').find((mark) => mark.startTime >= started);
      return { ...result, stageReadyMs: stage ? Math.round(stage.startTime - started) : null };
    },
    close: () => observer.disconnect(),
  };
  frame.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }));
}

/** Driver commands shared by the desktop CLI and a production browser test. */
export async function measureDesktopDetail(run, count, { pollMs = 250, editTimeoutMs = 360_000, detailTimeoutMs = 600_000 } = {}) {
  const waitFor = async (script, timeout) => {
    const deadline = Date.now() + timeout;
    do {
      const value = await run(script);
      if (value) return value;
      if (Date.now() >= deadline) return null;
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    } while (true);
  };
  await run(`
    const auto = document.querySelector('[data-testid="v3-auto-edit-all"]');
    if (auto && !auto.checked) auto.click();
    const edit = [...document.querySelectorAll('button')].find((b) => new RegExp('^Edit ' + arguments[0] + ' picks?\\\\b').test(b.textContent.trim()));
    if (!edit || edit.disabled) throw new Error('Expected Edit ' + arguments[0] + ' picks on Choose.');
    edit.click();
  `, [count]);
  const exact = await waitFor(`return Boolean(document.querySelector('[data-testid="v3-edit"] [data-testid="v3-render-state"][data-render="exact"]'));`, editTimeoutMs);
  if (!exact) return { outcome: 'review-timeout', firstTileMs: null, viewportMs: null };
  await run(`(${watchZoom.toString()})();`);
  try {
    const ended = await waitFor(`
      const p = window.__v3DetailProbe;
      if (p.read().viewportMs !== null) return 'covered';
      if (document.querySelector('[data-testid="v3-detail-retry"]')) return 'detail-failed';
      return null;
    `, detailTimeoutMs);
    return await run(`return { outcome: arguments[0], ...window.__v3DetailProbe.read() };`, [ended ?? 'detail-timeout']);
  } finally {
    await run(`window.__v3DetailProbe?.close(); delete window.__v3DetailProbe;`);
  }
}
