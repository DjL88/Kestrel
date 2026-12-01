/**
 * Keeps large downloaded files (models) on this device. Cache Storage is used where the browser offers it. Browsers switch
 * it off on plain http, which is how a phone reaches a development copy over the local network, so a small IndexedDB
 * store is the fallback. Either way a file is kept as a Blob, so it is never copied into memory just to be stored.
 *
 * A large file (BioCLIP 2's 608 MB image half) is streamed straight into Cache Storage instead (putModelStream): Chromium,
 * and so the Windows desktop app's WebView2, refuses to store one in-memory Blob of that size ("Unexpected internal
 * error" from Cache, "InvalidBlob" from IndexedDB, measured 30 Nov 2026), while a streamed response of the same size is
 * kept and read back. The stream is written under a temporary key and kept under its real key only once the caller's
 * check (size and SHA-256) passes, so a damaged download is never left where a reader would find it.
 */
const DB = 'kestrel-models';
const STORE = 'files';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Storage is not available.'));
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error('The file could not be stored.'));
    });
  } finally { db.close(); }
}

const hasCaches = () => typeof caches !== 'undefined';

export async function putModel(cacheName: string, key: string, blob: Blob): Promise<void> {
  if (hasCaches()) {
    try { await (await caches.open(cacheName)).put(key, new Response(blob, { headers: { 'content-type': 'application/octet-stream' } })); return; } catch { /* Fall back to the other store. */ }
  }
  await withStore('readwrite', (store) => store.put(blob, `${cacheName}|${key}`));
}

/**
 * Stream a file into Cache Storage; keep it under `key` only when `accept()` says yes after the last byte. False when
 * Cache Storage is not offered here (the caller then stores a Blob with putModel). Throws when storing fails or the
 * file is not accepted; nothing is left behind either way.
 */
export async function putModelStream(cacheName: string, key: string, body: ReadableStream<Uint8Array>, accept: () => boolean): Promise<boolean> {
  if (!hasCaches()) return false;
  const cache = await caches.open(cacheName);
  // A different path, not a suffix: keys hold a '#', and Cache Storage ignores everything after it.
  const partial = `partial/${key}`;
  try {
    await cache.put(partial, new Response(body, { headers: { 'content-type': 'application/octet-stream' } }));
    if (!accept()) throw new Error('The file did not pass its check.');
    const kept = await cache.match(partial);
    if (!kept) throw new Error('The file could not be stored.');
    await cache.put(key, kept);
    return true;
  } finally {
    await cache.delete(partial).catch(() => false);
  }
}

export async function getModel(cacheName: string, key: string): Promise<Blob | undefined> {
  if (hasCaches()) {
    try { const hit = await (await caches.open(cacheName)).match(key); if (hit) return await hit.blob(); } catch { /* Try the other store. */ }
  }
  try { return (await withStore('readonly', (store) => store.get(`${cacheName}|${key}`))) as Blob | undefined; } catch { return undefined; }
}

export async function hasModel(cacheName: string, key: string): Promise<boolean> {
  if (hasCaches()) {
    try { if (await (await caches.open(cacheName)).match(key)) return true; } catch { /* Try the other store. */ }
  }
  try { return (await withStore('readonly', (store) => store.count(`${cacheName}|${key}`))) > 0; } catch { return false; }
}

export async function removeModel(cacheName: string, key: string): Promise<void> {
  if (hasCaches()) { try { await (await caches.open(cacheName)).delete(key); } catch { /* Nothing stored there. */ } }
  try { await withStore('readwrite', (store) => store.delete(`${cacheName}|${key}`)); } catch { /* Nothing stored there. */ }
}
