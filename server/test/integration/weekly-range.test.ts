import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AUTH_BASE_URL } from '../helpers/authEnv.js';
import { importScripture } from '../../src/importer/run.js';
import { FIXTURE_DIR } from '../helpers/importer.js';
import { EMAILS, startAdminEnv, type AdminEnv, type Session } from '../helpers/adminEnv.js';

/**
 * ADR 0045：本週研討「範圍」（以書本頁行定義的起點與終點）。
 * 迷你經典的原文沒有句號，這裡直接寫入 segment_sentences 與帶標記的原文，專測範圍的設定、顯示與權限。
 *   1.1：n1 P1-L1 n2 約P1-L3 n3 約P1-L5
 *   1.2：n1 P2-L1 n2 約P2-L5 n3 約P3-L2
 *   Z1 ：n1 P5-L4 n2 約P6-L2   （乙篇；不在本週範圍的對照）
 */
let t: AdminEnv;
let owner: Session;
let leaderA: Session;
let leaderB: Session;
let memberA: Session;

const SENT: Array<[string, number, number, number, boolean, string]> = [
  ['1.1', 1, 1, 1, false, '甲乙丙。'],
  ['1.1', 2, 1, 3, true, '丁戊己。'],
  ['1.1', 3, 1, 5, true, '庚辛壬。'],
  ['1.2', 1, 2, 1, false, '子丑寅。'],
  ['1.2', 2, 2, 5, true, '卯辰巳。'],
  ['1.2', 3, 3, 2, true, '午未申。'],
  ['Z1', 1, 5, 4, false, '乙段第一句。'],
  ['Z1', 2, 6, 2, true, '乙段第二句。'],
];

function sentHtml(segId: string): string {
  const rows = SENT.filter((s) => s[0] === segId);
  return `<p>${rows
    .map(([, n, p, l, a, x]) => {
      const text = x;
      return `<span class="sn" data-n="${n}" data-p="${p}" data-l="${l}" data-a="${a ? 1 : 0}"><span class="sent" data-s="${n}">${text}</span></span>`;
    })
    .join('')}</p>`;
}

beforeAll(async () => {
  // 這個檔案會連續送很多請求：速率限制調高（限流本身另有專門的測試）
  t = await startAdminEnv({ deps: { weeklyRateLimit: { max: 100_000, timeWindowMs: 60_000 } } });
  owner = await t.login(EMAILS.owner);
  leaderA = await t.login(EMAILS.leaderA);
  leaderB = await t.login(EMAILS.leaderB);
  memberA = await t.login(EMAILS.memberA);
  await t.q('DELETE FROM segment_sentences');
  for (const [segId, n, page, line, approx, excerpt] of SENT) {
    await t.q(
      `INSERT INTO segment_sentences (segment_id, n, page, line, approx, excerpt)
       SELECT id, $2, $3, $4, $5, $6 FROM segments WHERE seg_id = $1`,
      [segId, n, page, line, approx, excerpt],
    );
  }
  for (const segId of ['1.1', '1.2', 'Z1']) {
    await t.q(
      `UPDATE segment_layer_content SET html = $2
        WHERE segment_id = (SELECT g.id FROM segments g JOIN scriptures s ON s.id = g.scripture_id
                             WHERE s.code = 'mini' AND g.seg_id = $1)
          AND layer_id IN (SELECT id FROM layers WHERE kind = 'yuanwen')`,
      [segId, sentHtml(segId)],
    );
  }
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await t.q('DELETE FROM weekly_study');
});

const weeklyRows = () =>
  t.q(
    `SELECT w.*, g.seg_id, e.seg_id AS end_seg_id_text, u.email AS set_by_email
       FROM weekly_study w JOIN segments g ON g.id = w.segment_id
       LEFT JOIN segments e ON e.id = w.end_segment_id
       LEFT JOIN users u ON u.id = w.set_by
      ORDER BY w.class_id`,
  );
const audit = (action: string) =>
  t.q(`SELECT * FROM audit_log WHERE action = $1 ORDER BY id DESC`, [action]);

/** PUT /api/weekly（JSON，帶 Origin 與 X-CSRF-Token） */
const put = (
  s: Session,
  body: Record<string, unknown>,
  o: { csrf?: string | null; origin?: string } = {},
) =>
  s.b.req({
    method: 'PUT',
    url: '/api/weekly',
    payload: JSON.stringify(body),
    headers: {
      'content-type': 'application/json',
      origin: o.origin ?? AUTH_BASE_URL,
      ...(o.csrf === null ? {} : { 'x-csrf-token': o.csrf ?? s.csrf }),
    },
  });
