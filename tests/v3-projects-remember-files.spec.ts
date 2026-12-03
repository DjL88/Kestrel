import { expect, test, type Page } from '@playwright/test';
import { TIME_SLACK_MS } from '../src/v3/engine/locations';

// A project reopens with its photos where they were, without asking for the folder again (owner, 1 Dec 2026: "Opening
// the project should remember the file locations from before, not open the folder again"). In a browser that keeps
// file handles (Chrome, Edge) the photos chosen are kept as handles; after a restart the browser may ask once to allow
// reading them again, which InFlight says plainly; photos that moved are found with Find moved photos.
//
// Playwright cannot drive the browser's own file and folder pickers, so this spec stands in for them with real handles
// from the page's private file system (OPFS): the photos are drawn in the page and written there. Every reopen below
// must happen without any picker being opened.

/** The pickers stand-in, and (when asked) a browser that must be allowed again, set before the app loads. */
async function standIns(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__pickerCalls = 0;
    const folderName = () => sessionStorage.getItem('test-folder') ?? 'Kingfishers';
    const dir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(folderName());
    w.showDirectoryPicker = async () => { (w.__pickerCalls as number)++; return dir(); };
    w.showOpenFilePicker = async () => {
      (w.__pickerCalls as number)++;
      const out: FileSystemFileHandle[] = [];
      for await (const entry of (await dir()).values()) if (entry.kind === 'file') out.push(entry as FileSystemFileHandle);
      return out.sort((a, b) => a.name.localeCompare(b.name));
    };
    // 'prompt': as after a browser restart. The first ask is dismissed (the person closed the browser's question); the
    // next is allowed. Asking needs a recent press, as in a real browser.
    if (sessionStorage.getItem('test-permission') === 'prompt') {
      const proto = FileSystemHandle.prototype as unknown as Record<string, unknown>;
      proto.queryPermission = async () => (sessionStorage.getItem('test-permission') === 'granted' ? 'granted' : 'prompt');
      proto.requestPermission = async () => {
        if (!navigator.userActivation.isActive) throw new DOMException('A press is needed', 'SecurityError');
        const asked = Number(sessionStorage.getItem('test-asked') ?? '0') + 1;
        sessionStorage.setItem('test-asked', String(asked));
        if (asked === 1) return 'prompt';
        sessionStorage.setItem('test-permission', 'granted');
        return 'granted';
      };
    }
  });
}

/** Photos drawn in the page and written to a folder of the page's private file system. */
async function writePhotos(page: Page, folder: string, names: string[]) {
  await page.evaluate(async ({ folder, names }) => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(folder, { create: true });
    for (const [i, name] of names.entries()) {
      const canvas = document.createElement('canvas');
      canvas.width = 600; canvas.height = 400;
      const g = canvas.getContext('2d')!;
      g.fillStyle = ['#2b4a6f', '#1f3b2a', '#5a3a2a'][i % 3]; g.fillRect(0, 0, 600, 400);
      g.fillStyle = '#c86a2a'; g.beginPath(); g.arc(150 + i * 120, 200, 60, 0, Math.PI * 2); g.fill();
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/jpeg', 0.9));
      const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await writable.write(blob);
      await writable.close();
    }
  }, { folder, names });
}

async function open(page: Page, errors: string[]) {
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
}

const places = (page: Page) => page.getByRole('navigation', { name: 'Places' });
/** The photos open now, as the Places bar counts them (Choose stacks bursts, so its tiles are fewer). */
const photos = (page: Page, count: number) => expect(places(page).getByText(`${count} photos`, { exact: true })).toBeVisible({ timeout: 60_000 });
/** The photo places the open project keeps (IndexedDB `inflight-v3-files`), as folder/name. */
const keptPaths = (page: Page) => page.evaluate(() => new Promise<string[]>((resolve) => {
  const req = indexedDB.open('inflight-v3-files', 1);
  req.onupgradeneeded = () => { req.result.createObjectStore('projects'); };
  req.onerror = () => resolve([]);
  req.onsuccess = () => {
    let all: IDBRequest<unknown[]>;
    try { all = req.result.transaction('projects', 'readonly').objectStore('projects').getAll(); } catch { resolve([]); return; }
    all.onsuccess = () => {
      resolve((all.result as { files: { path: string }[] }[]).flatMap((p) => p.files.map((f) => decodeURIComponent(f.path.split('/').slice(1).join('/')))));
      req.result.close();
    };
    all.onerror = () => resolve([]);
  };
}));
const currentPlace = (page: Page) => page.locator('.v3-shell').getAttribute('data-place');
const pickerCalls = (page: Page) => page.evaluate(() => (window as unknown as { __pickerCalls: number }).__pickerCalls);
const projectCard = (page: Page) => page.getByTestId('v3-project').first().locator('.v3-project-open');

