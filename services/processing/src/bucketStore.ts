/**
 * Two-step uploads through a private Cloud Storage bucket, for a deployment. With the in-memory store (uploads.ts) the
 * app PUTs the original to the service itself, so on Cloud Run the PUT still meets the 32 MiB HTTP/1 request limit and
 * the upload lives in one instance's memory, where a job sent to another instance cannot find it. With this store the
 * service hands out the bucket's own short-lived V4 signed URLs: the RAW goes straight to the bucket and never through
 * the service's request body, the result comes back the same way, and any instance can run the job.
 *
 * Signs the same way as the control plane's merged GCS adapters (#919, services/control-plane/src/gcsAdapters.ts): V4,
 * as the service's own account, through the same structural bucket type, so tests use a stand-in and nothing imports
 * @google-cloud/storage unless a bucket is configured. The PUT is not bound with `x-goog-content-length-range`, because
 * the app sends only the address; the size is checked here before the object is read, and anything larger is deleted.
 *
 * Object layout: uploads/<id> (the original; deleted as soon as it has been read, or could not be) and results/<id> (the
 * new file). The bucket's one-day lifecycle rule (infra/gcp/inflight-processing.tf) removes anything left. No file name
 * is ever used.
 */
import type { GcsBucketLike } from '../../control-plane/src/gcsAdapters';

export type { GcsBucketLike };

export interface BucketStore {
  signPut(key: string, expiresAt: number): Promise<string>;
  signGet(key: string, expiresAt: number): Promise<string>;
  /** The object's bytes, or null when it is missing. Throws `TooLargeUpload`, without downloading, above `maxBytes`. */
  read(key: string, maxBytes: number): Promise<Uint8Array | null>;
  write(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export class TooLargeUpload extends Error {}

export const uploadObject = (id: string) => `uploads/${id}`;
export const resultObject = (id: string) => `results/${id}`;

/** The real bucket, loaded on demand so local runs and tests never need the Google package. */
export async function openGcsBucket(name: string): Promise<GcsBucketLike> {
  const moduleName = '@google-cloud/storage';
  const { Storage } = (await import(moduleName)) as { Storage: new () => { bucket(n: string): GcsBucketLike } };
  return new Storage().bucket(name);
}

export class GcsBucketStore implements BucketStore {
  constructor(private readonly bucket: GcsBucketLike) {}

  async signPut(key: string, expiresAt: number) {
    return (await this.bucket.file(key).getSignedUrl({ version: 'v4', action: 'write', expires: expiresAt }))[0];
  }

  async signGet(key: string, expiresAt: number) {
    return (await this.bucket.file(key).getSignedUrl({ version: 'v4', action: 'read', expires: expiresAt }))[0];
  }

  async read(key: string, maxBytes: number): Promise<Uint8Array | null> {
    const file = this.bucket.file(key);
    if (!(await file.exists())[0]) return null;
    const [meta] = await file.getMetadata!();
    if (!(Number(meta.size) <= maxBytes)) throw new TooLargeUpload('too large');
    const [bytes] = await file.download!();
    if (bytes.byteLength > maxBytes) throw new TooLargeUpload('too large');
    // One buffer of its own, so it can go to a worker thread without a copy.
    const own = new Uint8Array(new ArrayBuffer(bytes.byteLength));
    own.set(bytes);
    return own;
  }

  async write(key: string, bytes: Uint8Array, contentType: string) {
    // Write once: a result never replaces another object.
    await this.bucket.file(key).save!(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), {
      contentType, resumable: false, metadata: { metadata: {} }, preconditionOpts: { ifGenerationMatch: 0 },
    });
  }

  async delete(key: string) { await this.bucket.file(key).delete({ ignoreNotFound: true }); }
}
