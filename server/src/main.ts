import { buildApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { MIGRATIONS_DIR } from './db/paths.js';
import { migrate } from './db/migrate.js';
import { createPool } from './db/pool.js';

async function main() {
  const config = loadConfig();
  const pool = createPool(config.DATABASE_URL);
  try {
    const { applied } = await migrate(pool, MIGRATIONS_DIR);
    if (applied.length) console.log(`已套用遷移：${applied.join(', ')}`);
    const app = await buildApp({ config, pool });

    let closing = false;
    const shutdown = async (signal: string) => {
      if (closing) return;
      closing = true;
      app.log.info(`收到 ${signal}，關閉中`);
      await app.close();
      await pool.end();
      process.exit(0);
    };
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
    process.on('SIGINT', () => void shutdown('SIGINT'));

    await app.listen({ host: config.HOST, port: config.PORT });
  } catch (err) {
    await pool.end().catch(() => {});
    throw err;
  }
}

main().catch((err) => {
  console.error(err instanceof ConfigError ? err.message : err);
  process.exit(1);
});