test('ordinary import cannot redirect a known original to a different file with identical metadata', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'Uses the desktop layout’s folder picker.');
  const errors: string[] = [];
  await standIns(page);
  await page.addInitScript(() => {
    const proto = FileSystemFileHandle.prototype;
    const read = proto.getFile;
    proto.getFile = async function () {
      const file = await read.call(this);
      if (file.name !== 'duplicate.jpg') return file;
      // Different JPEGs, but camera-style identical name, length and timestamp.
      return new File([file, new Uint8Array(32_768 - file.size)], file.name, {
        type: 'image/jpeg', lastModified: 1_700_000_000_000,
      });
    };
  });
  await open(page, errors);
  await writePhotos(page, 'Kingfishers', ['duplicate.jpg', 'original.jpg']);
  await writePhotos(page, 'Second card', ['added.jpg', 'duplicate.jpg']);
  const openFolder = () => page.getByRole('button', { name: 'Open folder' }).click();
  await openFolder();
  await photos(page, 2);
  await expect.poll(() => keptPaths(page)).toContain('Kingfishers/duplicate.jpg');

  await places(page).getByRole('button', { name: /^Add/ }).click();
  await page.evaluate(() => sessionStorage.setItem('test-folder', 'Second card'));
  await openFolder();
  await photos(page, 3);
  await expect.poll(() => keptPaths(page)).toEqual(expect.arrayContaining([
    'Kingfishers/duplicate.jpg', 'Second card/added.jpg',
  ]));
  expect(await keptPaths(page)).not.toContain('Second card/duplicate.jpg');

  await page.reload();
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await projectCard(page).click();
  await photos(page, 3);
  await expect.poll(() => keptPaths(page)).toContain('Kingfishers/duplicate.jpg');
  expect(errors).toEqual([]);
});

test('a project reopens its photos from where they were: no folder asked for again, Allow once, Find moved photos', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const errors: string[] = [];
  let choosers = 0;
  page.on('filechooser', () => { choosers += 1; });
  await standIns(page);
  await open(page, errors);
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    for await (const name of root.keys()) await root.removeEntry(name, { recursive: true });
  });
  await writePhotos(page, 'Kingfishers', ['k-1.jpg', 'k-2.jpg', 'k-3.jpg']);

  // Add: a computer adds the folder, a phone-sized window adds the photos (both are the browser's own pickers).
  if (phone) await page.getByTestId('v3-add-photos').click();
  else await page.getByRole('button', { name: 'Open folder' }).click();
  await photos(page, 3);
  expect(await pickerCalls(page)).toBe(1);
  // Where they are is kept in this browser (each photo by its folder and name under the handle chosen).
  await expect.poll(() => keptPaths(page)).toHaveLength(3);

  // 1. Reopened after the window was closed: the photos come straight back, no picker, no folder asked for.
  await page.reload();
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await projectCard(page).click();
  await photos(page, 3);
  await expect.poll(() => currentPlace(page)).toBe('choose');
  expect(await pickerCalls(page)).toBe(0);

  // 2. After a browser restart it must be allowed again. The press on the project asks; dismissed, Add says so plainly
  // and offers Allow; allowed, the photos come back. Still no folder asked for.
  await page.evaluate(() => sessionStorage.setItem('test-permission', 'prompt'));
  await page.reload();
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await projectCard(page).click();
  const access = page.getByTestId('v3-relink-access');
  await expect(access).toBeVisible();
  await expect(access).toContainText('Allow reading these photos again');
  await expect(access).toContainText('Nothing is uploaded.');
  await expect(places(page).getByText(/^\d+ photos?$/)).toHaveCount(0); // nothing read before Allow
  await access.getByTestId('v3-relink-allow').click();
  await photos(page, 3);
  await expect(access).toHaveCount(0);
  expect(await pickerCalls(page)).toBe(0);

  // 3. A photo moved to another folder: the others open, it is listed by name and folder (never an internal id), and
  // Find moved photos looks in the folder chosen. Its date differs, so it is asked before it is used.
  await page.evaluate(async (timeSlack) => {
    sessionStorage.removeItem('test-permission');
    const root = await navigator.storage.getDirectory();
    const from = await root.getDirectoryHandle('Kingfishers');
    const original = await (await from.getFileHandle('k-2.jpg')).getFile();
    const bytes = await original.arrayBuffer();
    // The copied file must land outside the app's timestamp tolerance to exercise the confirmation.
    const wait = original.lastModified + timeSlack + 100 - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    const to = await root.getDirectoryHandle('Moved', { create: true });
    const writable = await (await to.getFileHandle('k-2.jpg', { create: true })).createWritable();
    await writable.write(bytes);
    await writable.close();
    await from.removeEntry('k-2.jpg');
    sessionStorage.setItem('test-folder', 'Moved');
  }, TIME_SLACK_MS);
  await page.reload();
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await projectCard(page).click();
  // The two found open at once; Add stays open with the one not found, said in words.
  const card = page.getByTestId('v3-relink');
  await expect(card).toContainText('Not found (1)', { timeout: 60_000 });
  await photos(page, 2);
  await expect(card).toContainText('k-2.jpg');
  // Its folder is named where one was chosen (a computer added the folder; a phone-sized window, single photos).
  if (!phone) await expect(card).toContainText('Kingfishers/k-2.jpg');
  await expect(card).not.toContainText('webfs:');
  await card.getByRole('button', { name: 'Find moved photos…' }).click();
  const question = card.getByTestId('v3-relink-question');
  await expect(question).toContainText('k-2.jpg: a file with the same name and size is here, but its date is different.');
  await expect(question).toContainText('Moved/k-2.jpg');
  await question.getByRole('button', { name: 'Use this file Moved/k-2.jpg', exact: true }).click();
  await photos(page, 3);
  await expect(card).toHaveCount(0);
  await places(page).getByRole('button', { name: /^Choose/ }).click();
  await photos(page, 3);
  expect(await pickerCalls(page)).toBe(1); // only Find moved photos' folder
  await expect.poll(() => keptPaths(page)).toContain('Moved/k-2.jpg');

  // 4. And it stays found: the next reopen needs nothing at all.
  await page.reload();
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await projectCard(page).click();
  await photos(page, 3);
  await expect(page.getByTestId('v3-relink')).toHaveCount(0);
  expect(await pickerCalls(page)).toBe(0);

  expect(choosers).toBe(0);
  expect(errors).toEqual([]);
});

