import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AUTH_BASE_URL } from '../helpers/authEnv.js';
import { EMAILS, startAdminEnv, type AdminEnv, type Session } from '../helpers/adminEnv.js';
import { HEADING_N_START, SEGMENT_TITLE_N } from '../../src/services/lectureHeadings.js';

/**
 * ADR 0061：對應修正與回報延伸到廣海明月（data-g）與止觀初探（data-z）。
 * 迷你經典 1.1 段：3 句原文；各講記層提供五講，涵蓋超過三講的人工範圍。
 */
let t: AdminEnv;
let owner: Session;
let leaderA: Session;
let memberA: Session;

const SENT = ['甲乙丙丁戊己。', '庚辛壬癸子丑。', '寅卯辰巳午未。'];
const sn = (n: number) =>
  `<span class="sn" data-n="${n}" data-j="0.1" data-ja="0" data-g="0.1" data-ga="0" data-z="0.1" data-za="0" data-f="0.1" data-fa="0" data-p="1" data-l="${n}" data-a="1"><span class="sent" data-s="${n}">${SENT[n - 1]}</span></span>`;
const TAPE =
  '<p class="no-indent"><span class="tc" data-t="5"></span></p><blockquote><p>甲乙丙丁戊己</p></blockquote><p>解說一。<span class="tc" data-t="60"></span></p><p>解說二。<span class="tc" data-t="120"></span></p>';
const META = JSON.stringify({
  blocks: [
    [0, 5, 0],
    [5, 60, 1],
    [60, 120, 1],
    [120, null, 0],
  ],
});
let segId = 0;

beforeAll(async () => {
  t = await startAdminEnv({ deps: { weeklyRateLimit: { max: 100_000, timeWindowMs: 60_000 } } });
  owner = await t.login(EMAILS.owner);
  leaderA = await t.login(EMAILS.leaderA);
  memberA = await t.login(EMAILS.memberA);
  segId = Number(
    (
      await t.q(`SELECT g.id FROM segments g JOIN scriptures s ON s.id = g.scripture_id
                  WHERE s.code = 'mini' AND g.seg_id = '1.1'`)
    )[0]!.id,
  );
  await t.q('DELETE FROM segment_sentences WHERE segment_id = $1', [segId]);
  for (let n = 1; n <= 3; n++) {
    await t.q(
      `INSERT INTO segment_sentences (segment_id, n, page, line, approx, excerpt) VALUES ($1,$2,1,$2,true,$3)`,
      [segId, n, SENT[n - 1]],
    );
  }
  await t.q(
    `UPDATE segment_layer_content SET html = $2
      WHERE segment_id = $1 AND layer_id IN (SELECT id FROM layers WHERE kind = 'yuanwen')`,
    [
      segId,
      `<p><span class="scripture-outline">第一親近善士。</span></p><p>${sn(1)}</p><p><span class="scripture-outline">第二聽聞正法。</span></p><p>${sn(2)}${sn(3)}</p>`,
    ],
  );
  const scriptureId = (await t.q(`SELECT id FROM scriptures WHERE code = 'mini'`))[0]!.id;
  const jiangji = (
    await t.q(`SELECT id FROM layers WHERE scripture_id = $1 AND code = 'jiangji'`, [scriptureId])
  )[0]!.id;
  await t.q('UPDATE layers SET is_public_default = true WHERE id = $1', [jiangji]);
  await t.q('DELETE FROM segment_layer_content WHERE segment_id = $1 AND layer_id = $2', [
    segId,
    jiangji,
  ]);
  const add = async (layerId: unknown, ord: number, title: string, audio: string | null) =>
    t.q(
      `INSERT INTO segment_layer_content (segment_id, layer_id, ord, title, audio_url, html, plain_text, source, meta, content_hash)
       VALUES ($1,$2,$3,$4,$5,$6,'x','{}',$7,$8)`,
      [segId, layerId, ord, title, audio, TAPE, META, `h-${layerId}-${ord}`],
    );
  for (let ord = 0; ord < 5; ord++) {
    await add(
      jiangji,
      ord,
      `00${Math.floor(ord / 2) + 1}${ord % 2 === 0 ? 'A' : 'B'}`,
      'https://cdn.amec.amrtf.org/volumeMedia/B000027/1/x',
    );
  }
  for (const [code, label, sort] of [
    ['ghmy', '廣海明月', 8],
    ['zhenru', '止觀初探', 9],
    ['fengshan', '鳳山寺版', 10],
  ] as const) {
    const id = (
      await t.q(
        `INSERT INTO layers (scripture_id, code, kind, label, sort_order, is_public_default)
         VALUES ($1,$2,'lecture',$3,$4,true) RETURNING id`,
        [scriptureId, code, label, sort],
      )
    )[0]!.id;
    for (let ord = 0; ord < 5; ord++) {
      await add(
        id,
        ord,
        `${code}-${ord + 1}`,
        code === 'ghmy'
          ? 'https://cdn.amec.amrtf.org/volumeMedia/B000035/1/x'
          : code === 'zhenru'
            ? 'https://cdn.amec.amrtf.org/volumeMedia/B000036/1/x'
            : 'https://cdn.amec.amrtf.org/volumeMedia/B000028/1/x',
      );
    }
  }
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await t.q('DELETE FROM lecture_overrides');
  await t.q('DELETE FROM lecture_reports');
  await t.q('DELETE FROM audit_log WHERE action IN ($1, $2)', ['lecture.fix', 'lecture.unfix']);
});

