import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EMAILS, startAdminEnv, type AdminEnv, type Session } from '../helpers/adminEnv.js';

/** M6-10…M6-13：入口頁、經典首頁、段落頁依登入者班級呈現。 */
let t: AdminEnv;
let owner: Session;
let memberA: Session;
let memberB: Session;
let loner: Session;
let multi: Session; // 屬甲、乙兩班
let visitor: Session['b'];
let layerIds: Record<string, number>;

beforeAll(async () => {
  t = await startAdminEnv();
  await t.q(`INSERT INTO users (email, display_name) VALUES ('multi@example.com','兩班同學')`);
  const multiId = Number(
    (await t.q(`SELECT id FROM users WHERE email='multi@example.com'`))[0]!.id,
  );
  await t.q(
    `INSERT INTO class_members (class_id, user_id, role) VALUES ($1,$3,'member'),($2,$3,'member')`,
    [t.classes.a, t.classes.b, multiId],
  );
  owner = await t.login(EMAILS.owner);
  memberA = await t.login(EMAILS.memberA);
  memberB = await t.login(EMAILS.memberB);
  loner = await t.login(EMAILS.loner);
  multi = await t.login('multi@example.com');
  visitor = t.env.browser();
  layerIds = Object.fromEntries(
    (
      await t.q(
        `SELECT id, code FROM layers WHERE scripture_id = (SELECT id FROM scriptures WHERE code='mini')`,
      )
    ).map((r) => [r.code, Number(r.id)]),
  );
  // 甲班本週：1.1；乙班本週：Z1（兩班獨立）
  await owner.post(`/admin/classes/${t.classes.a}/weekly`, { scripture: 'mini', segment: '1.1' });
  await owner.post(`/admin/classes/${t.classes.b}/weekly`, { scripture: 'mini', segment: 'Z1' });
});
afterAll(async () => {
  await t.close();
});

const weeklyBadge = 'kp-tag kp-tag-week';

describe('本週研討的顯示（M6-10）', () => {
  it('同班成員：入口頁「本週研討」顯示該段並可一鍵進入', async () => {
    const body = (await memberA.get('/')).body;
    expect(body).toContain('本週研討');
    expect(body).toContain('href="/mini/1.1/"');
    expect(body).toContain('第一之一');
    expect(body).not.toContain('href="/mini/Z1/"');
  });

  it('不同班的成員看到各自班的設定', async () => {
    const body = (await memberB.get('/')).body;
    expect(body).toContain('href="/mini/Z1/"');
    expect(body).toContain('乙一');
    expect(body).not.toContain('href="/mini/1.1/"');
  });

  it('經典首頁頂部有本週研討橫幅，科判樹該節點有標示；其他節點沒有', async () => {
    const a = (await memberA.get('/mini/')).body;
    expect(a).toContain('class="weekly-banner"');
    expect(a).toMatch(/本週研討：<a href="\/mini\/1\.1\/">〈第一之一〉整段<\/a>/);
    expect(a.split(weeklyBadge)).toHaveLength(2); // 剛好一個標示
    expect(a).toMatch(/href="\/mini\/1\.1\/"[\s\S]{0,300}kp-tag kp-tag-week/);
    const b = (await memberB.get('/mini/')).body;
    expect(b).toMatch(/本週研討：<a href="\/mini\/Z1\/">〈乙一〉整段<\/a>/);
    expect(b).not.toMatch(
      /href="\/mini\/1\.1\/"[^<]*<[^>]*>[^<]*<[^>]*>[^<]*<[^>]*>[^<]*<[^>]*>[^<]*kp-tag-week/,
    );
  });

  it('訪客與無班級者看不到任何本週標記', async () => {
    for (const body of [
      (await visitor.get('/')).body,
      (await loner.get('/')).body,
      (await visitor.get('/mini/')).body,
      (await loner.get('/mini/')).body,
    ]) {
      expect(body).not.toContain('本週研討');
      expect(body).not.toContain('kp-tag-week');
      expect(body).not.toContain('weekly-banner');
    }
    // 站主未加入任何班級，同樣沒有
    expect((await owner.get('/mini/')).body).not.toContain('weekly-banner');
  });

  it('清除後標記消失；封存班級後該班成員看不到', async () => {
    await owner.post(`/admin/classes/${t.classes.b}/weekly/clear`, { scripture: 'mini' });
    expect((await memberB.get('/mini/')).body).not.toContain('weekly-banner');
    expect((await memberB.get('/')).body).toContain('班長尚未設定本週研討範圍');
    await owner.post(`/admin/classes/${t.classes.b}/weekly`, { scripture: 'mini', segment: 'Z1' });
  });

  it('段落頁的科判目錄抽屜也標示本週研討段', async () => {
    const body = (await memberA.get('/mini/1.2/')).body;
    expect(body).toContain(weeklyBadge);
    expect((await visitor.get('/mini/1.2/')).body).not.toContain(weeklyBadge);
  });
});

