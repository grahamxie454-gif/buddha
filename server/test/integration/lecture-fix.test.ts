import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AUTH_BASE_URL } from '../helpers/authEnv.js';
import { EMAILS, startAdminEnv, type AdminEnv, type Session } from '../helpers/adminEnv.js';

/**
 * ADR 0047：講記對應的人工修正（站主與班長）與回報（一般同學）。
 * 迷你經典 1.1 段：3 句原文、一講講記（001A，時間區塊 1、2 有文字）。
 */
let t: AdminEnv;
let owner: Session;
let leaderA: Session;
let leaderB: Session;
let memberA: Session;

const SENT = ['甲乙丙丁戊己。', '庚辛壬癸子丑。', '寅卯辰巳午未。'];
const sn = (n: number, j?: string) =>
  `<span class="sn" data-n="${n}"${j ? ` data-j="${j}" data-ja="0"` : ''} data-p="1" data-l="${n}" data-a="1"><span class="sent" data-s="${n}">${SENT[n - 1]}</span></span>`;
const TAPE =
  '<p class="no-indent"><span class="tc" data-t="5"></span></p><blockquote><p>甲乙丙丁戊己</p></blockquote><p>解說一。<span class="tc" data-t="60"></span></p><p>解說二。<span class="tc" data-t="120"></span></p>';

