import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importScripture } from '../../src/importer/run.js';
import { readScripture } from '../../src/importer/reader.js';
import { markLectureHeadings, MOVED_HEADING_N_START } from '../../src/services/lectureHeadings.js';
import { setLectureOverride, loadOverrides, reportLecture } from '../../src/services/lectureFix.js';
import { createTestDatabase, type TestDatabase } from '../helpers/db.js';
import { loadLectureTracks, loadContent } from '../../src/db/queries/books.js';
import {
  copyScripture,
  FIXTURE_DIR,
  REAL_DATA_DIR,
  REPO_ROOT,
  contentFingerprint,
} from '../helpers/importer.js';

describe('今初之前的科判引導段', () => {
  it('跨五講的人工範圍保留全部中間講次，目的段既有講次順序不變；再次匯入維持一致', async () => {
    const files = copyScripture(FIXTURE_DIR, 'mini');
    const db = await createTestDatabase();
    try {
      const donor = files.readJson('segments', '1.1.json'),
        target = files.readJson('segments', '1.2.json');
      donor.yuanwen.html =
        '<p>甲乙丙丁。</p><p><span class="scripture-outline">跨講科判。</span></p>';
      donor.jiangji = Array.from({ length: 5 }, (_, i) => ({
        ...donor.jiangji[0],
        title: `範圍講記${i}`,
        source: { ...donor.jiangji[0].source, volume: i + 1 },
        html: '<p>解說。<span class="tc" data-t="10"></span></p><p>續文。</p>',
      }));
      target.yuanwen.html = '<p><span class="scripture-outline">今初</span></p><p>戊己庚辛。</p>';
      target.jiangji = [donor.jiangji[2]];
      files.writeJson('segments/1.1.json', donor);
      files.writeJson('segments/1.2.json', target);
      expect((await importScripture(db.pool, { dataDir: files.dataDir, code: 'mini' })).ok).toBe(
        true,
      );
      const user = (
        await db.pool.query<{ id: string }>(
          `INSERT INTO users(email,display_name,is_owner) VALUES('range@example.com','站主',true) RETURNING id`,
        )
      ).rows[0]!;
      expect(
        (
          await setLectureOverride(
            db.pool,
            { id: Number(user.id), label: '站主' },
            {
              scripture: 'mini',
              segment: '1.1',
              from: 1000000,
              to: 1000000,
              item: 0,
              block: 0,
              toItem: 4,
              toBlock: 1,
            },
          )
        ).ok,
      ).toBe(true);
      execFileSync('python', [REPO_ROOT + '/tools/fix_jinchu_boundaries.py', files.path()]);
      const result = await importScripture(db.pool, { dataDir: files.dataDir, code: 'mini' });
      expect(result.ok && result.report.outlineTransfers).toEqual({
        corrections: 1,
        reports: 0,
        lectures: 5,
      });
      const segment = Number(
        (await db.pool.query(`SELECT id FROM segments WHERE seg_id='1.2'`)).rows[0]!.id,
      );
      const layer = Number(
        (await db.pool.query(`SELECT id FROM layers WHERE code='jiangji'`)).rows[0]!.id,
      );
      expect(await loadOverrides(db.pool, segment)).toEqual([
        { n: 3000000, ord: 1, block: 0, toOrd: 5, toBlock: 1 },
      ]);
      const tracks = await loadLectureTracks(db.pool, segment, layer);
      expect(tracks.map((t) => t.title)).toEqual([
        '範圍講記2',
        ...Array.from({ length: 5 }, (_, i) => `範圍講記${i}`),
      ]);
      expect((await loadContent(db.pool, segment, [layer])).map((t) => t.title)).toEqual(
        tracks.map((t) => t.title),
      );
      const again = await importScripture(db.pool, { dataDir: files.dataDir, code: 'mini' });
      expect(again.ok && again.report.tables.segment_layer_content.updated).toBe(0);
      expect(again.ok && again.report.tables.segment_layer_content.added).toBe(0);
      expect(await loadOverrides(db.pool, segment)).toEqual([
        { n: 3000000, ord: 1, block: 0, toOrd: 5, toBlock: 1 },
      ]);
    } finally {
      await db.drop();
      files.cleanup();
    }
  });

  it('真實資料 11 段的引導段已歸入本段，107 個科判可定位且不與既有編號衝突', async () => {
    const data = (await readScripture(REAL_DATA_DIR, 'lamrim')).data!;
    const changed = data.segments.filter(
      (s) => s.content.get('yuanwen')?.[0]?.meta.outlineTransfers,
    );
    expect(changed).toHaveLength(11);
    let total = 0;
    for (const seg of changed) {
      const y = seg.content.get('yuanwen')![0]!;
      const transfers = y.meta.outlineTransfers as { toN: number; excerpt: string }[];
      total += transfers.length;
      const marked = markLectureHeadings(y.html, seg.title);
      expect(new Set(marked.anchors.map((a) => a.n)).size, seg.id).toBe(marked.anchors.length);
      for (const move of transfers)
        expect(marked.anchors, seg.id).toContainEqual({ n: move.toN, excerpt: move.excerpt });
      const first = transfers[0]!;
      expect(y.html.indexOf(first.excerpt), seg.id).toBeLessThan(y.html.indexOf('今初'));
    }
    expect(total).toBe(107);
  });
});

