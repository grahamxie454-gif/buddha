import { loadConfig } from '../config.js';
import { MIGRATIONS_DIR } from '../db/paths.js';
import { migrate } from '../db/migrate.js';
import { createPool } from '../db/pool.js';

try {
  const config = loadConfig();
  const pool = createPool(config.DATABASE_URL);
  try {
    const { applied } = await migrate(pool, MIGRATIONS_DIR);
    console.log(applied.length ? `已套用：${applied.join(', ')}` : '沒有需要套用的遷移');
  } finally {
    await pool.end();
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
