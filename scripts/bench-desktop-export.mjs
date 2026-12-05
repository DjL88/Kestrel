/** Drive the real Export controls using WebDriver's execute/sync. The native folder dialog is handled by the caller. */
export async function startDesktopBatchExport(run, count, {
  startedAt = Date.now(), readyTimeoutMs = 3_600_000, uiTimeoutMs = 30_000, pollMs = 250,
} = {}) {
  // Save options are a labelled section of the Share panel (open on wide screens), not a sheet.
  const settings = '[data-testid="v3-share-save-options"]';
  const save = '[data-testid="v3-share-save"]';
  const waitFor = async (script, timeout, args = []) => {
    const until = Date.now() + timeout;
    do {
      if (await run(script, args)) return true;
      if (Date.now() >= until) return false;
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    } while (Date.now() < until);
    return false;
  };

  const place = 'nav button[data-place="share"]';
  if (!(await waitFor(`return document.querySelector('.v3-shell')?.dataset.place === 'edit' && !!document.querySelector('${place}')`, uiTimeoutMs))) {
    throw new Error('Edit did not open with an Export button.');
  }
  await run(`document.querySelector('${place}').click();`);
  if (!(await waitFor(`return document.querySelector('.v3-shell')?.dataset.place === 'share' && !!document.querySelector('${settings}')`, uiTimeoutMs))) {
    throw new Error('Export did not open with Save options.');
  }

  if (!(await waitFor(`return document.querySelector('${settings}')?.dataset.readyCount === String(arguments[0])`, readyTimeoutMs, [count]))) return null;
  const allReadyMs = Date.now() - startedAt;
  // Make sure the section is open (it is collapsed on phones).
  await run(`const d = document.querySelector('${settings}'); if (d && !d.open) d.querySelector('summary')?.click();`);
  if (!(await waitFor(`return document.querySelector('${settings}')?.open === true`, uiTimeoutMs))) {
    throw new Error('Save options did not open.');
  }
  await run(`
    const all = [...document.querySelectorAll('${settings} [role="radio"]')].find((item) => item.textContent.trim() === 'All ' + arguments[0] + ' ready');
    if (!all) throw new Error('The batch option is not available in Save options.');
    all.click();
  `, [count]);
  if (!(await waitFor(`
    return [...document.querySelectorAll('${settings} [role="radio"][aria-checked="true"]')].some((item) => item.textContent.trim() === 'All ' + arguments[0] + ' ready');
  `, uiTimeoutMs, [count]))) throw new Error('The batch option was not selected.');
  if (!(await waitFor(`return !!document.querySelector('${save}:enabled')`, uiTimeoutMs))) {
    throw new Error('Save did not become available.');
  }
  await run(`document.querySelector('${save}:enabled').click();`);
  return allReadyMs;
}