beforeAll(async () => {
  t = await startAdminEnv({ deps: { weeklyRateLimit: { max: 100_000, timeWindowMs: 60_000 } } });
  owner = await t.login(EMAILS.owner);
  leaderA = await t.login(EMAILS.leaderA);
  leaderB = await t.login(EMAILS.leaderB);
  memberA = await t.login(EMAILS.memberA);
  const seg = (
    await t.q(`SELECT g.id FROM segments g JOIN scriptures s ON s.id = g.scripture_id
                           WHERE s.code = 'mini' AND g.seg_id = '1.1'`)
  )[0]!.id;
  await t.q('DELETE FROM segment_sentences WHERE segment_id = $1', [seg]);
  for (let n = 1; n <= 3; n++) {
    await t.q(
      `INSERT INTO segment_sentences (segment_id, n, page, line, approx, excerpt) VALUES ($1,$2,1,$2,true,$3)`,
      [seg, n, SENT[n - 1]],
    );
  }
  await t.q(
    `UPDATE segment_layer_content SET html = $2
      WHERE segment_id = $1 AND layer_id IN (SELECT id FROM layers WHERE kind = 'yuanwen')`,
    [seg, `<p>${sn(1, '0.1')}${sn(2, '0.1')}${sn(3)}</p>`],
  );
  const layer = (
    await t.q(`SELECT l.id FROM layers l JOIN scriptures s ON s.id = l.scripture_id
                             WHERE s.code = 'mini' AND l.code = 'jiangji'`)
  )[0]!.id;
  await t.q('UPDATE layers SET is_public_default = true WHERE id = $1', [layer]); // 訪客也看得到講記
  await t.q('DELETE FROM segment_layer_content WHERE segment_id = $1 AND layer_id = $2', [
    seg,
    layer,
  ]);
  await t.q(
    `INSERT INTO segment_layer_content (segment_id, layer_id, ord, title, audio_url, html, plain_text, source, meta, content_hash)
     VALUES ($1,$2,0,'001A','https://cdn.amec.amrtf.org/volumeMedia/B000027/1/x',$3,'x','{}',$4,'h')`,
    [
      seg,
      layer,
      TAPE,
      JSON.stringify({
        blocks: [
          [0, 5, 0],
          [5, 60, 1],
          [60, 120, 1],
          [120, null, 0],
        ],
      }),
    ],
  );
  await t.q(
    `INSERT INTO segment_layer_content (segment_id, layer_id, ord, title, audio_url, html, plain_text, source, meta, content_hash)
     VALUES ($1,$2,1,'001B','https://cdn.amec.amrtf.org/volumeMedia/B000027/2/x',$3,'x','{}',$4,'h2')`,
    [
      seg,
      layer,
      '<p class="no-indent"><span class="tc" data-t="9"></span></p><p>後續講解。<span class="tc" data-t="80"></span></p>',
      JSON.stringify({
        blocks: [
          [0, 9, 0],
          [9, 80, 1],
          [80, null, 0],
        ],
      }),
    ],
  );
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
  o: { csrf?: string | null } = {},
) =>
  s.b.req({
    method,
    url,
    payload: JSON.stringify(body),
    headers: {
      'content-type': 'application/json',
      origin: AUTH_BASE_URL,
      ...(o.csrf === null ? {} : { 'x-csrf-token': o.csrf ?? s.csrf }),
    },
  });
const fixBody = (extra: Record<string, unknown> = {}) => ({
  scripture: 'mini',
  segment: '1.1',
  from: 2,
  to: 3,
  item: 0,
  block: 2,
  ...extra,
});
const fix = (s: Session, extra: Record<string, unknown> = {}) =>
  call(s, 'PUT', '/api/lecture-fix', fixBody(extra));
const overrides = () => t.q('SELECT * FROM lecture_overrides ORDER BY n');
const audit = (a: string) => t.q('SELECT * FROM audit_log WHERE action = $1 ORDER BY id', [a]);
const page = async (s: Session | null) =>
  (await (s ?? { get: (u: string) => t.env.browser().get(u) }).get('/mini/1.1/')).body;
const attr = (html: string, n: number) =>
  new RegExp(`<span class="sn" data-n="${n}"([^>]*)>`).exec(html)![1]!;

describe('PUT/DELETE /api/lecture-fix：權限', () => {
  it('訪客 401；CSRF 錯誤 403；一般同學 403；都不改資料', async () => {
    const guest = t.env.browser();
    const g = await guest.req({
      method: 'PUT',
      url: '/api/lecture-fix',
      payload: JSON.stringify(fixBody()),
      headers: { 'content-type': 'application/json', origin: AUTH_BASE_URL },
    });
    expect(g.statusCode).toBe(401);
    expect(
      (await call(leaderA, 'PUT', '/api/lecture-fix', fixBody(), { csrf: 'bad' })).statusCode,
    ).toBe(403);
    expect((await fix(memberA)).statusCode).toBe(403);
    expect((await call(memberA, 'DELETE', '/api/lecture-fix', fixBody())).statusCode).toBe(403);
    expect(await overrides()).toHaveLength(0);
  });

  it('班長與站主都可以修正', async () => {
    expect((await fix(leaderA)).statusCode).toBe(200);
    expect((await fix(owner, { from: 1, to: 1, block: 1 })).statusCode).toBe(200);
    expect((await overrides()).map((r) => [r.n, r.block])).toEqual([
      [1, 1],
      [2, 2],
      [3, 2],
    ]);
  });
});

describe('修正的驗證與效果', () => {
  it('第 2～3 句指到第 2 段：頁面上這兩句 data-j 改寫、data-ja=2，其他句不動；稽核紀錄有前後值', async () => {
    expect((await fix(leaderA)).statusCode).toBe(200);
    const html = await page(null);
    expect(attr(html, 1)).toContain('data-j="0.1" data-ja="0"');
    expect(attr(html, 2)).toContain('data-j="0.2" data-ja="2"');
    expect(attr(html, 3)).toContain('data-j="0.2" data-ja="2"');
    const a = await audit('lecture.fix');
    expect(a).toHaveLength(1);
    expect(a[0]!.detail).toMatchObject({
      scripture: 'mini',
      from: 2,
      to: 3,
      after: { item: '001A', block: 2 },
    });
  });

  it('再改一次保留最後的結果，稽核紀錄記下前一次', async () => {
    await fix(leaderA);
    await fix(leaderA, { from: 2, to: 2, block: 1 });
    expect(attr(await page(null), 2)).toContain('data-j="0.1" data-ja="2"');
    const a = await audit('lecture.fix');
    expect(a[1]!.detail.before).toEqual([{ n: 2, item: '001A', block: 2 }]);
  });

  it('起迄段：同一講的範圍、跨面的範圍都能存，頁面上 data-j 寫成「起~迄」；稽核有迄段', async () => {
    expect(
      (await fix(leaderA, { from: 2, to: 3, block: 1, toItem: 0, toBlock: 2 })).statusCode,
    ).toBe(200);
    expect(attr(await page(null), 2)).toContain('data-j="0.1~0.2" data-ja="2"');
    expect((await audit('lecture.fix'))[0]!.detail).toMatchObject({
      after: { item: '001A', block: 1, toItem: '001A', toBlock: 2 },
    });
    // 再改成跨到下一面
    expect(
      (await fix(leaderA, { from: 2, to: 3, block: 2, toItem: 1, toBlock: 1 })).statusCode,
    ).toBe(200);
    const html = await page(null);
    expect(attr(html, 3)).toContain('data-j="0.2~1.1" data-ja="2"');
    const a = await audit('lecture.fix');
    expect(a[1]!.detail.before[0]).toMatchObject({ toItem: '001A', toBlock: 2 });
    // 迄段與起段相同：等於只指定起段（對到所屬單位），不留迄段
    expect(
      (await fix(leaderA, { from: 2, to: 3, block: 1, toItem: 0, toBlock: 1 })).statusCode,
    ).toBe(200);
    expect(attr(await page(null), 2)).toContain('data-j="0.1" data-ja="2"');
    expect((await overrides())[0]!.to_item_title).toBeNull();
  });

  it('起迄段不合理：迄在起之前、只給一半、迄段沒有文字或不存在 → 400，且不改資料', async () => {
    expect((await fix(leaderA, { block: 2, toItem: 0, toBlock: 1 })).statusCode).toBe(400);
    expect((await fix(leaderA, { item: 1, block: 1, toItem: 0, toBlock: 2 })).statusCode).toBe(400);
    expect((await fix(leaderA, { block: 1, toItem: 0 })).statusCode).toBe(400);
    expect((await fix(leaderA, { block: 1, toBlock: 2 })).statusCode).toBe(400);
    expect((await fix(leaderA, { block: 1, toItem: 0, toBlock: 3 })).statusCode).toBe(400); // 沒有文字
    expect((await fix(leaderA, { block: 1, toItem: 9, toBlock: 1 })).statusCode).toBe(400);
    expect(await overrides()).toHaveLength(0);
  });

  it('迄段的講次不見了：這筆修正失效，不會錯指', async () => {
    await fix(leaderA, { from: 2, to: 3, block: 1, toItem: 1, toBlock: 1 });
    await t.q(`UPDATE segment_layer_content SET title = '001C' WHERE title = '001B'`);
    expect(attr(await page(null), 2)).toContain('data-ja="0"'); // 回到自動值
    await t.q(`UPDATE segment_layer_content SET title = '001B' WHERE title = '001C'`);
  });

  it('不合理的輸入 400／404，且不改資料', async () => {
    expect((await fix(leaderA, { from: 3, to: 2 })).statusCode).toBe(400);
    expect((await fix(leaderA, { from: 0, to: 1 })).statusCode).toBe(400);
    expect((await fix(leaderA, { from: 1, to: 9 })).statusCode).toBe(400); // 沒有第 9 句
    expect((await fix(leaderA, { block: 0 })).statusCode).toBe(400); // 區塊 0 沒有文字
    expect((await fix(leaderA, { block: 3 })).statusCode).toBe(400);
    expect((await fix(leaderA, { block: 99 })).statusCode).toBe(400);
    expect((await fix(leaderA, { item: 5 })).statusCode).toBe(400);
    expect((await fix(leaderA, { item: 'x' })).statusCode).toBe(400);
    expect((await fix(leaderA, { segment: '9.9' })).statusCode).toBe(404);
    expect((await fix(leaderA, { scripture: 'nope' })).statusCode).toBe(404);
    expect(await overrides()).toHaveLength(0);
  });

  it('句子之後變了（excerpt 不同）就不套用，不會錯指', async () => {
    await fix(leaderA);
    await t.q(
      `UPDATE segment_sentences SET excerpt = '別的句子。' WHERE n = 2
         AND segment_id = (SELECT id FROM segments WHERE seg_id = '1.1' LIMIT 1)`,
    );
    const html = await page(null);
    expect(attr(html, 2)).toContain('data-ja="0"'); // 自動值
    expect(attr(html, 3)).toContain('data-ja="2"');
    await t.q(`UPDATE segment_sentences SET excerpt = $1 WHERE n = 2`, [SENT[1]]);
  });

  it('還原自動：刪除修正並寫稽核；沒有修正時不報錯', async () => {
    await fix(leaderA);
    const r = await call(leaderA, 'DELETE', '/api/lecture-fix', {
      scripture: 'mini',
      segment: '1.1',
      from: 2,
      to: 3,
    });
    expect(r.statusCode).toBe(200);
    expect(await overrides()).toHaveLength(0);
    expect(attr(await page(null), 2)).toContain('data-ja="0"');
    expect(await audit('lecture.unfix')).toHaveLength(1);
    const again = await call(leaderA, 'DELETE', '/api/lecture-fix', {
      scripture: 'mini',
      segment: '1.1',
      from: 2,
      to: 3,
    });
    expect(again.statusCode).toBe(200);
    expect(await audit('lecture.unfix')).toHaveLength(1);
  });
});

describe('播放列的按鈕依角色出現', () => {
  it('班長、站主有「修正對應」；一般同學有「這句對錯了」；訪客都沒有', async () => {
    for (const s of [leaderA, owner]) {
      const h = await page(s);
      expect(h).toContain('data-can-fix="1"');
      expect(h).toContain('id="lb-fix-open"');
      expect(h).not.toContain('id="lb-report"');
    }
    const m = await page(memberA);
    expect(m).toContain('data-can-report="1"');
    expect(m).toContain('id="lb-report"');
    expect(m).not.toContain('lb-fix-open');
    const g = await page(null);
    expect(g).toContain('id="lect-bar"');
    expect(g).not.toContain('data-can-fix');
    expect(g).not.toContain('id="lb-report"');
  });
});

describe('回報與後台清單', () => {
  const report = (s: Session, extra: Record<string, unknown> = {}) =>
    call(s, 'POST', '/api/lecture-report', { scripture: 'mini', segment: '1.1', n: 2, ...extra });

  it('訪客 401；同學回報成功，同一句重複回報只留一則', async () => {
    const guest = t.env.browser();
    const g = await guest.req({
      method: 'POST',
      url: '/api/lecture-report',
      payload: JSON.stringify({ scripture: 'mini', segment: '1.1', n: 2 }),
      headers: { 'content-type': 'application/json', origin: AUTH_BASE_URL },
    });
    expect(g.statusCode).toBe(401);
    expect((await report(memberA)).statusCode).toBe(200);
    const again = await report(memberA);
    expect(JSON.parse(again.body).message).toContain('已回報過');
    expect(await t.q('SELECT * FROM lecture_reports')).toHaveLength(1);
    expect((await report(memberA, { n: 99 })).statusCode).toBe(400);
    expect((await report(memberA, { segment: '9.9' })).statusCode).toBe(404);
  });

  it('回報送到回報者目前班級的班長；他班班長看不到，站主看得到全部', async () => {
    await report(memberA);
    const own = (await leaderA.get('/admin/lecture-reports')).body;
    expect(own).toContain('甲同學');
    expect(own).toContain('第 2 句');
    expect(own).toContain('href="/mini/1.1/#s=2"');
    const other = (await leaderB.get('/admin/lecture-reports')).body;
    expect(other).not.toContain('甲同學');
    expect((await owner.get('/admin/lecture-reports')).body).toContain('甲同學');
    expect((await memberA.get('/admin/lecture-reports')).statusCode).toBe(403);
  });

  it('班長標為已處理；他班班長不能處理；修正該句後回報自動結案', async () => {
    await report(memberA);
    const id = (await t.q('SELECT id FROM lecture_reports'))[0]!.id;
    const nope = await leaderB.post(`/admin/lecture-reports/${id}/done`);
    expect(nope.statusCode).toBe(404);
    expect((await t.q('SELECT status FROM lecture_reports'))[0]!.status).toBe('open');
    const ok = await leaderA.post(`/admin/lecture-reports/${id}/done`);
    expect(ok.statusCode).toBe(303);
    expect((await t.q('SELECT status FROM lecture_reports'))[0]!.status).toBe('done');

    await t.q('DELETE FROM lecture_reports');
    await report(memberA);
    await fix(leaderA, { from: 2, to: 2 });
    const r = (await t.q('SELECT status, handled_by FROM lecture_reports'))[0]!;
    expect(r.status).toBe('done');
    expect(r.handled_by).toBe(String(t.ids.leaderA));
  });
});
