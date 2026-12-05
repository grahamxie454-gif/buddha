import { parseArgs } from 'node:util';
import { loadImportConfig } from '../config.js';
import { createPool } from '../db/pool.js';
import { formatErrors, formatReport } from './report.js';
import { importScripture } from './run.js';

const USAGE = `用法：node dist/cli/import.js --scripture <代號> [--dry-run]

  --scripture <代號>   要匯入的經典（對應 \${DATA_DIR}/<代號>/，例如 lamrim）
  --dry-run            只輸出報告，不改動資料庫
  -h, --help           顯示說明

需要環境變數 DATABASE_URL；DATA_DIR 預設 /data。`;

export interface Io {
  out: (s: string) => void;
  err: (s: string) => void;
}

/** 匯入指令本體；回傳結束代碼（0 成功，1 驗證／匯入失敗，2 用法或設定錯誤）。 */
export async function runImportCommand(
  argv: string[],
  env: Record<string, string | undefined>,
  io: Io,
): Promise<number> {
  let values: { scripture?: string; 'dry-run'?: boolean; help?: boolean };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        scripture: { type: 'string' },
        'dry-run': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
      allowPositionals: false,
    }));
  } catch (e) {
    io.err(`參數錯誤：${(e as Error).message}\n\n${USAGE}`);
    return 2;
  }
  if (values.help) {
    io.out(USAGE);
    return 0;
  }
  if (!values.scripture) {
    io.err(`請以 --scripture 指定經典代號。\n\n${USAGE}`);
    return 2;
  }

  if (!/^[a-z][a-z0-9-]*$/.test(values.scripture)) {
    io.err(
      `經典代號只能是小寫英文字母、數字與連字號（且以字母開頭）：${values.scripture.slice(0, 40)}`,
    );
    return 2;
  }

  let config;
  try {
    config = loadImportConfig(env);
  } catch (e) {
    io.err((e as Error).message);
    return 2;
  }

  const pool = createPool(config.DATABASE_URL);
  try {
    const outcome = await importScripture(pool, {
      dataDir: config.DATA_DIR,
      code: values.scripture,
      dryRun: values['dry-run'] ?? false,
    });
    if (!outcome.ok) {
      io.err(formatErrors(outcome.errors));
      if (outcome.warnings.length > 0)
        io.err(`\n警告：\n${outcome.warnings.map((w) => `  - ${w}`).join('\n')}`);
      return 1;
    }
    io.out(formatReport(outcome.report));
    return 0;
  } catch (e) {
    io.err(`匯入失敗，資料庫未變動：${e instanceof Error ? e.message : String(e)}`);
    return 1;
  } finally {
    await pool.end();
  }
}
