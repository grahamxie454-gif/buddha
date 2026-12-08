import type pg from 'pg';
import { applyArrangements, type Arrangement } from './arrange.js';
import { buildPlan } from './plan.js';
import { readScripture } from './reader.js';
import { layerCoverage, type ImportReport } from './report.js';
import { ImportBlockedError, ImportWeeklyRangeError, upsertPlan } from './upsert.js';
import { validate } from './validate.js';
import { prepareOutlineTransfers, OutlineTransferError } from './outlineTransfers.js';

/** 資料庫裡這部經典的講次排列（站主調整的）。 */
export async function loadArrangements(
  pool: Pick<pg.Pool, 'query'>,
  code: string,
): Promise<Arrangement[]> {
  const { rows } = await pool.query<{ seg_id: string; layer_code: string; items: unknown }>(
    `SELECT a.seg_id, a.layer_code, a.items
       FROM layer_arrangements a JOIN scriptures s ON s.id = a.scripture_id
      WHERE s.code = $1 ORDER BY a.seg_id, a.layer_code`,
    [code],
  );
  return rows.map((r) => ({
    segId: r.seg_id,
    layerCode: r.layer_code,
    items: (Array.isArray(r.items) ? r.items : []).filter(
      (x): x is { work: string; volume: number } =>
        typeof x === 'object' &&
        x !== null &&
        typeof (x as { work?: unknown }).work === 'string' &&
        typeof (x as { volume?: unknown }).volume === 'number',
    ),
  }));
}

export type ImportOutcome =
  { ok: true; report: ImportReport } | { ok: false; errors: string[]; warnings: string[] };

/**
 * 匯入一部經典：讀取 → 驗證 → 單一交易 upsert。
 * 驗證有任何錯誤、或交易中出錯（含被引用的段不可刪除），都不會改動資料庫。
 * dryRun：照常執行全部步驟，最後回滾。
 */
export async function importScripture(
  pool: Pick<pg.Pool, 'connect' | 'query'>,
  opts: { dataDir: string; code: string; dryRun?: boolean; arrangements?: Arrangement[] },
): Promise<ImportOutcome> {
  const dryRun = opts.dryRun ?? false;
  const read = await readScripture(opts.dataDir, opts.code);
  const { errors, warnings } = validate(read);
  if (errors.length > 0 || !read.data) return { ok: false, errors, warnings };

  // 站主在後台調整的講次歸段與排序（ADR 0063）：重新匯入也要套用
  const arranged = applyArrangements(
    read.data,
    opts.arrangements ?? (await loadArrangements(pool, opts.code)),
  );
  warnings.push(...arranged.warnings);
  const plan = buildPlan(arranged.data);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const transfers = await prepareOutlineTransfers(client, plan);
    const result = await upsertPlan(client, plan);
    await transfers.apply();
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
      outlineTransfers: transfers.stats,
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
            outlineTransfers: transfers.stats,
            warnings,
          },
        ],
      );
    }
    await client.query(dryRun ? 'ROLLBACK' : 'COMMIT');
    return { ok: true, report };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (
      err instanceof ImportBlockedError ||
      err instanceof ImportWeeklyRangeError ||
      err instanceof OutlineTransferError
    ) {
      return { ok: false, errors: [err.message], warnings };
    }
    throw err;
  } finally {
    client.release();
  }
}