const json = (res: { body: string }) => JSON.parse(res.body) as Record<string, unknown>;
const setStart = (s: Session, segment: string, n: number, extra: Record<string, unknown> = {}) =>
  put(s, { scripture: 'mini', segment, n, which: 'start', ...extra });
const setEnd = (s: Session, segment: string, n: number, extra: Record<string, unknown> = {}) =>
  put(s, { scripture: 'mini', segment, n, which: 'end', ...extra });

describe('PUT /api/weekly：權限', () => {
  it('訪客 401；錯誤或缺少 CSRF 權杖／Origin 一律 403，且不改資料', async () => {
    const guest = t.env.browser();
    const g = await guest.req({
      method: 'PUT',
      url: '/api/weekly',
      payload: JSON.stringify({ scripture: 'mini', segment: '1.1', n: 1, which: 'start' }),
      headers: { 'content-type': 'application/json', origin: AUTH_BASE_URL },
    });
    expect(g.statusCode).toBe(401);
    expect((await put(leaderA, body(), { csrf: 'wrong' })).statusCode).toBe(403);
    expect((await put(leaderA, body(), { csrf: null })).statusCode).toBe(403);
    expect((await put(leaderA, body(), { origin: 'https://evil.example' })).statusCode).toBe(403);
    expect((await put(leaderA, body(), { origin: '' })).statusCode).toBe(403);
    expect(await weeklyRows()).toHaveLength(0);
  });

  it('班級成員（非班長）403；他班班長 404；不存在的班 404；都不改資料', async () => {
    expect((await setStart(memberA, '1.1', 1)).statusCode).toBe(403);
    expect((await setStart(leaderA, '1.1', 1, { class: t.classes.b })).statusCode).toBe(404);
    expect((await setStart(leaderA, '1.1', 1, { class: 987654321 })).statusCode).toBe(404);
    expect((await setStart(leaderA, '1.1', 1, { class: 'abc' })).statusCode).toBe(404);
    expect(await weeklyRows()).toHaveLength(0);
  });

  it('已停用的使用者（即使 session 還在）401，且不改資料', async () => {
    const s = await t.login(EMAILS.leaderB);
    await t.q(`UPDATE users SET status = 'disabled' WHERE id = $1`, [t.ids.leaderB]);
    try {
      expect((await setStart(s, '1.1', 1)).statusCode).toBe(401);
      expect((await setStart(s, '1.1', 1, { class: t.classes.b })).statusCode).toBe(401);
    } finally {
      await t.q(`UPDATE users SET status = 'active' WHERE id = $1`, [t.ids.leaderB]);
    }
    expect(await weeklyRows()).toHaveLength(0);
  });

  it('封存的班級：站主也不能設定（400），班長看不到封存的班（404）；取消封存後恢復', async () => {
    await t.q(`UPDATE classes SET archived_at = now() WHERE id = $1`, [t.classes.b]);
    try {
      const viaApi = await setStart(owner, '1.1', 1, { class: t.classes.b });
      expect(viaApi.statusCode).toBe(400);
      expect(String(json(viaApi).error)).toContain('已封存');
      expect((await setStart(leaderB, '1.1', 1)).statusCode).toBeGreaterThanOrEqual(400);
      const typed = await owner.post(`/admin/classes/${t.classes.b}/weekly/range`, {
        scripture: 'mini',
        start: '1-1',
      });
      expect(typed.statusCode).toBe(400);
      expect(typed.body).toContain('已封存');
      expect(await weeklyRows()).toHaveLength(0);
    } finally {
      await t.q(`UPDATE classes SET archived_at = NULL WHERE id = $1`, [t.classes.b]);
    }
    expect((await setStart(owner, '1.1', 1, { class: t.classes.b })).statusCode).toBe(200);
  });

  it('站主可設定任一班；班長預設設定自己的班', async () => {
    expect((await setStart(owner, '1.1', 2, { class: t.classes.b })).statusCode).toBe(200);
    expect((await setStart(leaderA, '1.1', 3)).statusCode).toBe(200);
    const rows = await weeklyRows();
    expect(rows.map((r) => [Number(r.class_id), r.start_n])).toEqual([
      [t.classes.a, 3],
      [t.classes.b, 2],
    ]);
    // 沒有班級的站主不帶 class 時：找不到班級
    expect((await setStart(owner, '1.1', 1)).statusCode).toBe(404);
  });
});

