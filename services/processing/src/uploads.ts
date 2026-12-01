/**
 * Two-step uploads for originals larger than one request may carry (Cloud Run: 32 MiB per HTTP/1 request; RAW files
 * are often 25-60 MB), and results larger than one answer may carry (a 45 MP 16-bit TIFF is about 270 MB).
 *
 * The contract is a storage bucket's signed URLs: the service hands out a short-lived address whose expiry and
 * signature are in the address itself (HMAC-SHA256 with a per-process secret here; a V4 signed URL from Cloud Storage
 * in a deployment), the app PUTs or GETs exactly that address, and nothing else can. The bearer token never rides in
 * an address.
 *
 * `MemoryBlobStore` keeps bytes in this process's memory under a budget: nothing is written to disk, and every blob
 * goes when its job is answered, when its result is fetched, or when it expires, whichever is first. It suits a service
 * on one computer. On Cloud Run the uploads go through a private bucket instead (bucketStore.ts, set with
 * INFLIGHT_PROCESSING_BUCKET): the PUT itself would otherwise meet the 32 MiB request limit, and one instance's memory
 * is not shared with the next. No bucket exists until the owner applies infra/gcp/inflight-processing.tf.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { SignedAddress } from '../../../src/core/processingWire';

export const UPLOAD_TTL_MS = 15 * 60_000;
export const RESULT_TTL_MS = 10 * 60_000;

export interface BlobStore {
  /** Reserve room for a blob of at most `bytes`; false when the store is full. */
  reserve(key: string, bytes: number, expiresAt: number): boolean;
  put(key: string, bytes: Uint8Array): boolean;
  /** The blob, or null when it is missing, unfinished or expired. */
  take(key: string): Uint8Array | null;
  remove(key: string): void;
  /** Drops everything past its expiry. Returns how many went. */
  sweep(now: number): number;
  readonly heldBytes: number;
}

interface Held { limit: number; bytes: Uint8Array | null; expiresAt: number }

export class MemoryBlobStore implements BlobStore {
  private readonly blobs = new Map<string, Held>();
  constructor(private readonly budgetBytes: number, private readonly now: () => number = Date.now) {}

  get heldBytes() { let total = 0; for (const blob of this.blobs.values()) total += blob.limit; return total; }

  reserve(key: string, bytes: number, expiresAt: number) {
    this.sweep(this.now());
    if (this.blobs.has(key) || !(bytes > 0) || this.heldBytes + bytes > this.budgetBytes) return false;
    this.blobs.set(key, { limit: bytes, bytes: null, expiresAt });
    return true;
  }

  put(key: string, bytes: Uint8Array) {
    const held = this.blobs.get(key);
    if (!held || held.bytes || held.expiresAt <= this.now() || bytes.byteLength > held.limit) return false;
    held.bytes = bytes;
    held.limit = bytes.byteLength;
    return true;
  }

  /** Whether an upload slot exists, is unfilled and accepts `bytes`. */
  accepts(key: string, bytes: number) {
    const held = this.blobs.get(key);
    return !!held && !held.bytes && held.expiresAt > this.now() && bytes <= held.limit;
  }

  limitOf(key: string) { return this.blobs.get(key)?.limit ?? 0; }

  take(key: string) {
    const held = this.blobs.get(key);
    if (!held?.bytes || held.expiresAt <= this.now()) return null;
    return held.bytes;
  }

  remove(key: string) { this.blobs.delete(key); }

  sweep(now: number) {
    let gone = 0;
    for (const [key, held] of this.blobs) if (held.expiresAt <= now) { this.blobs.delete(key); gone += 1; }
    return gone;
  }
}

/** Signs and checks the addresses the service hands out. The secret is new each time the service starts. */
export class AddressSigner {
  private readonly secret: Buffer;
  constructor(secret?: Buffer) { this.secret = secret ?? randomBytes(32); }

  private mac(method: string, key: string, expiresAt: number) {
    return createHmac('sha256', this.secret).update(`${method}\n${key}\n${expiresAt}`).digest('base64url');
  }

  address(base: string, method: 'PUT' | 'GET', key: string, expiresAt: number): SignedAddress {
    const url = `${base}/v1/blobs/${encodeURIComponent(key)}?expires=${expiresAt}&signature=${this.mac(method, key, expiresAt)}`;
    return { url, method, expiresAt };
  }

  /** The blob key an address names, when its signature is right for this method and it has not expired; else null. */
  check(method: string, path: string, query: URLSearchParams, now: number): string | null {
    const match = /^\/v1\/blobs\/([A-Za-z0-9_%-]{1,200})$/.exec(path);
    if (!match) return null;
    const key = decodeURIComponent(match[1]);
    const expiresAt = Number(query.get('expires'));
    const signature = query.get('signature') ?? '';
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return null;
    const want = Buffer.from(this.mac(method, key, expiresAt));
    const got = Buffer.from(signature);
    return want.length === got.length && timingSafeEqual(want, got) ? key : null;
  }
}

export const newId = () => randomBytes(18).toString('base64url');