describe('多班切換與 cookie（M6-11）', () => {
  it('預設第一個班；?cls= 切換後以 cookie 記憶，之後不帶參數仍是該班', async () => {
    const first = (await multi.get('/')).body;
    expect(first).toMatch(/<option value="\d+" selected>\s*甲班/);
    expect(first).toContain('href="/mini/1.1/"');

    const res = await multi.get(`/?cls=${t.classes.b}`);
    expect(res.body).toMatch(/<option value="\d+" selected>\s*乙班/);
    expect(res.body).toContain('href="/mini/Z1/"');
    const setCookie = ([] as string[])
      .concat(res.headers['set-cookie'] as string[])
      .find((c) => c.startsWith('cls='))!;
    expect(setCookie).toContain(`cls=${t.classes.b}`);
    expect(setCookie).toMatch(/Path=\//i);
    expect(setCookie).toMatch(/SameSite=Lax/i);

    const again = (await multi.get('/')).body;
    expect(again).toMatch(/<option value="\d+" selected>\s*乙班/);
    expect(again).toContain('href="/mini/Z1/"');
    expect(again).not.toContain('href="/mini/1.1/"');
    // 經典首頁的標示也跟著所選班級走
    expect((await multi.get('/mini/')).body).toMatch(/本週研討：<a href="\/mini\/Z1\/">/);
    // 換回
    await multi.get(`/?cls=${t.classes.a}`);
    expect((await multi.get('/mini/')).body).toMatch(/本週研討：<a href="\/mini\/1\.1\/">/);
  });

  it('非自己所屬班級的 cls（query 或 cookie）被忽略，也不寫入 cookie', async () => {
    const res = await memberA.get(`/?cls=${t.classes.b}`);
    expect(res.body).toMatch(/甲班/);
    expect(res.body).toContain('href="/mini/1.1/"');
    expect(res.body).not.toContain('href="/mini/Z1/"');
    expect(
      ([] as string[])
        .concat((res.headers['set-cookie'] as string[]) ?? [])
        .some((c) => c.startsWith('cls=')),
    ).toBe(false);
    const forged = await t.env.app.inject({
      method: 'GET',
      url: '/',
      headers: {
        cookie: `${[...memberA.b.jar.values()].map((c) => `${c.name}=${c.value}`).join('; ')}; cls=${t.classes.b}`,
      },
    });
    expect(forged.body).toContain('href="/mini/1.1/"');
    expect(forged.body).not.toContain('href="/mini/Z1/"');
    for (const junk of ['abc', '-1', '0', '99999999999999999999', '1;2']) {
      expect((await memberA.get(`/?cls=${encodeURIComponent(junk)}`)).statusCode).toBe(200);
    }
  });

  it('訪客帶 cls 不會看到任何班級資料', async () => {
    const body = (await visitor.get(`/?cls=${t.classes.a}`)).body;
    expect(body).not.toContain('本週研討');
    expect(body).not.toContain('甲班');
  });
});

describe('班級層設定（M6-12）', () => {
  const tabsOf = (body: string) =>
    [...body.matchAll(/role="tab"[^>]*data-layer="([a-z0-9]+)"/g)]
      .map((m) => m[1])
      .filter((c) => c !== 'notes' && c !== 'comments');
  const setLayers = (cls: number, codes: string[]) =>
    owner.post(`/admin/classes/${cls}/books`, {
      scripture: 'mini',
      layer: codes.map((c) => String(layerIds[c])),
    });

  it('沒有任何勾選：同訪客預設（公開預設的層；講記非公開預設）', async () => {
    expect(tabsOf((await memberA.get('/mini/1.1/')).body)).toEqual(
      tabsOf((await visitor.get('/mini/1.1/')).body),
    );
    expect(tabsOf((await visitor.get('/mini/1.1/')).body)).toEqual(['hezhu']);
  });

  it('站主勾選「原文、講記」：該班成員只有講記分頁；未勾選的合註內容不在 HTML 中；其他班與訪客不受影響', async () => {
    expect((await setLayers(t.classes.a, ['yuanwen', 'jiangji'])).statusCode).toBe(303);
    const a = (await memberA.get('/mini/1.1/')).body;
    expect(tabsOf(a)).toEqual(['jiangji']);
    expect(a).toContain('講一');
    expect(a).not.toContain('supannotation-ba');
    expect(a).not.toContain('data-layer="hezhu"');
    // 延後載入的片段端點也遵守
    expect((await memberA.get('/mini/1.1/layer/hezhu/?fragment=1')).statusCode).toBe(404);
    expect((await memberA.get('/mini/1.1/layer/jiangji/?fragment=1')).statusCode).toBe(200);

    const b = (await memberB.get('/mini/1.1/')).body;
    expect(b).toContain('supannotation-ba');
    expect(b).not.toContain('講一');
    const v = (await visitor.get('/mini/1.1/')).body;
    expect(v).toContain('supannotation-ba');
    expect(v).not.toContain('講一');
    expect((await visitor.get('/mini/1.1/layer/jiangji/?fragment=1')).statusCode).toBe(404);
  });

  it('只勾選原文：右欄沒有對照層；整個班級設定清除後回到公開預設', async () => {
    await setLayers(t.classes.a, ['yuanwen']);
    const a = (await memberA.get('/mini/1.1/')).body;
    expect(tabsOf(a)).toEqual([]);
    expect(a).not.toContain('data-layer="hezhu"');
    expect(a).toContain('甲乙'); // 原文仍在左欄
    await owner.post(`/admin/classes/${t.classes.a}/books`, { scripture: 'mini' });
    expect(tabsOf((await memberA.get('/mini/1.1/')).body)).toEqual(['hezhu']);
  });

  it('多班成員依「目前選定的班級」決定層', async () => {
    await setLayers(t.classes.b, ['yuanwen', 'jiangji']);
    await multi.get(`/?cls=${t.classes.b}`);
    expect(tabsOf((await multi.get('/mini/1.1/')).body)).toEqual(['jiangji']);
    await multi.get(`/?cls=${t.classes.a}`);
    expect(tabsOf((await multi.get('/mini/1.1/')).body)).toEqual(['hezhu']);
    await owner.post(`/admin/classes/${t.classes.b}/books`, { scripture: 'mini' });
  });

  it('停用的層（is_enabled=false）即使班級勾選也不顯示', async () => {
    await setLayers(t.classes.a, ['yuanwen', 'hezhu', 'jiangji']);
    await t.q(`UPDATE layers SET is_enabled = false WHERE id = $1`, [layerIds.jiangji]);
    try {
      expect(tabsOf((await memberA.get('/mini/1.1/')).body)).toEqual(['hezhu']);
    } finally {
      await t.q(`UPDATE layers SET is_enabled = true WHERE id = $1`, [layerIds.jiangji]);
      await owner.post(`/admin/classes/${t.classes.a}/books`, { scripture: 'mini' });
    }
  });
});

describe('站主與無班級者（M6-13）', () => {
  it('站主未加入任何班級仍可看全部啟用的層', async () => {
    const body = (await owner.get('/mini/1.1/')).body;
    expect(body).toContain('supannotation-ba');
    expect(body).toContain('講一');
  });

  it('站主即使被某班勾選限制也看全部（站主不受班級設定影響）', async () => {
    await owner.post(`/admin/classes/${t.classes.a}/books`, {
      scripture: 'mini',
      layer: String(layerIds.yuanwen),
    });
    await t.q(`INSERT INTO class_members (class_id, user_id) VALUES ($1,$2)`, [
      t.classes.a,
      t.ids.owner,
    ]);
    try {
      const body = (await owner.get('/mini/1.1/')).body;
      expect(body).toContain('supannotation-ba');
      expect(body).toContain('講一');
    } finally {
      await t.q(`DELETE FROM class_members WHERE class_id=$1 AND user_id=$2`, [
        t.classes.a,
        t.ids.owner,
      ]);
      await owner.post(`/admin/classes/${t.classes.a}/books`, { scripture: 'mini' });
    }
  });

  it('班級未選研讀經典的成員仍可讀公開經典；入口頁沒有「班級研讀的經典」', async () => {
    await t.q(`DELETE FROM class_scriptures WHERE class_id = $1`, [t.classes.b]);
    const body = (await memberB.get('/')).body;
    expect(body).not.toContain('班級研讀的經典');
    expect(body).toContain('href="/mini/"');
    expect((await memberB.get('/mini/1.1/')).statusCode).toBe(200);
    await t.q(
      `INSERT INTO class_scriptures (class_id, scripture_id) SELECT $1, id FROM scriptures WHERE code='mini'`,
      [t.classes.b],
    );
  });

  it('非公開經典：只有站主與研讀它的班級成員讀得到；其他人與訪客 404', async () => {
    await t.q(`UPDATE scriptures SET is_public = false WHERE code = 'mini'`);
    try {
      expect((await visitor.get('/mini/')).statusCode).toBe(404);
      expect((await loner.get('/mini/1.1/')).statusCode).toBe(404);
      expect((await owner.get('/mini/1.1/')).statusCode).toBe(200);
      expect((await memberA.get('/mini/1.1/')).statusCode).toBe(200);
      await t.q(`DELETE FROM class_scriptures WHERE class_id = $1`, [t.classes.b]);
      expect((await memberB.get('/mini/1.1/')).statusCode).toBe(404);
    } finally {
      await t.q(`UPDATE scriptures SET is_public = true WHERE code = 'mini'`);
      await t.q(
        `INSERT INTO class_scriptures (class_id, scripture_id) SELECT $1, id FROM scriptures WHERE code='mini' ON CONFLICT DO NOTHING`,
        [t.classes.b],
      );
    }
  });
});
