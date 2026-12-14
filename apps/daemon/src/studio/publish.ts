// Publish the review sheet to a user-supplied object-storage presigned PUT.
// Reuses the daemon's SSRF guards so a destination cannot reach a private
// network: the URL is checked up front and the socket's DNS lookup is pinned.
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Agent, request } from 'undici';
import {
  assertSafePublicUrl,
  createValidatingLookup,
  isPrivateAddress,
} from '../plugins/plugin-asset-cache.js';

const TIMEOUT_MS = 30_000;

async function checkedTarget(raw: string): Promise<URL> {
  const url = assertSafePublicUrl(raw);
  if (url.protocol !== 'https:') throw new Error('destination must use https');
  if (url.port && url.port !== '443') throw new Error('destination must use the default https port');
  const host = url.hostname.replace(/^\[|\]$/gu, '');
  const addresses = isIP(host) ? [host] : (await dnsLookup(host, { all: true })).map((row) => row.address);
  if (addresses.length === 0 || addresses.some((address) => isPrivateAddress(address))) {
    throw new Error('destination host must be public');
  }
  return url;
}

export async function publishReviewHtml(destination: string, html: string): Promise<string> {
  const url = await checkedTarget(destination);
  const agent = new Agent({
    connect: { lookup: createValidatingLookup() as never, timeout: TIMEOUT_MS },
  });
  try {
    const response = await request(url, {
      method: 'PUT',
      body: html,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'content-length': String(Buffer.byteLength(html)),
        'cache-control': 'no-store',
      },
      dispatcher: agent,
      headersTimeout: TIMEOUT_MS,
      bodyTimeout: TIMEOUT_MS,
    });
    await response.body.dump();
    if (response.statusCode >= 300 && response.statusCode < 400) {
      throw new Error('upload failed: redirect rejected');
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error(`upload failed with status ${response.statusCode}`);
    }
    return `${url.origin}${url.pathname}`;
  } finally {
    await agent.close().catch(() => {});
  }
}
