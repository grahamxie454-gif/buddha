import type pg from 'pg';
import { buildPlan } from './plan.js';
import { readScripture } from './reader.js';
import { layerCoverage, type ImportReport } from './report.js';
import { ImportBlockedError, ImportWeeklyRangeError, upsertPlan } from './upsert.js';
import { validate } from './validate.js';

export type ImportOutcome =
  { ok: true; report: ImportReport } | { ok: false; errors: string[]; warnings: string[] };

/**
 * 匯入一部經典：讀取 → 驗證 → 單一交易 upsert。
 * 驗證有任何錯誤、或交易中出錯（含被引用的段不可刪除），都不會改動資料庫。
 * dryRun：照常執行全部步驟，最後回滾。
 */
export async function importScripture(
  pool: pg.Pool,
  opts: { dataDir: string; code: string; dryRun?: boolean },
): Promise<ImportOutcome> {
  const dryRun = opts.dryRun ?? false;
  const read = await readScripture(opts.dataDir, opts.code);
  const { errors, warnings } = validate(read);
  if (errors.length > 0 || !read.data) return { ok: false, errors, warnings };

  const plan = buildPlan(read.data);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await upsertPlan(client, plan);
    const report: ImportReport = {
      code: plan.scripture.code,
      dryRun,
      tables: result.tables,
      coverage: layerCoverage(plan),
      sync: plan.sync,
      lecture: plan.lecture,
      quoteLayers: plan.quoteLayers,
      pageLines: plan.pageLines,
      warnings,
    };
    if (!dryRun) {
      await client.query('UPDATE scriptures SET imported_at = now() WHERE id = $1', [
        result.scriptureId,
      ]);
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, action, target_type, target_id, detail)
         VALUES (NULL, $1, 'import.run', 'scripture', $2, $3)`,
        [
          '系統（匯入程式）',
          plan.scripture.code,
          {
            tables: report.tables,
            coverage: report.coverage,
            sync: plan.sync,
            lecture: plan.lecture,
            quoteLayers: plan.quoteLayers,
            pageLines: plan.pageLines,
            warnings,
          },
        ],
      );
    }
    await client.query(dryRun ? 'ROLLBACK' : 'COMMIT');
    return { ok: true, report };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err instanceof ImportBlockedError || err instanceof ImportWeeklyRangeError) {
      return { ok: false, errors: [err.message], warnings };
    }
    throw err;
  } finally {
    client.release();
  }
}
