import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runImportCommand } from '../../src/importer/command.js';
import { createTestDatabase, type TestDatabase } from '../helpers/db.js';
import { FIXTURE_DIR, REAL_DATA_DIR, copyScripture, count } from '../helpers/importer.js';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.drop();
});

function run(argv: string[], env: Record<string, string | undefined>) {
  const out: string[] = [];
  const err: string[] = [];
  return runImportCommand(argv, env, { out: (s) => out.push(s), err: (s) => err.push(s) }).then(
    (code) => ({ code, out: out.join('\n'), err: err.join('\n') }),
  );
}
const env = () => ({ DATABASE_URL: db.url, DATA_DIR: FIXTURE_DIR });

describe('匯入指令（runImportCommand）', () => {
  it('缺 --scripture：顯示用法、結束代碼 2', async () => {
    const r = await run([], env());
    expect(r.code).toBe(2);
    expect(r.err).toContain('--scripture');
  });

  it.each(['../x', 'a/b', '..', 'Mini', '-x', ''])(
    '不合法的經典代號 %j：結束代碼 2，不讀取任何檔案',
    async (code) => {
      const r = await run([`--scripture=${code}`], env());
      expect(r.code).toBe(2);
    },
  );

  it('缺 DATABASE_URL：指出變數名稱、結束代碼 2', async () => {
    const r = await run(['--scripture', 'mini'], { DATA_DIR: FIXTURE_DIR });
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/DATABASE_URL：必須設定/);
  });

  it('不需要 BASE_URL、SESSION_SECRET 等其他設定', async () => {
    const r = await run(['--scripture', 'mini', '--dry-run'], env());
    expect(r.code).toBe(0);
  });

  it('--dry-run：輸出報告（標明試跑），資料庫不變', async () => {
    const r = await run(['--scripture', 'mini', '--dry-run'], env());
    expect(r.code).toBe(0);
    expect(r.out).toContain('試跑');
    expect(r.out).toContain('內容（segment_layer_content）：新增 7、更新 0、未變 0、刪除 0');
    expect(await count(db.pool, 'scriptures')).toBe(0);
  });

  it('實際匯入：成功代碼 0，報告含各層段數；再跑一次顯示新增 0、更新 0、刪除 0', async () => {
    const a = await run(['--scripture', 'mini'], env());
    expect(a.code).toBe(0);
    expect(a.out).not.toContain('試跑');
    expect(a.out).toMatch(/jiangji（講記）：1 段、2 筆/);
    expect(await count(db.pool, 'segments')).toBe(3);
    const b = await run(['--scripture', 'mini'], env());
    expect(b.out).toMatch(/合計：新增 0、更新 0、未變 \d+、刪除 0/);
  });

  it('驗證失敗：非零結束、列出全部錯誤、資料庫不變', async () => {
    const src = copyScripture(FIXTURE_DIR, 'mini');
    try {
      const a = src.readJson('segments', '1.2.json');
      delete a.yuanwen.source.version;
      src.writeJson('segments/1.2.json', a);
      const z = src.readJson('segments', 'Z1.json');
      z.id = 'Zx';
      src.writeJson('segments/Z1.json', z);
      const before = await count(db.pool, 'segment_layer_content');
      const r = await run(['--scripture', 'mini'], { DATABASE_URL: db.url, DATA_DIR: src.dataDir });
      expect(r.code).toBe(1);
      expect(r.err).toMatch(/驗證失敗，共 2 個錯誤/);
      expect(r.err).toContain('source 缺少 version');
      expect(r.err).toContain('檔名不符');
      expect(await count(db.pool, 'segment_layer_content')).toBe(before);
    } finally {
      src.cleanup();
    }
  });
});

describe('以獨立程序執行（node 程序的結束代碼）', () => {
  const tsx = join(import.meta.dirname, '..', '..', 'node_modules', '.bin', 'tsx');
  const script = join(import.meta.dirname, '..', '..', 'src', 'cli', 'import.ts');
  const spawn = (args: string[], dataDir: string) =>
    spawnSync(tsx, [script, ...args], {
      env: { PATH: process.env.PATH, DATABASE_URL: db.url, DATA_DIR: dataDir },
      encoding: 'utf8',
    });

  it('成功時結束代碼 0；失敗時非零且錯誤在 stderr', () => {
    const okRun = spawn(['--scripture', 'mini', '--dry-run'], FIXTURE_DIR);
    expect(okRun.status).toBe(0);
    expect(okRun.stdout).toContain('匯入報告：mini');
    const bad = spawn(['--scripture', 'nope'], FIXTURE_DIR);
    expect(bad.status).not.toBe(0);
    expect(bad.stderr).toContain('驗證失敗');
  });

  it('npm script 與真實資料的試跑', () => {
    const r = spawn(['--scripture', 'lamrim', '--dry-run'], REAL_DATA_DIR);
    expect(r.stderr.slice(0, 2000)).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('段（segments）：新增 426、更新 0');
  });
});
