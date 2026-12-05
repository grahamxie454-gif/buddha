import { buildApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { MIGRATIONS_DIR } from './db/paths.js';
import { migrate } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { setOwner } from './services/users.js';

async function main() {
  const config = loadConfig();
  const pool = createPool(config.DATABASE_URL);
  try {
    const { applied } = await migrate(pool, MIGRATIONS_DIR);
    if (applied.length) console.log(`已套用遷移：${applied.join(', ')}`);
    if (config.OWNER_EMAIL) {
      const { changed, user } = await setOwner(pool, config.OWNER_EMAIL, 'system:startup');
      if (changed) console.log(`已將 ${user.email} 設為站主（OWNER_EMAIL）`);
    } else {
      console.warn('未設定 OWNER_EMAIL：沒有站主，後台無人可進入。請設定後重啟。');
    }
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
