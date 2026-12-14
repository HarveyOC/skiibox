import { buildApp } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const { server, scheduler } = await buildApp(config);
await server.listen({ port: config.port, host: '0.0.0.0' });
scheduler.start(config.topUpIntervalMs);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void server.close().then(() => process.exit(0));
  });
}
