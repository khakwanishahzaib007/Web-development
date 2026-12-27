import { openAsBlob } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { AwsClient } from 'aws4fetch';

const PREFIX = 'clinicos/';

/**
 * Copies of backups in any S3-compatible storage. Files are already encrypted
 * and checked before they get here. Nothing is ever deleted from here: give
 * the key no delete permission, and let the bucket expire old files itself, so
 * whoever breaks into the server cannot destroy the backups too.
 */
export function createOffsite({ endpoint, bucket, region, accessKeyId, secretAccessKey }) {
  const client = new AwsClient({ accessKeyId, secretAccessKey, region, service: 's3', retries: 2 });
  const base = `${endpoint.replace(/\/+$/, '')}/${encodeURIComponent(bucket)}`;
  const request = async (what, url, init = {}) => {
    const res = await client.fetch(url, { ...init, signal: AbortSignal.timeout(10 * 60_000) });
    if (!res.ok) throw new Error(`Backup storage refused to ${what}: HTTP ${res.status} ${/<Code>([^<]+)/.exec(await res.text())?.[1] ?? ''}`.trim());
    return res;
  };
  return {
    async list() {
      const text = await (await request('list files', `${base}?list-type=2&prefix=${encodeURIComponent(PREFIX)}`)).text();
      return [...text.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1].slice(PREFIX.length)).sort();
    },
    async upload(file) {
      await request('store a file', `${base}/${PREFIX}${basename(file)}`, { method: 'PUT', body: await openAsBlob(file) });
    },
    async download(name, target) {
      const res = await request('return a file', `${base}/${PREFIX}${encodeURIComponent(name)}`);
      await writeFile(target, res.body, { mode: 0o600 });
    },
  };
}
