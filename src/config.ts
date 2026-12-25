function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Environment variable ${name} is not set. See .env.example.`);
  return v;
}

const list = (v?: string) => (v ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

const key = Buffer.from(required('ENCRYPTION_KEY'), 'base64');
if (key.length !== 32) throw new Error('ENCRYPTION_KEY must be 32 bytes in base64. Generate one with: openssl rand -base64 32');

const publicUrl = new URL(required('PUBLIC_URL'));
const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(publicUrl.hostname);
if (publicUrl.protocol !== 'https:' && !loopback) throw new Error('PUBLIC_URL must use https://');

export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: required('DATABASE_URL'),
  publicUrl: publicUrl.origin,
  secureCookies: publicUrl.protocol === 'https:',
  encryptionKey: key,
  /** Internal hosts the server admin explicitly allows, e.g. "erp.local,10.0.0.5". */
  privateHosts: new Set(list(process.env.ALLOWED_PRIVATE_HOSTS)),
  /** Optional outbound proxy. When set, that proxy resolves DNS. */
  outboundProxy: process.env.OUTBOUND_PROXY || undefined,
  /** Number of reverse proxies in front of the gateway; needed to see real client IPs. */
  trustProxy: Number(process.env.TRUST_PROXY ?? 0),
  requestTimeoutMs: Number(process.env.REQUEST_TIMEOUT_MS ?? 30_000),
  maxResultChars: Number(process.env.MAX_RESULT_CHARS ?? 60_000),
  logRetentionDays: Number(process.env.LOG_RETENTION_DAYS ?? 90),
};
