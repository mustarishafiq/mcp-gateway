import { lookup as dnsLookup } from 'node:dns';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { Agent, ProxyAgent, fetch, type Dispatcher } from 'undici';
import { config } from './config.js';
import { UserError } from './errors.js';

/** Hanya alamat internet awam dibenarkan; halang loopback, LAN, link-local (metadata cloud) dan lain-lain. */
export function isPublicAddress(ip: string): boolean {
  try { return ipaddr.process(ip).range() === 'unicast'; } catch { return false; }
}

const bare = (hostname: string) => hostname.replace(/^\[|\]$/g, '').toLowerCase();
const blocked = (host: string) =>
  new UserError(`Hos "${host}" ialah alamat dalaman dan disekat. Jika memang perlu, tambah dalam ALLOWED_PRIVATE_HOSTS pada server.`);

// Semakan dibuat semasa sambungan dibuka, jadi DNS yang bertukar selepas semakan (rebinding) tak dapat lepas.
const guardedAgent = new Agent({
  connect: {
    lookup(hostname, options, cb: any) {
      dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
        if (err) return cb(err);
        const allowed = config.privateHosts.has(hostname.toLowerCase())
          ? addresses : addresses.filter((a) => isPublicAddress(a.address));
        if (!allowed.length) return cb(blocked(hostname));
        if (options.all) cb(null, allowed);
        else cb(null, allowed[0]!.address, allowed[0]!.family);
      });
    },
  },
});
const dispatcher: Dispatcher = config.outboundProxy ? new ProxyAgent(config.outboundProxy) : guardedAgent;

export function checkUrl(raw: string): URL {
  let url: URL;
  try { url = new URL(raw); } catch { throw new UserError('URL tidak sah. Contoh: https://api.contoh.com/v1'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new UserError('URL mesti bermula dengan https:// atau http://');
  if (url.username || url.password) throw new UserError('Jangan letak kata laluan dalam URL. Guna bahagian Pengesahan.');
  const host = bare(url.hostname);
  if (!config.privateHosts.has(host) && ((isIP(host) && !isPublicAddress(host)) || host === 'localhost' || host.endsWith('.localhost')))
    throw blocked(host);
  return url;
}

export interface OutboundResponse { status: number; contentType: string; body: Buffer; truncated: boolean }

export async function outbound(
  target: URL,
  init: { method?: string; headers?: Record<string, string>; body?: string },
  maxBytes: number,
): Promise<OutboundResponse> {
  const method = init.method ?? 'GET';
  const signal = AbortSignal.timeout(config.requestTimeoutMs);
  let url = checkUrl(target.href);
  try {
    for (let hop = 0; ; hop++) {
      const res = await fetch(url, { ...init, method, redirect: 'manual', dispatcher, signal });
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && res.status !== 304 && location) {
        await res.body?.cancel();
        const next = checkUrl(new URL(location, url).href);
        // Kredential tak boleh ikut ke hos lain, dan permintaan yang mengubah data tak boleh diulang.
        if (next.origin !== url.origin) throw new UserError(`API mengalihkan permintaan ke ${next.origin}. Guna URL akhir itu sebagai URL asas.`);
        if (method !== 'GET' || hop >= 3) throw new UserError('API mengalihkan permintaan ke alamat lain. Semak path endpoint (contohnya "/" di hujung).');
        url = next;
        continue;
      }
      const chunks: Buffer[] = [];
      let size = 0, truncated = false;
      for await (const chunk of res.body ?? []) {
        const b = Buffer.from(chunk as Uint8Array);
        if (size + b.length > maxBytes) { chunks.push(b.subarray(0, maxBytes - size)); truncated = true; break; }
        chunks.push(b); size += b.length;
      }
      return { status: res.status, contentType: res.headers.get('content-type') ?? '', body: Buffer.concat(chunks), truncated };
    }
  } catch (e: any) {
    if (e instanceof UserError) throw e;
    if (e?.cause instanceof UserError) throw e.cause;
    if (e?.name === 'TimeoutError') throw new UserError(`API tidak menjawab dalam ${config.requestTimeoutMs / 1000} saat.`, 504);
    const code = e?.cause?.code ?? e?.code;
    throw new UserError(`Tidak dapat menghubungi ${url.host}${code ? ` (${code})` : ''}.`, 502);
  }
}
