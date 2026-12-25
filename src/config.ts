function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Pemboleh ubah persekitaran ${name} belum ditetapkan. Rujuk .env.example.`);
  return v;
}

const list = (v?: string) => (v ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

const key = Buffer.from(required('ENCRYPTION_KEY'), 'base64');
if (key.length !== 32) throw new Error('ENCRYPTION_KEY mesti 32 bait dalam base64. Jana dengan: openssl rand -base64 32');

const publicUrl = new URL(required('PUBLIC_URL'));
const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(publicUrl.hostname);
if (publicUrl.protocol !== 'https:' && !loopback) throw new Error('PUBLIC_URL mesti guna https://');

export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: required('DATABASE_URL'),
  publicUrl: publicUrl.origin,
  secureCookies: publicUrl.protocol === 'https:',
  encryptionKey: key,
  /** Hos dalaman yang admin server benarkan secara jelas, contohnya "erp.local,10.0.0.5". */
  privateHosts: new Set(list(process.env.ALLOWED_PRIVATE_HOSTS)),
  /** Proxy keluar pilihan. Bila digunakan, resolusi DNS dibuat oleh proxy itu. */
  outboundProxy: process.env.OUTBOUND_PROXY || undefined,
  /** Bilangan reverse proxy di hadapan gateway; perlu untuk dapat IP sebenar. */
  trustProxy: Number(process.env.TRUST_PROXY ?? 0),
  requestTimeoutMs: Number(process.env.REQUEST_TIMEOUT_MS ?? 30_000),
  maxResultChars: Number(process.env.MAX_RESULT_CHARS ?? 60_000),
  logRetentionDays: Number(process.env.LOG_RETENTION_DAYS ?? 90),
};