test('relink candidate buttons name the path for two files with the same name', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'Uses the desktop layout’s folder picker.');
  await standIns(page);
  await open(page, []);
  await writePhotos(page, 'Kingfishers', ['found.jpg', 'same-name.jpg']);
  await page.getByRole('button', { name: 'Open folder' }).click();
  await photos(page, 2);
  await expect.poll(() => keptPaths(page)).toContain('Kingfishers/same-name.jpg');

  // Two byte-identical copies force a choice without depending on the filesystem clock.
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const original = await root.getDirectoryHandle('Kingfishers');
    const file = await (await original.getFileHandle('same-name.jpg')).getFile();
    const bytes = await file.arrayBuffer();
    const moved = await root.getDirectoryHandle('Moved', { create: true });
    for (const folder of ['Card one', 'Card two']) {
      const dir = await moved.getDirectoryHandle(folder, { create: true });
      const copy = await dir.getFileHandle(file.name, { create: true });
      const writer = await copy.createWritable();
      await writer.write(bytes);
      await writer.close();
    }
    await original.removeEntry(file.name);
    sessionStorage.setItem('test-folder', 'Moved');
  });
  await page.reload();
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await projectCard(page).click();
  const card = page.getByTestId('v3-relink');
  await card.getByTestId('v3-relink-button').click();
  const question = card.getByTestId('v3-relink-question');
  await expect(question).toBeVisible();
  const first = question.getByRole('button', { name: 'Use this file Moved/Card one/same-name.jpg', exact: true });
  const second = question.getByRole('button', { name: 'Use this file Moved/Card two/same-name.jpg', exact: true });
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  await second.focus();
  await expect(second).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  await expect.poll(() => keptPaths(page)).toContain('Moved/Card two/same-name.jpg');
  expect(await keptPaths(page)).not.toContain('Moved/Card one/same-name.jpg');
});