function body() {
  return { scripture: 'mini', segment: '1.1', n: 1, which: 'start' };
}

describe('PUT /api/weekly：設定起點與終點', () => {
  it('設起點：頁行由資料庫決定（客戶端傳的 page/line 一律忽略）；回應含範圍文字；寫入 set_by 與 audit', async () => {
    const res = await setStart(leaderA, '1.1', 2, { page: 99, line: 1, approx: false });
    expect(res.statusCode).toBe(200);
    const j = json(res) as { text: string; start: Record<string, unknown>; end: unknown };
    expect(j.start).toMatchObject({ segment: '1.1', n: 2, page: 1, line: 3, approx: true });
    expect(j.end).toBeNull();
    expect(j.text).toContain('P1-L3');
    const [row] = await weeklyRows();
    expect(row).toMatchObject({
      seg_id: '1.1',
      start_n: 2,
      end_n: null,
      set_by_email: EMAILS.leaderA,
    });
    const [log] = await audit('weekly.start');
    expect(log).toMatchObject({ actor_id: String(t.ids.leaderA), class_id: String(t.classes.a) });
    expect(log!.detail.before).toBeNull();
    expect(log!.detail.after).toMatchObject({ segment: '1.1', start: { n: 2, page: 1, line: 3 } });
  });

  it('設終點（可跨段）：涵蓋的段依閱讀順序；audit 有前後值', async () => {
    await setStart(leaderA, '1.1', 2);
    const res = await setEnd(leaderA, '1.2', 2);
    expect(res.statusCode).toBe(200);
    const j = json(res) as { text: string; covered: string[] };
    expect(j.covered).toEqual(['1.1', '1.2']);
    expect(j.text).toBe('P1-L3 ~ P2-L5（約）');
    const [row] = await weeklyRows();
    expect(row).toMatchObject({ seg_id: '1.1', start_n: 2, end_seg_id_text: '1.2', end_n: 2 });
    const [log] = await audit('weekly.end');
    expect(log!.detail.before.end).toBeNull();
    expect(log!.detail.after.end).toMatchObject({ segment: '1.2', n: 2, page: 2, line: 5 });
  });

  it('終點在起點之前：400（中文訊息），資料不變', async () => {
    await setStart(leaderA, '1.2', 2);
    const before = await weeklyRows();
    const auditsBefore = (await audit('weekly.end')).length;
    for (const [seg, n] of [
      ['1.1', 3],
      ['1.2', 1],
    ] as const) {
      const res = await setEnd(leaderA, seg, n);
      expect(res.statusCode).toBe(400);
      expect(json(res).error).toContain('不可在起點');
    }
    expect(await weeklyRows()).toEqual(before);
    expect(await audit('weekly.end')).toHaveLength(auditsBefore);
  });

  it('終點與起點同一句可以（只研討一句）', async () => {
    await setStart(leaderA, '1.2', 2);
    expect((await setEnd(leaderA, '1.2', 2)).statusCode).toBe(200);
  });

  it('還沒有起點就設終點：400 請先設定起點', async () => {
    const res = await setEnd(leaderA, '1.2', 2);
    expect(res.statusCode).toBe(400);
    expect(json(res).error).toContain('請先設定本週起點');
  });

  it('新起點晚於舊終點：清除舊終點並在訊息說明', async () => {
    await setStart(leaderA, '1.1', 1);
    await setEnd(leaderA, '1.1', 2);
    const res = await setStart(leaderA, '1.2', 1);
    expect(res.statusCode).toBe(200);
    expect(json(res).message).toContain('已清除');
    expect((await weeklyRows())[0]).toMatchObject({ end_n: null, end_segment_id: null });
  });

  it('新起點仍在舊終點之前：保留終點', async () => {
    await setStart(leaderA, '1.1', 1);
    await setEnd(leaderA, '1.2', 3);
    await setStart(leaderA, '1.1', 3);
    expect((await weeklyRows())[0]).toMatchObject({ start_n: 3, end_n: 3 });
  });

  it('輸入驗證：經典不在班內 400、找不到的句／段 400、which 與 n 不合法 400', async () => {
    const bads: Array<Record<string, unknown>> = [
      { scripture: 'outside', segment: '9', n: 1, which: 'start' },
      { scripture: 'nope', segment: '1.1', n: 1, which: 'start' },
      { scripture: 'mini', segment: '1.1', n: 99, which: 'start' },
      { scripture: 'mini', segment: 'zzz', n: 1, which: 'start' },
      { scripture: 'mini', segment: '1.1', n: 0, which: 'start' },
      { scripture: 'mini', segment: '1.1', n: -1, which: 'start' },
      { scripture: 'mini', segment: '1.1', n: 1.5, which: 'start' },
      { scripture: 'mini', segment: '1.1', n: 'x', which: 'start' },
      { scripture: 'mini', segment: '1.1', n: 1, which: 'middle' },
      { scripture: 'mini', segment: '1.1', n: 1 },
      { scripture: 'mini', n: 1, which: 'start' },
      {},
    ];
    for (const b of bads) {
      const res = await put(leaderA, b);
      expect(res.statusCode, JSON.stringify(b)).toBe(400);
      expect(typeof json(res).error).toBe('string');
    }
    expect(await weeklyRows()).toHaveLength(0);
    // 本文不是物件
    const res = await leaderA.b.req({
      method: 'PUT',
      url: '/api/weekly',
      payload: '[1]',
      headers: {
        'content-type': 'application/json',
        origin: AUTH_BASE_URL,
        'x-csrf-token': leaderA.csrf,
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it('型別混淆：class／n／which 給陣列、物件、前導零、超大或負數 → 一律 400／404，絕不是 500', async () => {
    const base = { scripture: 'mini', segment: '1.1', n: 1, which: 'start' };
    // 任何怪值組合都不可造成 500（class 為空字串或 null 視為沒給，可以成功）
    const odd: unknown[] = [[1], [], { a: 1 }, '007', '1e3', 1e15, 1e9, -1, 0, 1.5, true, null, ''];
    for (const v of odd) {
      for (const key of ['class', 'n', 'which', 'segment', 'scripture']) {
        const res = await put(leaderA, { ...base, [key]: v });
        expect(res.statusCode, `${key}=${JSON.stringify(v)}`).toBeLessThan(500);
      }
    }
    await t.q('DELETE FROM weekly_study');
    // 明確的結果：class 的怪值是 404（找不到班），n 與 which 的怪值是 400；都不改資料
    for (const c of [[1], { a: 1 }, '007', 1e15, 1e9, -1, 'abc']) {
      expect((await put(leaderA, { ...base, class: c })).statusCode, JSON.stringify(c)).toBe(404);
    }
    for (const n of [[1], { a: 1 }, '1e3', 1e15, 1e9, -1, 0, 1.5, true, '']) {
      expect((await put(leaderA, { ...base, n })).statusCode, JSON.stringify(n)).toBe(400);
    }
    for (const which of [['start'], { a: 1 }, 'START', 'middle', 1, true, '']) {
      expect((await put(leaderA, { ...base, which })).statusCode, JSON.stringify(which)).toBe(400);
    }
    expect((await put(leaderA, { ...base, n: '007' })).statusCode).toBe(400); // 第 7 句不存在
    expect(await weeklyRows()).toHaveLength(0);
  });

  it('不在本班經典內（乙篇 Z1 屬同一部經典，仍可）；站主對沒有該經典的班：400', async () => {
    expect((await setStart(leaderA, 'Z1', 1)).statusCode).toBe(200);
    await t.q(`DELETE FROM class_scriptures WHERE class_id = $1`, [t.classes.b]);
    const res = await setStart(owner, '1.1', 1, { class: t.classes.b });
    expect(res.statusCode).toBe(400);
    await t.q(
      `INSERT INTO class_scriptures (class_id, scripture_id) SELECT $1, id FROM scriptures WHERE code='mini'`,
      [t.classes.b],
    );
  });
});

describe('PUT /api/weekly：速率限制', () => {
  it('超過上限回 429，且依登入者分桶（不影響別人）', async () => {
    const small = await startAdminEnv({
      deps: { weeklyRateLimit: { max: 3, timeWindowMs: 60_000 } },
    });
    try {
      const a = await small.login(EMAILS.leaderA);
      const b = await small.login(EMAILS.leaderB);
      const send = (s: Session) =>
        put(s, { scripture: 'mini', segment: '1.1', n: 1, which: 'start' });
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) codes.push((await send(a)).statusCode);
      expect(codes.slice(3)).toEqual([429, 429]);
      expect((await send(b)).statusCode).not.toBe(429);
    } finally {
      await small.close();
    }
  });
});

describe('後台輸入頁-行（POST /admin/classes/:id/weekly/range）', () => {
  const A = () => t.classes.a;
  const typed = (s: Session, form: Record<string, string>, cls = A()) =>
    s.post(`/admin/classes/${cls}/weekly/range`, { scripture: 'mini', ...form });

  it('輸入 5-4 與 6-2：伺服器解析成句，PRG 後頁面顯示解析到的頁行與句首', async () => {
    const res = await typed(leaderA, { start: '5-4', end: '6-2' });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe(`/admin/classes/${A()}`);
    const [row] = await weeklyRows();
    expect(row).toMatchObject({ seg_id: 'Z1', start_n: 1, end_seg_id_text: 'Z1', end_n: 2 });
    const page = (await leaderA.get(String(res.headers.location))).body;
    expect(page).toContain('class="flash flash-ok"');
    expect(page).toContain('P5-L4');
    expect(page).toContain('乙段第一句');
    expect(page).toContain('P5-L4 ~ P6-L2（約）');
    const [log] = await audit('weekly.range');
    expect(log!.detail.after).toMatchObject({ start: { n: 1 }, end: { n: 2 } });
    expect(log!.detail.typed).toMatchObject({ start: '5-4', end: '6-2' });
  });

  it('解析規則：起點取碰到該行的第一句，終點取句首在該行之前（含）的最後一句', async () => {
    // 1.1 的 n2 在 P1-L3、n3 在 P1-L5：第 4 行落在 n2 的涵蓋範圍內
    await typed(leaderA, { start: '1-4', end: '1-4' });
    expect((await weeklyRows())[0]).toMatchObject({ start_n: 2, end_n: 2 });
    // 第 1 行剛好是 n1 的句首
    await typed(leaderA, { start: 'P1-L1', end: '1-13' });
    expect((await weeklyRows())[0]).toMatchObject({ start_n: 1, end_seg_id_text: '1.1', end_n: 3 });
  });

  it('只填起點或只填終點；兩個都空 400', async () => {
    expect((await typed(leaderA, { start: '2-1' })).statusCode).toBe(303);
    expect((await weeklyRows())[0]).toMatchObject({ seg_id: '1.2', start_n: 1, end_n: null });
    expect((await typed(leaderA, { end: '3-2' })).statusCode).toBe(303);
    expect((await weeklyRows())[0]).toMatchObject({ end_seg_id_text: '1.2', end_n: 3 });
    expect((await typed(leaderA, { start: '', end: '  ' })).statusCode).toBe(400);
  });

  it('格式錯誤、行超出 1–14、該頁沒有原文、終點在起點前：400，錯誤訊息直接顯示在頁面上', async () => {
    const forms: Array<Record<string, string>> = [
      { start: 'abc' },
      { start: '5' },
      { start: '5-0' },
      { start: '5-15' },
      { start: '0-3' },
      { end: '5-x' },
      { start: '99-1' },
      { start: '1-4', end: '1-2' },
    ];
    for (const form of forms) {
      const res = await typed(leaderA, form);
      expect(res.statusCode, JSON.stringify(form)).toBe(400);
      expect(res.body).toContain('class="flash flash-error"');
    }
    expect(await weeklyRows()).toHaveLength(0);
  });

  describe('提示訊息（cookie 上限 240 字）、回顯與找不到的原因', () => {
    const LONG = '甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥天地玄黃宇宙洪荒日月';
    beforeAll(async () => {
      // Z1 之後再加三句：最壞的頁碼（4 位數）、止觀式的「約（可能差數行）」、40 字句首；9990 頁只有一句在第 5 行
      const rows: Array<[number, number, number, boolean, string]> = [
        [3, 9998, 13, true, LONG.slice(0, 20) + LONG.slice(0, 20)],
        [4, 9999, 13, true, LONG.slice(0, 20) + LONG.slice(0, 20)],
        [5, 9990, 5, false, '孤句'],
      ];
      for (const [n, page, line, rough, excerpt] of rows) {
        await t.q(
          `INSERT INTO segment_sentences (segment_id, n, page, line, approx, by_range, excerpt)
           SELECT id, $1::int, $2::int, $3::int, true, $4::boolean, $5 FROM segments WHERE seg_id = 'Z1'`,
          [n, page, line, rough, excerpt],
        );
      }
    });
    afterAll(async () => {
      await t.q(`DELETE FROM segment_sentences WHERE n >= 3 AND page >= 9990`);
    });
    const flashOf = async (res: { headers: Record<string, unknown> }) =>
      (await leaderA.get(String(res.headers.location))).body;

    it('最壞輸入（4 位數頁碼、空白、止觀式「約（可能差數行）」、40 字句首、清除舊終點的說明）：重要說明不被截斷，回顯的是正規化的頁-行', async () => {
      await typed(leaderA, { start: '1-1', end: '1-13' });
      const res = await typed(leaderA, { start: '  p 9998 - l 13  ' });
      expect(res.statusCode).toBe(303);
      const body = await flashOf(res);
      expect(body).toContain('原本的終點在新的起點之前，已清除');
      expect(body).toContain('起點輸入 P9998-L13 → 解析為 約（可能差數行） P9998-L13「');
      expect(body).toContain(`${LONG.slice(0, 15)}…」`); // 句首只留 15 字，且完整顯示（沒有被截）
      expect(body).not.toContain('p 9998'); // 不回顯原始輸入
      expect(body).not.toContain('l 13');
    });

    it('起訖都輸入最壞值：兩段解析結果都完整顯示（整則訊息不超過 240 字）', async () => {
      const res = await typed(leaderA, { start: 'P9998-L13', end: ' 9999 -  13 ' });
      const body = await flashOf(res);
      const msg = /class="flash flash-ok"[^>]*>\s*([\s\S]*?)\s*<\/(?:p|div)>/.exec(body)?.[1] ?? '';
      expect([...msg.replace(/<[^>]*>/g, '').trim()].length).toBeLessThanOrEqual(240);
      expect(body).toContain('起點輸入 P9998-L13 → 解析為');
      expect(body).toContain('終點輸入 P9999-L13 → 解析為 約（可能差數行） P9999-L13「');
      expect(body).toContain(`${LONG.slice(0, 15)}…」`);
      expect(body).toContain('P9998-L13 ~ P9999-L13（約；可能差數行）');
    });

    it('舊式整段加終點：「起點已改為該段第一句」的說明排在解析結果前面，不會被截掉', async () => {
      await leaderA.post(`/admin/classes/${A()}/weekly`, { scripture: 'mini', segment: 'Z1' });
      const res = await typed(leaderA, { end: '9999-13' });
      const body = await flashOf(res);
      expect(body).toContain('原本只指定整段，起點已改為該段第一句');
      expect(body.indexOf('原本只指定整段')).toBeLessThan(body.indexOf('解析為'));
      expect(body).toContain('終點輸入 P9999-L13 → 解析為');
    });

    it('格式錯誤的輸入只回顯前 12 個字，且經過跳脫（<img onerror=x> 不會變成標籤）', async () => {
      const evil = '<img onerror=x>' + 'A'.repeat(300);
      for (const form of [{ start: evil }, { end: evil }] as Array<Record<string, string>>) {
        const res = await typed(leaderA, form);
        expect(res.statusCode).toBe(400);
        expect(res.body).not.toContain('<img onerror');
        expect(res.body).toContain('&lt;img onerror');
        expect(res.body).not.toContain('A'.repeat(20));
      }
      // 成功路徑的訊息不含任何原始輸入；經典欄位放標籤也不會被反射
      const bad = await typed(leaderA, { scripture: '<img onerror=x>', start: '1-1' });
      expect(bad.statusCode).toBe(400);
      expect(bad.body).not.toContain('<img onerror');
    });

    it('輸入的行在該頁第一句之前：說明這一點並指出第一句的頁-行，不再說「找不到原文」', async () => {
      // 9990 頁只有一句（P9990-L5），前一頁也沒有句子：終點 9990-2 找不到可當終點的句子
      const res = await typed(leaderA, { start: '1-1', end: '9990-2' });
      expect(res.statusCode).toBe(400);
      expect(res.body).toContain('在第 9990 頁第一句（P9990-L5）之前');
      expect(res.body).not.toContain('找不到第 9990 頁的原文');
      // 真的沒有原文的頁仍是原本的訊息
      const none = await typed(leaderA, { start: '8888-1' });
      expect(none.statusCode).toBe(400);
      expect(none.body).toContain('找不到第 8888 頁的原文');
      // 起點在第一句之前沒有問題：從第一句開始
      expect((await typed(leaderA, { start: '9990-2' })).statusCode).toBe(303);
    });
  });

  it('權限：成員 403、他班班長 404、訪客導向登入、站主可以；缺 CSRF 403', async () => {
    expect((await typed(memberA, { start: '1-1' })).statusCode).toBe(403);
    expect((await typed(leaderB, { start: '1-1' })).statusCode).toBe(404);
    expect((await typed(owner, { start: '1-1' })).statusCode).toBe(303);
    const noCsrf = await leaderA.post(
      `/admin/classes/${A()}/weekly/range`,
      { scripture: 'mini', start: '1-1' },
      { csrf: null },
    );
    expect(noCsrf.statusCode).toBe(403);
    const guest = await t.env.browser().get(`/admin/classes/${A()}`);
    expect([302, 401]).toContain(guest.statusCode);
  });
});

describe('舊式（只指定整段）的設定仍可用', () => {
  it('POST /weekly 設整段：start_n 為空；顯示為整段；稍後設終點時起點改為該段第一句', async () => {
    await leaderA.post(`/admin/classes/${t.classes.a}/weekly`, {
      scripture: 'mini',
      segment: '1.2',
    });
    expect((await weeklyRows())[0]).toMatchObject({ seg_id: '1.2', start_n: null, end_n: null });
    const scripture = (await leaderA.get('/mini/')).body;
    expect(scripture).toContain('〈第一之二〉整段');
    const seg = (await leaderA.get('/mini/1.2/')).body;
    expect(seg.match(/data-wk="/g)?.length).toBe(3); // 整段三句都在範圍內
    const res = await setEnd(leaderA, '1.2', 2);
    expect(res.statusCode).toBe(200);
    expect(json(res).message).toContain('起點已改為該段第一句');
    expect((await weeklyRows())[0]).toMatchObject({ start_n: 1, end_n: 2 });
  });
});

describe('範圍的顯示', () => {
  beforeEach(async () => {
    await setStart(leaderA, '1.1', 2);
    await setEnd(leaderA, '1.2', 2);
  });

  it('入口頁卡片：範圍文字、連到起點那一句（#s=N）', async () => {
    const home = (await leaderA.get('/')).body;
    expect(home).toContain('P1-L3 ~ P2-L5（約）');
    expect(home).toContain('href="/mini/1.1/#s=2"');
    // 乙班沒有設定
    expect((await leaderB.get('/')).body).not.toContain('P1-L3 ~ P2-L5');
  });

  it('經典首頁橫幅與科判樹：每個被範圍涵蓋的段都有標示，範圍外的沒有', async () => {
    const body = (await leaderA.get('/mini/')).body;
    expect(body).toContain('class="weekly-banner"');
    expect(body).toContain('P1-L3 ~ P2-L5（約）');
    expect(body.split('kp-tag kp-tag-week')).toHaveLength(3); // 1.1 與 1.2
    expect((await leaderB.get('/mini/')).body).not.toContain('kp-tag-week');
  });

  it('段落頁抽屜的科判樹同樣標示涵蓋的每一段', async () => {
    const body = (await leaderA.get('/mini/1.2/')).body;
    expect(body.split('kp-tag kp-tag-week')).toHaveLength(3);
  });

  it('原文：範圍內每一句有 data-wk；起點是 start 並帶「本週起」標籤；範圍外的沒有', async () => {
    const a = (await leaderA.get('/mini/1.1/')).body;
    // 1.1：n1 在範圍外，n2（起點）、n3 在範圍內
    expect(a).toMatch(/data-n="1"[^>]*data-a="0">(?!<span class="wk-tag")/);
    expect(a).not.toMatch(/data-n="1"[^>]*data-wk/);
    expect(a).toMatch(/data-n="2"[^>]*data-wk="start"><span class="wk-tag">本週起<\/span>/);
    expect(a).toMatch(/data-n="3"[^>]*data-wk="in"/);
    const b = (await leaderA.get('/mini/1.2/')).body;
    // 1.2：n1、n2 在範圍內（n2 是終點），n3 在範圍外；沒有「本週起」標籤
    expect(b).toMatch(/data-n="1"[^>]*data-wk="in"/);
    expect(b).toMatch(/data-n="2"[^>]*data-wk="in"/);
    expect(b).not.toMatch(/data-n="3"[^>]*data-wk/);
    expect(b).not.toContain('wk-tag');
    // 範圍外的段落（乙篇 Z1）完全沒有標示
    expect((await leaderA.get('/mini/Z1/')).body).not.toContain('data-wk');
  });

  it('meta description 取自未標示的原文：起點所在段的摘要不含「本週起」', async () => {
    const leaderPage = (await leaderA.get('/mini/1.1/')).body;
    expect(leaderPage).toContain('<span class="wk-tag">本週起</span>'); // 頁面本身有標籤
    const metas = [
      ...leaderPage.matchAll(
        /<meta (?:name="description"|property="og:description") content="([^"]*)"/g,
      ),
    ].map((m) => m[1]!);
    expect(metas).toHaveLength(2);
    for (const m of metas) {
      expect(m).not.toContain('本週起');
      expect(m).toContain('甲乙丙'); // 取自原文的第一句
    }
    // 沒有設定範圍的班（與訪客）看到的摘要完全相同
    const plainMetas = [
      ...(await leaderB.get('/mini/1.1/')).body.matchAll(
        /<meta (?:name="description"|property="og:description") content="([^"]*)"/g,
      ),
    ].map((m) => m[1]!);
    expect(metas).toEqual(plainMetas);
  });

  it('本文未被改動：標示只加屬性與標籤，原文文字不變', async () => {
    const plain = (await leaderB.get('/mini/1.1/')).body;
    const marked = (await leaderA.get('/mini/1.1/')).body;
    const strip = (h: string) =>
      h
        .replace(/<span class="wk-tag">本週起<\/span>/g, '')
        .replace(/ data-wk="(start|in)"/g, '')
        .replace(/<input[^>]*>/g, '');
    const core = (h: string) => /id="yuanwen-content">([\s\S]*?)<\/div>/.exec(h)![1];
    expect(strip(core(marked)!)).toBe(core(plain)!);
  });

  it('段落頁：班長看到「設為本週起點／終點」，一般成員與訪客沒有；顯示頁行切換各人都有', async () => {
    const leader = (await leaderA.get('/mini/1.1/')).body;
    expect(leader).toContain('設為本週起點');
    expect(leader).toContain('設為本週終點');
    expect(leader).toContain('顯示頁行');
    // 按鈕一直可聚焦：用 aria-disabled 而不是 disabled，並指向 #pl-live 說明
    const btn = /<button[^>]*id="wk-set-start"[^>]*>/.exec(leader)![0];
    expect(btn).toContain('aria-disabled="true"');
    expect(btn).toContain('aria-describedby="pl-live"');
    expect(btn).not.toMatch(/\sdisabled[\s>=]/);
    expect(leader).toContain('id="pl-live"');
    const member = (await memberA.get('/mini/1.1/')).body;
    expect(member).not.toContain('設為本週起點');
    expect(member).toContain('顯示頁行');
    const guest = (await t.env.browser().get('/mini/1.1/')).body;
    expect(guest).not.toContain('設為本週起點');
    // 他班班長在這個班級的頁面上不算班長（cookie 班級是自己班）
    expect((await leaderB.get('/mini/1.1/')).body).toContain('設為本週起點');
  });

  it('清除後所有標示消失', async () => {
    await leaderA.post(`/admin/classes/${t.classes.a}/weekly/clear`, { scripture: 'mini' });
    expect((await leaderA.get('/mini/1.1/')).body).not.toContain('data-wk');
    expect((await leaderA.get('/mini/')).body).not.toContain('weekly-banner');
    expect((await leaderA.get('/')).body).toContain('班長尚未設定本週研討');
  });
});

describe('重新匯入不得默默弄壞班長設定的範圍', () => {
  it('端點的句子在新資料中不見：匯入被拒絕並指出是哪個班；清除後可匯入，且重新估算頁行', async () => {
    await setStart(leaderA, '1.1', 2);
    await setEnd(leaderA, '1.2', 2);
    // 迷你經典的原文沒有句號：重新匯入後這些句子都不存在
    const blocked = await importScripture(t.env.db.pool, { dataDir: FIXTURE_DIR, code: 'mini' });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.errors.join('\n')).toMatch(/甲班.*起點的句子已不存在/);
    expect(await weeklyRows()).toHaveLength(1); // 沒有任何寫入（整筆回滾）
    expect(Number((await t.q('SELECT count(*)::int AS n FROM segment_sentences'))[0]!.n)).toBe(
      SENT.length,
    );

    await leaderA.post(`/admin/classes/${t.classes.a}/weekly/clear`, { scripture: 'mini' });
    const ok = await importScripture(t.env.db.pool, { dataDir: FIXTURE_DIR, code: 'mini' });
    expect(ok.ok).toBe(true);
  });

  it('舊式（整段）的設定不受影響', async () => {
    await leaderA.post(`/admin/classes/${t.classes.a}/weekly`, {
      scripture: 'mini',
      segment: '1.2',
    });
    const res = await importScripture(t.env.db.pool, { dataDir: FIXTURE_DIR, code: 'mini' });
    expect(res.ok).toBe(true);
    expect((await weeklyRows())[0]).toMatchObject({ seg_id: '1.2', start_n: null });
  });
});
