import { announceSetup } from './api.js';
import { createApp } from './app.js';
import { config } from './config.js';
import { cleanup, migrate, pool } from './db.js';
import { closeStreams } from './live.js';

await migrate();
await cleanup();
setInterval(() => cleanup().catch((e) => console.error('Cleanup failed:', e.message)), 3600_000).unref();
await announceSetup();

const server = createApp().listen(config.port, () => console.log(`MCP Gateway: ${config.publicUrl} (port ${config.port})`));
for (const sig of ['SIGTERM', 'SIGINT'] as const)
  process.on(sig, () => { server.close(async () => { await pool.end(); process.exit(0); }); closeStreams(); setTimeout(() => process.exit(1), 10_000).unref(); });