test('a late file permission answer cannot open photos in a different shoot', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'Exercises desktop browser folder permission');
  const errors: string[] = [];
  await standIns(page);
  await page.addInitScript(() => {
    if (sessionStorage.getItem('hold-kingfishers') !== 'yes') return;
    const proto = FileSystemHandle.prototype as unknown as Record<string, unknown>;
    const w = window as unknown as Record<string, unknown>;
    let granted = false;
    let asked = false;
    proto.queryPermission = async function (this: FileSystemHandle) {
      return this.name !== 'Kingfishers' || granted ? 'granted' : 'prompt';
    };
    proto.requestPermission = async function (this: FileSystemHandle) {
      if (this.name !== 'Kingfishers' || granted) return 'granted';
      if (!asked) { asked = true; return 'prompt'; }
      return new Promise<string>((resolve) => {
        w.__releaseOldPermission = () => { granted = true; resolve('granted'); };
      });
    };
  });
  await open(page, errors);
  await writePhotos(page, 'Kingfishers', ['old-kingfisher.jpg']);
  await writePhotos(page, 'Wrens', ['current-wren-1.jpg', 'current-wren-2.jpg']);
  await page.getByRole('button', { name: 'Open folder' }).click();
  await photos(page, 1);
  await expect.poll(() => keptPaths(page)).toHaveLength(1);
  await places(page).getByRole('button', { name: /^Add/ }).click();
  await page.getByTestId('v3-new-project').click();
  await page.getByTestId('v3-new-project-name').fill('Wrens');
  await page.evaluate(() => sessionStorage.setItem('test-folder', 'Wrens'));
  await page.getByTestId('v3-new-project-create').click();
  await photos(page, 2);
  await expect.poll(() => keptPaths(page)).toHaveLength(3);

  await page.evaluate(() => sessionStorage.setItem('hold-kingfishers', 'yes'));
  await page.reload();
  await expect(page.getByTestId('v3-heading')).toBeVisible();
  const projects = page.getByTestId('v3-project');
  const old = projects.filter({ hasNotText: 'Wrens' }).locator('.v3-project-open');
  const current = projects.filter({ hasText: 'Wrens' }).locator('.v3-project-open');
  await old.click();
  await page.getByTestId('v3-relink-allow').click();
  await expect.poll(() => page.evaluate(() => typeof (window as unknown as Record<string, unknown>).__releaseOldPermission)).toBe('function');
  await current.click();
  await photos(page, 2);
  await expect.poll(() => currentPlace(page)).toBe('choose');

  await page.evaluate(async () => {
    (window as unknown as { __releaseOldPermission: () => void }).__releaseOldPermission();
    // Allow the permission continuation and any stale IndexedDB/file work to run.
    await new Promise((resolve) => setTimeout(resolve, 600));
  });
  await photos(page, 2);
  await expect(page.getByTestId('v3-relink-access')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Find moved photos warns when its location write fails, but opens the photo for this session', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'The existing relink flow is covered on phone; one real storage fault is enough.');
  await standIns(page);
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      const files = (value as { files?: { path: string }[] } | null)?.files;
      const req = put.call(this, value, key);
      if (this.transaction.db.name === 'inflight-v3-files' && files?.some((file) => file.path.includes('/Moved/'))) {
        sessionStorage.setItem('relink-write-aborted', 'yes');
        this.transaction.abort();
      }
      return req;
    };
  });
  const errors: string[] = [];
  await open(page, errors);
  await writePhotos(page, 'Kingfishers', ['leave.jpg', 'move.jpg']);
  await page.getByRole('button', { name: 'Open folder' }).click();
  await photos(page, 2);
  await expect.poll(() => keptPaths(page)).toContain('Kingfishers/move.jpg');
  await page.evaluate(async (slack) => {
    const root = await navigator.storage.getDirectory();
    const from = await root.getDirectoryHandle('Kingfishers');
    const original = await (await from.getFileHandle('move.jpg')).getFile();
    const wait = original.lastModified + slack + 100 - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    const to = await root.getDirectoryHandle('Moved', { create: true });
    const writable = await (await to.getFileHandle('move.jpg', { create: true })).createWritable();
    await writable.write(await original.arrayBuffer());
    await writable.close();
    await from.removeEntry('move.jpg');
    sessionStorage.setItem('test-folder', 'Moved');
  }, TIME_SLACK_MS);
  await page.reload();
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await projectCard(page).click();
  const card = page.getByTestId('v3-relink');
  await card.getByTestId('v3-relink-button').click();
  await card.getByRole('button', { name: 'Use this file Moved/move.jpg', exact: true }).click();
  const notice = page.getByTestId('v3-message');
  await expect(notice.filter({ hasText: 'Photo locations could not be saved.' })).toBeVisible();
  await expect(notice.filter({ hasText: 'Relinked: 1.' })).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem('relink-write-aborted'))).toBe('yes');
  await photos(page, 2);
  expect(await keptPaths(page)).not.toContain('Moved/move.jpg');

  await page.reload();
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await projectCard(page).click();
  await expect(card).toContainText('move.jpg');
  expect(errors).toEqual([]);
});