const call = (
  s: Session,
  method: 'PUT' | 'DELETE' | 'POST',
  url: string,
  body: Record<string, unknown>,
) =>
  s.b.req({
    method,
    url,
    payload: JSON.stringify(body),
    headers: { 'content-type': 'application/json', origin: AUTH_BASE_URL, 'x-csrf-token': s.csrf },
  });
const fix = (s: Session, layer: string, extra: Record<string, unknown> = {}) =>
  call(s, 'PUT', '/api/lecture-fix', {
    layer,
    scripture: 'mini',
    segment: '1.1',
    from: 2,
    to: 3,
    item: 0,
    block: 2,
    ...extra,
  });
const page = async (s: Session | null) =>
  (await (s ?? { get: (u: string) => t.env.browser().get(u) }).get('/mini/1.1/')).body;
const tag = (html: string, n: number) =>
  new RegExp(`<span class="sn" data-n="${n}"([^>]*)>`).exec(html)![1]!;

describe('廣海明月、止觀初探的對應修正', () => {
  it.each(['jiangji', 'ghmy', 'zhenru', 'fengshan'])(
    '%s：整段沒有自動對應且講記沒有音檔，仍可開啟工具、修正本科判標題及還原',
    async (layer) => {
      const original = (
        await t.q(
          `SELECT c.html FROM segment_layer_content c JOIN layers l ON l.id=c.layer_id WHERE c.segment_id=$1 AND l.kind='yuanwen'`,
          [segId],
        )
      )[0]!.html as string;
      const tracks = await t.q(
        `SELECT c.id,c.audio_url FROM segment_layer_content c JOIN layers l ON l.id=c.layer_id WHERE c.segment_id=$1 AND l.code=$2`,
        [segId, layer],
      );
      try {
        await t.q(
          `UPDATE segment_layer_content SET html=$2 WHERE segment_id=$1 AND layer_id IN (SELECT id FROM layers WHERE kind='yuanwen')`,
          [segId, original.replace(/ data-[jgzf]a?="[^"]*"/g, '')],
        );
        await t.q(`UPDATE segment_layer_content SET audio_url=NULL WHERE id=ANY($1::bigint[])`, [
          tracks.map((r) => r.id),
        ]);
        const prefix = { jiangji: '', ghmy: 'gm-', zhenru: 'zr-', fengshan: 'fs-' }[layer]!;
        const initial = await page(owner);
        expect(initial).toContain(`id="${prefix}lect-bar"`);
        expect(initial).toContain(`id="${prefix}lb-fix-open"`);
        expect(
          (
            await fix(owner, layer, {
              from: SEGMENT_TITLE_N,
              to: SEGMENT_TITLE_N,
              item: 4,
              block: 2,
            })
          ).statusCode,
        ).toBe(200);
        const attr = { jiangji: 'j', ghmy: 'g', zhenru: 'z', fengshan: 'f' }[layer]!;
        expect(tag(await page(owner), SEGMENT_TITLE_N)).toContain(
          `data-${attr}="4.2" data-${attr}a="2"`,
        );
        expect(tag(await page(owner), 1)).not.toContain(`data-${attr}=`);
        expect(
          (
            await call(owner, 'DELETE', '/api/lecture-fix', {
              layer,
              scripture: 'mini',
              segment: '1.1',
              from: SEGMENT_TITLE_N,
              to: SEGMENT_TITLE_N,
            })
          ).statusCode,
        ).toBe(200);
        expect(tag(await page(owner), SEGMENT_TITLE_N)).not.toContain(`data-${attr}=`);
      } finally {
        await t.q(
          `UPDATE segment_layer_content SET html=$2 WHERE segment_id=$1 AND layer_id IN (SELECT id FROM layers WHERE kind='yuanwen')`,
          [segId, original],
        );
        for (const r of tracks)
          await t.q('UPDATE segment_layer_content SET audio_url=$2 WHERE id=$1', [
            r.id,
            r.audio_url,
          ]);
      }
    },
  );

  it.each(['jiangji', 'ghmy', 'zhenru', 'fengshan'])(
    '%s：科判可獨立修正與重新載入，正文編號及對應保持原值',
    async (layer) => {
      expect(
        (await fix(leaderA, layer, { from: HEADING_N_START, to: HEADING_N_START, block: 2 }))
          .statusCode,
      ).toBe(200);
      const attr = { jiangji: 'j', ghmy: 'g', zhenru: 'z', fengshan: 'f' }[layer]!;
      const html = await page(null);
      expect(tag(html, HEADING_N_START)).toContain(`data-${attr}="0.2" data-${attr}a="2"`);
      expect(tag(html, 1)).toContain(`data-${attr}="0.1" data-${attr}a="0"`);
      expect(await t.q('SELECT n, excerpt FROM lecture_overrides')).toMatchObject([
        { n: HEADING_N_START, excerpt: '第一親近善士。' },
      ]);
    },
  );

  it('科判與正文的混合範圍依閱讀順序選取與還原', async () => {
    const input = { from: HEADING_N_START, to: 2, block: 2 };
    expect((await fix(leaderA, 'ghmy', input)).statusCode).toBe(200);
    expect((await t.q('SELECT n FROM lecture_overrides ORDER BY n')).map((r) => r.n)).toEqual([
      1,
      2,
      HEADING_N_START,
      HEADING_N_START + 1,
    ]);
    expect((await fix(leaderA, 'ghmy', { from: 1, to: HEADING_N_START })).statusCode).toBe(400);
    const cleared = await call(leaderA, 'DELETE', '/api/lecture-fix', {
      layer: 'ghmy',
      scripture: 'mini',
      segment: '1.1',
      from: 1,
      to: HEADING_N_START + 1,
    });
    expect(cleared.statusCode).toBe(200);
    expect((await t.q('SELECT n FROM lecture_overrides ORDER BY n')).map((r) => r.n)).toEqual([
      2,
      HEADING_N_START,
    ]);
  });

  it('科判改字後忽略舊的修正，避免指到錯誤標題', async () => {
    expect(
      (await fix(leaderA, 'ghmy', { from: HEADING_N_START, to: HEADING_N_START, block: 2 }))
        .statusCode,
    ).toBe(200);
    await t.q("UPDATE lecture_overrides SET excerpt = '舊標題' WHERE n = $1", [HEADING_N_START]);
    expect(tag(await page(null), HEADING_N_START)).toContain('data-ga="1"');
    expect(tag(await page(null), HEADING_N_START)).not.toContain('data-ga="2"');
  });

  it('科判也可以回報對應錯誤，修正後回報結案', async () => {
    expect(
      (
        await call(memberA, 'POST', '/api/lecture-report', {
          layer: 'ghmy',
          scripture: 'mini',
          segment: '1.1',
          n: HEADING_N_START,
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (await fix(leaderA, 'ghmy', { from: HEADING_N_START, to: HEADING_N_START })).statusCode,
    ).toBe(200);
    expect((await t.q('SELECT status FROM lecture_reports'))[0]!.status).toBe('done');
  });

  it('廣海明月：只改 data-g／data-ga，其他層不動；資料與稽核都記下層', async () => {
    expect((await fix(leaderA, 'ghmy')).statusCode).toBe(200);
    const a = tag(await page(null), 2);
    expect(a).toContain('data-g="0.2" data-ga="2"');
    expect(a).toContain('data-j="0.1" data-ja="0"');
    expect(a).toContain('data-z="0.1" data-za="0"');
    expect(
      (await t.q('SELECT layer, n FROM lecture_overrides ORDER BY n')).map((r) => [r.layer, r.n]),
    ).toEqual([
      ['ghmy', 2],
      ['ghmy', 3],
    ]);
    const log = await t.q(`SELECT detail FROM audit_log WHERE action = 'lecture.fix'`);
    expect(log[0]!.detail).toMatchObject({ layer: 'ghmy', from: 2, to: 3 });
  });

  it('止觀初探：只改 data-z／data-za；與日常講記的修正互不影響，也可各自還原', async () => {
    expect((await fix(leaderA, 'zhenru', { block: 1 })).statusCode).toBe(200);
    expect((await fix(leaderA, 'jiangji')).statusCode).toBe(200);
    const html = await page(null);
    expect(tag(html, 2)).toContain('data-z="0.1" data-za="2"');
    expect(tag(html, 2)).toContain('data-j="0.2" data-ja="2"');
    expect(tag(html, 2)).toContain('data-g="0.1" data-ga="0"');
    const del = await call(leaderA, 'DELETE', '/api/lecture-fix', {
      layer: 'zhenru',
      scripture: 'mini',
      segment: '1.1',
      from: 2,
      to: 3,
    });
    expect(del.statusCode).toBe(200);
    const after = await page(null);
    expect(tag(after, 2)).toContain('data-za="0"');
    expect(tag(after, 2)).toContain('data-ja="2"'); // 日常講記的修正還在
  });

  it('同講起迄段可儲存；不存在的講次與不支援的層代號 400', async () => {
    expect((await fix(leaderA, 'zhenru', { block: 1, toItem: 0, toBlock: 2 })).statusCode).toBe(
      200,
    );
    expect((await fix(leaderA, 'ghmy', { block: 1, toItem: 9, toBlock: 1 })).statusCode).toBe(400);
    expect((await fix(leaderA, 'hezhu')).statusCode).toBe(400);
    expect((await fix(leaderA, 'nope')).statusCode).toBe(400);
    expect(await t.q(`SELECT 1 FROM lecture_overrides WHERE layer = 'ghmy'`)).toHaveLength(0);
  });

  it.each(['ghmy', 'zhenru', 'fengshan'])(
    '%s：單句跨五講儲存後可重新載入，其他層維持原對應',
    async (layer) => {
      const result = await fix(leaderA, layer, { from: 2, to: 2, block: 1, toItem: 4, toBlock: 2 });
      expect(result.statusCode).toBe(200);
      expect(
        await t.q(
          'SELECT layer, n, item_title, block, to_item_title, to_block FROM lecture_overrides',
        ),
      ).toMatchObject([
        {
          layer,
          n: 2,
          item_title: `${layer}-1`,
          block: 1,
          to_item_title: `${layer}-5`,
          to_block: 2,
        },
      ]);
      const attr = { ghmy: 'g', zhenru: 'z', fengshan: 'f' }[layer]!;
      const html = await page(null);
      expect(tag(html, 2)).toContain(`data-${attr}="0.1~4.2" data-${attr}a="2"`);
      expect(tag(html, 2)).toContain('data-j="0.1" data-ja="0"');
      expect(tag(html, 1)).toContain(`data-${attr}="0.1" data-${attr}a="0"`);
      expect(
        (await t.q("SELECT detail FROM audit_log WHERE action = 'lecture.fix'"))[0]!.detail,
      ).toMatchObject({
        layer,
        from: 2,
        to: 2,
        after: { toItem: `${layer}-5`, toBlock: 2 },
      });
    },
  );

  it.each(['ghmy', 'zhenru', 'fengshan'])(
    '%s：跨講仍驗證順序、端點文字與同段講次',
    async (layer) => {
      expect(
        (await fix(leaderA, layer, { item: 4, block: 1, toItem: 0, toBlock: 2 })).statusCode,
      ).toBe(400);
      expect((await fix(leaderA, layer, { block: 1, toItem: 4, toBlock: 0 })).statusCode).toBe(400);
      expect((await fix(leaderA, layer, { block: 1, toItem: 4, toBlock: 99 })).statusCode).toBe(
        400,
      );
      expect(await t.q('SELECT 1 FROM lecture_overrides')).toHaveLength(0);
    },
  );

  it('日常講記也可跨五講，重新載入後保留完整範圍', async () => {
    expect(
      (await fix(leaderA, 'jiangji', { from: 2, to: 2, block: 1, toItem: 4, toBlock: 2 }))
        .statusCode,
    ).toBe(200);
    expect(tag(await page(null), 2)).toContain('data-j="0.1~4.2" data-ja="2"');
  });

  it('權限同日常講記：一般同學不能修正（403）', async () => {
    expect((await fix(memberA, 'ghmy')).statusCode).toBe(403);
    expect((await fix(memberA, 'zhenru')).statusCode).toBe(403);
    expect((await fix(owner, 'zhenru')).statusCode).toBe(200);
  });

  it('回報記下層；同一人同一層同一句只留一則；後台清單標出層；修正後自動結案', async () => {
    const rep = (layer: string) =>
      call(memberA, 'POST', '/api/lecture-report', {
        layer,
        scripture: 'mini',
        segment: '1.1',
        n: 2,
      });
    expect((await rep('zhenru')).statusCode).toBe(200);
    expect((await rep('zhenru')).statusCode).toBe(200); // 重複：不新增
    expect((await rep('ghmy')).statusCode).toBe(200);
    expect(
      (await t.q(`SELECT layer FROM lecture_reports WHERE status = 'open' ORDER BY layer`)).map(
        (r) => r.layer,
      ),
    ).toEqual(['ghmy', 'zhenru']);
    const list = (await owner.get('/admin/lecture-reports')).body;
    expect(list).toContain('止觀初探');
    expect(list).toContain('廣海明月');
    await fix(leaderA, 'zhenru');
    expect(
      (await t.q(`SELECT layer, status FROM lecture_reports ORDER BY layer`)).map((r) => [
        r.layer,
        r.status,
      ]),
    ).toEqual([
      ['ghmy', 'open'],
      ['zhenru', 'done'],
    ]);
  });
});

describe('鳳山寺版的對應修正（ADR 0067）', () => {
  it('只改 data-f／data-fa；與其他層互不影響，稽核記下層', async () => {
    expect((await fix(leaderA, 'fengshan', { block: 1 })).statusCode).toBe(200);
    const a = tag(await page(null), 2);
    expect(a).toContain('data-f="0.1" data-fa="2"');
    expect(a).toContain('data-g="0.1" data-ga="0"');
    expect(a).toContain('data-j="0.1" data-ja="0"');
    expect(
      (await t.q('SELECT layer, n FROM lecture_overrides ORDER BY n')).map((r) => [r.layer, r.n]),
    ).toEqual([
      ['fengshan', 2],
      ['fengshan', 3],
    ]);
    expect((await fix(memberA, 'fengshan')).statusCode).toBe(403);
  });
});

describe('頁面上的修正／回報入口', () => {
  it('班長：廣海明月、止觀初探的播放列都有修正鈕；訪客都沒有', async () => {
    const lead = await page(leaderA);
    expect(lead).toContain('id="gm-lb-fix-open"');
    expect(lead).toContain('id="gm-lb-fix-save"');
    expect(lead).toContain('id="zr-lect-bar"');
    expect(lead).toContain('id="zr-lb-fix-save"');
    expect(lead).toContain('id="fs-lb-fix-save"');
    expect(lead).toContain('id="zr-lb-fix-open"');
    const guest = await page(null);
    expect(guest).not.toContain('gm-lb-fix-open');
    expect(guest).not.toContain('gm-lb-report');
    expect(guest).not.toContain('zr-lb-fix-open');
    expect(guest).not.toContain('zr-lb-report');
  });

  it('一般同學：只有「這句對錯了」，沒有修正鈕', async () => {
    const m = await page(memberA);
    expect(m).toContain('id="gm-lb-report"');
    expect(m).toContain('id="zr-lb-report"');
    expect(m).not.toContain('gm-lb-fix-open');
    expect(m).not.toContain('zr-lb-fix-open');
  });
});
