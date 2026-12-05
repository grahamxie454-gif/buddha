import { readFileSync, writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importScripture } from '../../src/importer/run.js';
import { createTestDatabase, type TestDatabase } from '../helpers/db.js';
import { FIXTURE_DIR, copyScripture } from '../helpers/importer.js';

/**
 * ADR 0045：重新匯入不得讓班長設定的本週研討範圍默默指到另一句。
 * 句序號 n 在新資料中還存在、但已經是另一句（例如前面多了一句）時，匯入整筆回滾並指出班級。
 */
const SENTENCES = ['天地玄黃。', '宇宙洪荒。', '日月盈昃。', '辰宿列張。'];
const yuanwen = (sentences: string[]) =>
  `<p class="no-indent"><span class="pg">〔P.1〕</span>${sentences.join('')}</p>`;

let db: TestDatabase;
const src = copyScripture(FIXTURE_DIR, 'mini');
const q = <T extends Record<string, unknown> = Record<string, unknown>>(
  sql: string,
  p: unknown[] = [],
) => db.pool.query<T>(sql, p).then((r) => r.rows);

function setSegment(sentences: string[]) {
  const file = src.path('segments', '1.1.json');
  const j = JSON.parse(readFileSync(file, 'utf8'));
  j.yuanwen.html = yuanwen(sentences);
  writeFileSync(file, JSON.stringify(j));
}
const reimport = () => importScripture(db.pool, { dataDir: src.dataDir, code: 'mini' });
const snapshot = async () =>
  JSON.stringify([
    await q('SELECT * FROM segment_sentences ORDER BY segment_id, n'),
    await q('SELECT * FROM weekly_study ORDER BY class_id'),
    await q('SELECT id, html FROM segment_layer_content ORDER BY id'),
  ]);

beforeAll(async () => {
  db = await createTestDatabase();
  setSegment(SENTENCES);
  const first = await reimport();
  if (!first.ok) throw new Error(first.errors.join('\n'));
  await q(`INSERT INTO users (email, display_name) VALUES ('l@example.com', '班長')`);
  await q(`INSERT INTO classes (name) VALUES ('甲班')`);
  // 起點＝第 2 句（宇宙洪荒），終點＝第 3 句（日月盈昃）
  await q(
    `INSERT INTO weekly_study (class_id, scripture_id, segment_id, start_n, end_segment_id, end_n, set_by)
     SELECT c.id, g.scripture_id, g.id, 2, g.id, 3, u.id
       FROM classes c, segments g, users u WHERE g.seg_id = '1.1' AND u.email = 'l@example.com'`,
  );
});
afterAll(async () => {
  src.cleanup();
  await db.drop();
});

describe('重新匯入與本週研討範圍的端點', () => {
  it('前提：匯入後句子與句首都在資料庫裡', async () => {
    const rows = await q<{ n: number; excerpt: string }>(
      `SELECT ss.n, ss.excerpt FROM segment_sentences ss JOIN segments g ON g.id = ss.segment_id
        WHERE g.seg_id = '1.1' ORDER BY ss.n`,
    );
    expect(rows.map((r) => r.excerpt)).toEqual(SENTENCES);
  });

  it('資料沒變：重新匯入成功，範圍不動', async () => {
    const before = await snapshot();
    const r = await reimport();
    expect(r.ok).toBe(true);
    expect(await snapshot()).toBe(before);
  });

  it('只在端點之後多一句：句序號仍指同一句，匯入成功', async () => {
    setSegment([...SENTENCES, '金生麗水。']);
    const r = await reimport();
    expect(r.ok).toBe(true);
    const [w] = await q<{ start_n: number; end_n: number }>('SELECT * FROM weekly_study');
    expect([w!.start_n, w!.end_n]).toEqual([2, 3]);
    setSegment(SENTENCES);
    expect((await reimport()).ok).toBe(true);
  });

  it('前面多了一句：句序號位移（第 2 句變成另一句）→ 匯入被拒絕、指出班級與新舊句首，資料庫完全沒變', async () => {
    const before = await snapshot();
    setSegment(['寒來暑往。', ...SENTENCES]);
    const r = await reimport();
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const msg = r.errors.join('\n');
    expect(msg).toContain('甲班');
    expect(msg).toContain('起點');
    expect(msg).toContain('宇宙洪荒'); // 原本的句子
    expect(msg).toContain('天地玄黃'); // 位移後第 2 句變成這一句
    expect(msg).toMatch(/先到後台清除.*匯入完成後再重新設定/s);
    expect(await snapshot()).toBe(before); // 整筆回滾：句子、範圍、原文都沒動
    // 清除該班的範圍後就可以匯入，匯入後再重新設定
    await q('DELETE FROM weekly_study');
    expect((await reimport()).ok).toBe(true);
    const rows = await q<{ n: number; excerpt: string }>(
      `SELECT ss.n, ss.excerpt FROM segment_sentences ss JOIN segments g ON g.id = ss.segment_id
        WHERE g.seg_id = '1.1' ORDER BY ss.n`,
    );
    expect(rows[0]!.excerpt).toBe('寒來暑往。');
  });
});