describe('重新匯入保留科判修正與回報', () => {
  let db: TestDatabase;
  const files = copyScripture(FIXTURE_DIR, 'mini');
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(async () => {
    await db.drop();
    files.cleanup();
  });
  it('試跑不變動資料；實際移轉並保留講記、正文修正與原有科判編號；再次匯入不重複', async () => {
    const donor = files.readJson('segments', '1.1.json');
    donor.yuanwen.html =
      '<p><span class="scripture-outline">前科。</span></p><p>甲乙丙丁。</p><p><span class="scripture-outline">本科判標題。</span></p>';
    donor.jiangji = [
      {
        ...donor.jiangji[0],
        html: '<p>解說甲乙丙丁。<span class="tc" data-t="10"></span></p><p>解說續文。</p>',
      },
    ];
    const target = files.readJson('segments', '1.2.json');
    target.yuanwen.html = '<p><span class="scripture-outline">今初</span></p><p>戊己庚辛。</p>';
    target.jiangji = [
      { ...donor.jiangji[0], title: '目標講記', source: { ...donor.jiangji[0].source, volume: 9 } },
    ];
    files.writeJson('segments/1.1.json', donor);
    files.writeJson('segments/1.2.json', target);
    expect((await importScripture(db.pool, { dataDir: files.dataDir, code: 'mini' })).ok).toBe(
      true,
    );
    const user = (
      await db.pool.query<{ id: string }>(
        `INSERT INTO users(email,display_name,is_owner) VALUES('outline@example.com','站主',true) RETURNING id`,
      )
    ).rows[0]!;
    const actor = { id: Number(user.id), label: '站主' };
    const fix = (segment: string, from: number) =>
      setLectureOverride(db.pool, actor, {
        scripture: 'mini',
        segment,
        from,
        to: from,
        item: 0,
        block: 0,
      });
    expect((await fix('1.1', 1_000_001)).ok).toBe(true);
    expect((await fix('1.1', 1)).ok).toBe(true);
    expect((await fix('1.2', 1_000_000)).ok).toBe(true);
    expect(
      (
        await reportLecture(
          db.pool,
          { ...actor, classId: null },
          { scripture: 'mini', segment: '1.1', n: 1_000_001 },
        )
      ).ok,
    ).toBe(true);
    const originalSentences = (
      await db.pool.query(
        'SELECT segment_id,n,excerpt FROM segment_sentences ORDER BY segment_id,n',
      )
    ).rows;
    const before = await contentFingerprint(db.pool);
    const saved = JSON.stringify(
      (await db.pool.query('SELECT * FROM lecture_overrides ORDER BY segment_id,n')).rows,
    );
    const tool = REPO_ROOT + '/tools/fix_jinchu_boundaries.py';
    const moved = JSON.parse(execFileSync('python', [tool, files.path()], { encoding: 'utf8' }));
    expect(moved).toHaveLength(1);
    expect(
      JSON.parse(execFileSync('python', [tool, files.path(), '--check'], { encoding: 'utf8' })),
    ).toEqual([]);
    const dry = await importScripture(db.pool, {
      dataDir: files.dataDir,
      code: 'mini',
      dryRun: true,
    });
    expect(dry.ok && dry.report.outlineTransfers).toEqual({
      corrections: 1,
      reports: 1,
      lectures: 1,
    });
    expect(await contentFingerprint(db.pool)).toBe(before);
    expect(
      JSON.stringify(
        (await db.pool.query('SELECT * FROM lecture_overrides ORDER BY segment_id,n')).rows,
      ),
    ).toBe(saved);
    const actual = await importScripture(db.pool, { dataDir: files.dataDir, code: 'mini' });
    expect(actual.ok && actual.report.outlineTransfers).toEqual({
      corrections: 1,
      reports: 1,
      lectures: 1,
    });
    const segments = (
      await db.pool.query<{ id: string; seg_id: string }>('SELECT id,seg_id FROM segments')
    ).rows;
    const from = Number(segments.find((s) => s.seg_id === '1.1')!.id),
      to = Number(segments.find((s) => s.seg_id === '1.2')!.id);
    expect(await loadOverrides(db.pool, from)).toContainEqual(expect.objectContaining({ n: 1 }));
    expect(await loadOverrides(db.pool, from)).not.toContainEqual(
      expect.objectContaining({ n: 1_000_001 }),
    );
    expect(await loadOverrides(db.pool, to)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ n: 1_000_000 }),
        expect.objectContaining({ n: MOVED_HEADING_N_START + 1 }),
      ]),
    );
    expect((await db.pool.query('SELECT segment_id,n,status FROM lecture_reports')).rows).toEqual([
      { segment_id: String(to), n: MOVED_HEADING_N_START + 1, status: 'open' },
    ]);
    expect(
      (
        await db.pool.query(
          'SELECT segment_id,n,excerpt FROM segment_sentences ORDER BY segment_id,n',
        )
      ).rows,
    ).toEqual(originalSentences);
    const again = await importScripture(db.pool, { dataDir: files.dataDir, code: 'mini' });
    expect(again.ok && again.report.outlineTransfers?.corrections).toBe(0);
    expect(again.ok && again.report.tables.segment_layer_content.updated).toBe(0);
    expect(again.ok && again.report.tables.segment_layer_content.added).toBe(0);
    expect(await loadOverrides(db.pool, to)).toHaveLength(2);
    // 目的段已有較新的修正時，舊段的過時修正不能蓋回去，也不應保留其失效講記。
    await db.pool.query(
      `INSERT INTO lecture_overrides(segment_id,layer,n,item_title,block,excerpt,set_by,set_at)
      VALUES($1,'jiangji',1000001,'過時舊講記',0,'本科判標題。',$2,now()-interval '1 day')`,
      [from, actor.id],
    );
    const newer = await loadOverrides(db.pool, to);
    expect((await importScripture(db.pool, { dataDir: files.dataDir, code: 'mini' })).ok).toBe(
      true,
    );
    expect(await loadOverrides(db.pool, to)).toEqual(newer);
  });
});
