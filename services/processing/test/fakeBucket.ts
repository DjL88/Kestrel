/**
 * A stand-in for a private GCS bucket, on this computer, for tests: `GcsBucketLike` over a Map, plus a small HTTP server
 * that honours the "signed" URLs it hands out (PUT for write, GET for read, an HMAC over action, key and expiry, and the
 * `x-goog-content-length-range` bound). Nothing leaves this computer.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { GcsBucketLike } from '../src/bucketStore';

export interface FakeBucket {
  bucket: GcsBucketLike;
  objects: Map<string, { bytes: Buffer; contentType: string }>;
  /** Every request the stand-in bucket received: method and key, never a body. */
  requests: { method: string; key: string }[];
  close(): Promise<void>;
}

export async function startFakeBucket(): Promise<FakeBucket> {
  const secret = randomBytes(16);
  const objects = new Map<string, { bytes: Buffer; contentType: string }>();
  const requests: { method: string; key: string }[] = [];
  const sign = (action: string, key: string, expires: number, range: string) => createHmac('sha256', secret).update(`${action}\n${key}\n${expires}\n${range}`).digest('hex');
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const key = decodeURIComponent(url.pathname.slice(1));
    requests.push({ method: req.method ?? '', key });
    const action = req.method === 'PUT' ? 'write' : 'read';
    const expires = Number(url.searchParams.get('expires'));
    const range = url.searchParams.get('range') ?? '';
    const given = Buffer.from(url.searchParams.get('sig') ?? '', 'hex');
    const wanted = Buffer.from(sign(action, key, expires, range), 'hex');
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted) || Date.now() > expires) { res.writeHead(403); res.end(); return; }
    if (req.method === 'PUT') {
      // A signature that names a size range must be used with exactly that range, as Cloud Storage requires.
      if (range && req.headers['x-goog-content-length-range'] !== range) { res.writeHead(400); res.end(); return; }
      const max = range ? Number(range.split(',')[1]) : Number.POSITIVE_INFINITY;
      const parts: Buffer[] = [];
      let total = 0;
      req.on('data', (chunk: Buffer) => { total += chunk.length; if (total <= max) parts.push(chunk); });
      req.on('end', () => {
        if (total > max) { res.writeHead(400); res.end(); return; }
        objects.set(key, { bytes: Buffer.concat(parts), contentType: String(req.headers['content-type'] ?? 'application/octet-stream') });
        res.writeHead(200); res.end();
      });
      return;
    }
    if (req.method === 'GET') {
      const object = objects.get(key);
      if (!object) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': object.contentType, 'content-length': object.bytes.length });
      res.end(object.bytes);
      return;
    }
    res.writeHead(405); res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const bucket: GcsBucketLike = {
    file(name: string) {
      return {
        async getSignedUrl(opts) {
          const range = opts.extensionHeaders?.['x-goog-content-length-range'] ?? '';
          const sig = sign(opts.action, name, opts.expires, opts.action === 'write' ? range : '');
          const query = new URLSearchParams({ expires: String(opts.expires), sig, ...(opts.action === 'write' ? { range } : {}) });
          return [`${base}/${encodeURIComponent(name)}?${query}`] as [string];
        },
        async exists() { return [objects.has(name)] as [boolean]; },
        async delete() { objects.delete(name); },
        async getMetadata() { return [{ size: objects.get(name)?.bytes.length ?? 0 }] as [{ size: number }]; },
        async download() { return [Buffer.from(objects.get(name)!.bytes)] as [Buffer]; },
        async save(data, opts) {
          if (opts.preconditionOpts.ifGenerationMatch === 0 && objects.has(name)) throw new Error('precondition failed');
          objects.set(name, { bytes: Buffer.from(data), contentType: opts.contentType });
        },
      };
    },
  };
  return { bucket, objects, requests, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}
