import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { runImportCommand } from '../../src/importer/command.js';
import { createTestDatabase, type TestDatabase } from '../helpers/db.js';
import { FIXTURE_DIR, REPO_ROOT } from '../helpers/importer.js';

/**
 * M7 驗收 2–6：以真實 PostgreSQL、本機產生的 age 金鑰、rclone「local」遠端當作雲端，
 * 端到端執行 scripts/backup.sh 與 scripts/restore.sh（POSIX sh）。
 * 缺工具（pg_dump、pg_restore、age、rclone）時略過；CI 設 REQUIRE_BACKUP_TOOLS=1 則改為失敗。
 */
const SCRIPTS = join(REPO_ROOT, 'scripts');
const TOOLS = ['pg_dump', 'pg_restore', 'psql', 'age', 'age-keygen', 'rclone'];
const have = (cmd: string) => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;
const missing = TOOLS.filter((t) => !have(t));
if (missing.length > 0 && process.env.REQUIRE_BACKUP_TOOLS === '1') {
  throw new Error(`REQUIRE_BACKUP_TOOLS=1 但缺少工具：${missing.join(', ')}`);
}
const suite = missing.length > 0 ? describe.skip : describe;

const NOTE_TEXT = `只有站主與作者看得到的秘密筆記-${Math.random().toString(36).slice(2)}`;
const DAY_MS = 86_400_000;

let db: TestDatabase;
let dbName: string;
let work: string;
let keyPair: { pub: string; identity: string };
let wrongKey: { pub: string; identity: string };

function keygen(file: string) {
  const r = spawnSync('age-keygen', ['-o', file], { encoding: 'utf8' });
  const pub = /Public key: (age1\w+)/.exec(r.stderr + r.stdout)?.[1];
  if (!pub) throw new Error('age-keygen 失敗：' + r.stderr);
  return { pub, identity: file };
}

function pgEnv(database = dbName): Record<string, string> {
  const u = new URL(inject('adminDatabaseUrl'));
  return {
    PGHOST: u.hostname,
    PGPORT: u.port,
    PGUSER: decodeURIComponent(u.username),
    PGDATABASE: database,
    // CI 的 postgres 服務要密碼；本機臨時資料庫是 trust，不需要
    ...(u.password ? { PGPASSWORD: decodeURIComponent(u.password) } : {}),
  };
}

interface Case {
  dir: string; // BACKUP_DIR
  cloud: string; // rclone local「雲端」資料夾
  env: Record<string, string>;
}
let seq = 0;
function newCase(extra: Record<string, string> = {}): Case {
  const root = join(work, `case${seq++}`);
  const dir = join(root, 'backups');
  const cloud = join(root, 'cloud');
  mkdirSync(dir, { recursive: true });
  mkdirSync(cloud, { recursive: true });
  const rcloneConf = join(root, 'rclone.conf');
  writeFileSync(rcloneConf, '');
  return {
    dir,
    cloud,
    env: {
      ...pgEnv(),
      BACKUP_DIR: dir,
      BACKUP_RETENTION_DAYS: '30',
      AGE_PUBLIC_KEY: keyPair.pub,
      RCLONE_REMOTE: `:local:${cloud}`,
      RCLONE_CONFIG: rcloneConf,
      ...extra,
    },
  };
}

function sh(script: string, args: string[], env: Record<string, string>, cwd?: string) {
  const r = spawnSync('sh', [join(SCRIPTS, script), ...args], {
    env: { PATH: process.env.PATH ?? '', HOME: work, ...env },
    encoding: 'utf8',
    timeout: 120_000,
    ...(cwd ? { cwd } : {}),
  });
  return { code: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
}

const status = (c: Case) => JSON.parse(readFileSync(join(c.dir, 'status.json'), 'utf8'));
const dumps = (dir: string) => readdirSync(dir).filter((f) => /^buddha-.*\.dump$/.test(f));
const ages = (dir: string) => readdirSync(dir).filter((f) => /^buddha-.*\.dump\.age$/.test(f));
const age = (days: number, file: string) => {
  const t = new Date(Date.now() - days * DAY_MS);
  utimesSync(file, t, t);
};
/** 「N 天前」的備份檔名（以檔名內的日期判斷保留期限；時區差一天不影響 29／31 天的判斷） */
const nameDaysAgo = (days: number, ext = 'dump', hhmm = '0300') => {
  const d = new Date(Date.now() - days * DAY_MS);
  const ymd = d.toISOString().slice(0, 10).replaceAll('-', '');
  return `buddha-${ymd}-${hhmm}.${ext}`;
};
/** 放一個假的工具到 PATH 最前面（測試用）；回傳要放進 env 的 PATH */
function fakeBin(name: string, body: string): string {
  const dir = join(work, `fakebin${seq++}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`);
  chmodSync(join(dir, name), 0o755);
  return `${dir}:${process.env.PATH ?? ''}`;
}
const lockInfo = (c: Case, minutesAgo: number, host = 'otherhost', pid = 4242) => {
  mkdirSync(join(c.dir, '.lock'));
  writeFileSync(
    join(c.dir, '.lock', 'info'),
    `${host} ${pid} ${Math.floor(Date.now() / 1000) - minutesAgo * 60}\n`,
  );
};
const REAL_RCLONE = spawnSync('sh', ['-c', 'command -v rclone'], {
  encoding: 'utf8',
}).stdout.trim();

async function scalar(database: string, sql: string): Promise<string> {
  const u = new URL(inject('adminDatabaseUrl'));
  u.pathname = `/${database}`;
  const c = new pg.Client({ connectionString: u.toString() });
  await c.connect();
  try {
    const r = await c.query(sql);
    return String(Object.values(r.rows[0] as Record<string, unknown>)[0]);
  } finally {
    await c.end();
  }
}

async function dropDb(name: string) {
  const c = new pg.Client({ connectionString: inject('adminDatabaseUrl') });
  await c.connect();
  await c.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await c.end();
}

beforeAll(async () => {
  if (missing.length > 0) return;
  work = mkdtempSync(join(tmpdir(), 'buddha-backup-test-'));
  keyPair = keygen(join(work, 'right.key'));
  wrongKey = keygen(join(work, 'wrong.key'));
  db = await createTestDatabase();
  dbName = new URL(db.url).pathname.slice(1);
  const out: string[] = [];
  const code = await runImportCommand(
    ['--scripture', 'mini'],
    { DATABASE_URL: db.url, DATA_DIR: FIXTURE_DIR },
    { out: (s) => out.push(s), err: (s) => out.push(s) },
  );
  if (code !== 0) throw new Error('匯入測試書本失敗：' + out.join('\n'));
  await db.pool.query(
    `INSERT INTO users (email, display_name, is_owner) VALUES
       ('owner@example.com','站主',true),('a@example.com','同學甲',false),('b@example.com','同學乙',false)`,
  );
  await db.pool.query(`INSERT INTO classes (name) VALUES ('星期三班'),('星期六班')`);
  await db.pool.query(
    `INSERT INTO class_members (class_id, user_id, role)
     SELECT c.id, u.id, CASE WHEN u.email='a@example.com' THEN 'leader' ELSE 'member' END
     FROM classes c, users u WHERE u.email IN ('a@example.com','b@example.com')`,
  );
  await db.pool.query(
    `INSERT INTO notes (user_id, scripture_id, segment_id, body)
     SELECT u.id, s.scripture_id, s.id, $1 FROM users u, segments s
     WHERE u.email='b@example.com' ORDER BY s.id LIMIT 2`,
    [NOTE_TEXT],
  );
});

afterAll(async () => {
  if (missing.length > 0) return;
  await db.drop();
  rmSync(work, { recursive: true, force: true });
});

suite('backup.sh（驗收 2–5）', () => {
  it('手動備份：本機 .dump 與雲端 .dump.age 都出現、大小大於 0、狀態檔為 ok', () => {
    const c = newCase();
    const r = sh('backup.sh', ['run'], c.env);
    expect(r.code, r.out + r.err).toBe(0);
    const d = dumps(c.dir);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatch(/^buddha-\d{8}-\d{4}\.dump$/);
    expect(readFileSync(join(c.dir, d[0]!)).length).toBeGreaterThan(0);
    const a = ages(c.cloud);
    expect(a).toEqual([`${d[0]}.age`]);
    expect(readFileSync(join(c.cloud, a[0]!)).length).toBeGreaterThan(0);
    expect(ages(c.dir)).toHaveLength(0); // 本機根目錄沒有加密檔
    expect(readdirSync(join(c.dir, '.cloud-pending'))).toHaveLength(0); // 上傳後暫存已清空
    const st = status(c);
    expect(st).toMatchObject({ status: 'ok', cloud: 'ok', reason: '', stage: 'done' });
    expect(st.dump_bytes).toBeGreaterThan(0);
    expect(st.encrypted_bytes).toBeGreaterThan(0);
    expect(st.last_success_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(existsSync(join(c.cloud, 'status.json'))).toBe(true);
    expect(readFileSync(join(c.dir, 'backup.log'), 'utf8')).toContain('[INFO] 備份結束');
  });

  it('加密：錯誤金鑰解不開、正確金鑰可還原成原本的 dump；雲端檔不含明文筆記', () => {
    const c = newCase();
    expect(sh('backup.sh', ['run'], c.env).code).toBe(0);
    const f = join(c.cloud, ages(c.cloud)[0]!);
    const wrong = spawnSync('age', ['-d', '-i', wrongKey.identity, '-o', join(work, 'x.out'), f], {
      encoding: 'utf8',
    });
    expect(wrong.status).not.toBe(0);
    expect(existsSync(join(work, 'x.out'))).toBe(false);
    const ok = spawnSync('age', ['-d', '-i', keyPair.identity, '-o', join(work, 'ok.dump'), f]);
    expect(ok.status).toBe(0);
    expect(
      readFileSync(join(work, 'ok.dump')).equals(readFileSync(join(c.dir, dumps(c.dir)[0]!))),
    ).toBe(true);

    const bytes = readFileSync(f);
    expect(bytes.subarray(0, 22).toString()).toBe('age-encryption.org/v1\n');
    expect(bytes.includes(Buffer.from(NOTE_TEXT))).toBe(false);
    expect(bytes.includes(Buffer.from('b@example.com'))).toBe(false);
    if (have('strings')) {
      const s = spawnSync('strings', ['-a', f], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      expect(s.stdout).not.toContain(NOTE_TEXT);
    }
  });

  it('保留：以檔名日期判斷，31 天前的在本機與雲端都被清掉，29 天前的留下，不相關的檔案與雲端子資料夾不動', () => {
    const c = newCase();
    const oldName = nameDaysAgo(31);
    const keepName = nameDaysAgo(29);
    const recent = [nameDaysAgo(5, 'dump', '0100'), nameDaysAgo(10, 'dump', '0100')];
    const tooOldButNewest = nameDaysAgo(400, 'dump'); // 排在最新 3 個之外、也過期 → 刪
    for (const n of [oldName, keepName, tooOldButNewest, ...recent]) {
      writeFileSync(join(c.dir, n), 'x');
      writeFileSync(join(c.cloud, `${n}.age`), 'x');
    }
    writeFileSync(join(c.dir, 'notes-to-self.txt'), 'x');
    age(60, join(c.dir, 'notes-to-self.txt'));
    writeFileSync(join(c.cloud, 'other.txt'), 'x');
    mkdirSync(join(c.cloud, 'sub'));
    writeFileSync(join(c.cloud, 'sub', nameDaysAgo(500, 'dump.age', '0300')), 'x');

    const r = sh('backup.sh', ['run'], c.env);
    expect(r.code, r.out + r.err).toBe(0);
    for (const n of [oldName, tooOldButNewest]) {
      expect(existsSync(join(c.dir, n)), n).toBe(false);
      expect(existsSync(join(c.cloud, `${n}.age`)), n).toBe(false);
    }
    for (const n of [keepName, ...recent]) {
      expect(existsSync(join(c.dir, n)), n).toBe(true);
      expect(existsSync(join(c.cloud, `${n}.age`)), n).toBe(true);
    }
    expect(existsSync(join(c.dir, 'notes-to-self.txt'))).toBe(true);
    expect(existsSync(join(c.cloud, 'other.txt'))).toBe(true);
    // 雲端子資料夾裡的舊檔不在清理範圍（只處理第一層）
    expect(readdirSync(join(c.cloud, 'sub'))).toHaveLength(1);
    expect(status(c)).toMatchObject({ pruned_local: 2, pruned_remote: 2, prune_error: '' });
    // 單獨的 prune 指令同樣有效（最近有成功紀錄才會執行）
    const old2 = nameDaysAgo(900);
    writeFileSync(join(c.dir, old2), 'x');
    expect(sh('backup.sh', ['prune'], c.env).code).toBe(0);
    expect(existsSync(join(c.dir, old2))).toBe(false);
  });

  it('保留：最新的 3 個不論多舊都保留（只有 2 個舊檔＋今天這個＝3 個，一個都不能刪）', () => {
    const c = newCase();
    const olds = [nameDaysAgo(100), nameDaysAgo(200)];
    for (const n of olds) {
      writeFileSync(join(c.dir, n), 'x');
      writeFileSync(join(c.cloud, `${n}.age`), 'x');
    }
    expect(sh('backup.sh', ['run'], c.env).code).toBe(0);
    for (const n of olds) {
      expect(existsSync(join(c.dir, n)), n).toBe(true);
      expect(existsSync(join(c.cloud, `${n}.age`)), n).toBe(true);
    }
    expect(status(c)).toMatchObject({ pruned_local: 0, pruned_remote: 0 });
  });

  it('保留：檔名日期為準，不看修改時間（時鐘跳動或複製檔案都不會誤刪）', () => {
    const c = newCase();
    // 今天的檔名但 mtime 是 400 天前（時鐘被往後調過）→ 不能刪
    const fresh = [nameDaysAgo(1, 'dump', '0100'), nameDaysAgo(2, 'dump', '0100'), nameDaysAgo(3)];
    for (const n of fresh) {
      writeFileSync(join(c.dir, n), 'x');
      age(400, join(c.dir, n));
    }
    // 檔名是 40 天前，mtime 卻是現在、且在最新 3 個之外 → 要刪
    const stale = nameDaysAgo(40);
    writeFileSync(join(c.dir, stale), 'x');
    expect(sh('backup.sh', ['run'], c.env).code).toBe(0);
    for (const n of fresh) expect(existsSync(join(c.dir, n)), n).toBe(true);
    expect(existsSync(join(c.dir, stale))).toBe(false);
  });

  it('清理安全：資料夾路徑含空白也正常；格式不符的檔名與工作目錄裡的同名檔案不會被動到', () => {
    const c = newCase();
    const spaced = join(work, `case${seq++}`, 'my backups', 'sub dir');
    mkdirSync(spaced, { recursive: true });
    const cwd = join(work, `cwd${seq++}`);
    mkdirSync(cwd, { recursive: true });
    const decoy = join(cwd, nameDaysAgo(900));
    writeFileSync(decoy, 'decoy');
    const names = [
      nameDaysAgo(100, 'dump', '0100'),
      nameDaysAgo(200),
      nameDaysAgo(300),
      nameDaysAgo(400),
    ];
    for (const n of names) writeFileSync(join(spaced, n), 'x');
    const odd = [
      `buddha-${nameDaysAgo(500).slice(7)}`.replace('.dump', ' copy.dump'),
      'buddha-foo.dump',
    ];
    for (const n of odd) {
      writeFileSync(join(spaced, n), 'x');
      age(900, join(spaced, n));
    }
    const env = { ...c.env, BACKUP_DIR: spaced };
    const r = sh('backup.sh', ['run'], env, cwd);
    expect(r.code, r.out + r.err).toBe(0);
    // 新備份＋最新 2 個舊檔受保護；其餘過期的被刪
    expect(existsSync(join(spaced, names[0]!))).toBe(true);
    expect(existsSync(join(spaced, names[1]!))).toBe(true);
    expect(existsSync(join(spaced, names[2]!))).toBe(false);
    expect(existsSync(join(spaced, names[3]!))).toBe(false);
    for (const n of odd) expect(existsSync(join(spaced, n)), n).toBe(true);
    expect(readFileSync(decoy, 'utf8')).toBe('decoy');
  });

  it('失敗：pg_dump 失敗 → 結束代碼 3、狀態檔 failed 並有原因、日誌有 ERROR、不清理舊檔、不洩漏密碼', () => {
    // 有真實密碼（CI）就用真的：才能到達「資料庫不存在」這一步，並驗證真密碼不會外洩
    const secret = pgEnv().PGPASSWORD ?? 'hunter2-top-secret';
    const c = newCase({ PGDATABASE: 'no_such_database_xyz', PGPASSWORD: secret });
    const oldName = 'buddha-20250101-0300.dump';
    writeFileSync(join(c.dir, oldName), 'x');
    age(60, join(c.dir, oldName));
    const r = sh('backup.sh', ['run'], c.env);
    expect(r.code).toBe(3);
    const st = status(c);
    expect(st).toMatchObject({ status: 'failed', stage: 'pg_dump', cloud: 'not_attempted' });
    expect(st.reason).toContain('no_such_database_xyz');
    const log = readFileSync(join(c.dir, 'backup.log'), 'utf8');
    expect(log).toContain('[ERROR] 備份失敗（階段：pg_dump）');
    expect(existsSync(join(c.dir, oldName))).toBe(true); // 失敗時不清理（避免把僅存的備份刪光）
    expect(dumps(c.dir)).toEqual([oldName]); // 沒有殘留半成品
    expect(readdirSync(c.dir).filter((f) => f.startsWith('.tmp-'))).toHaveLength(0);
    // CI 的真實密碼可能是 "postgres" 這種會出現在使用者名稱裡的字，不能拿來比對；只在假密碼時檢查
    if (secret === 'hunter2-top-secret') {
      for (const text of [log, JSON.stringify(st), r.out, r.err]) {
        expect(text).not.toContain(secret);
      }
    }
    // 狀態檔也同步到雲端，站主在雲端資料夾就看得到
    expect(JSON.parse(readFileSync(join(c.cloud, 'status.json'), 'utf8')).status).toBe('failed');
    // 之後恢復正常，狀態回到 ok，且保留先前成功的時間
    const ok = sh('backup.sh', ['run'], { ...c.env, PGDATABASE: dbName });
    expect(ok.code).toBe(0);
    expect(status(c).status).toBe('ok');
  });

  it('上傳失敗：雲端不可寫 → 結束代碼 5、本機備份仍在、加密檔留待下次補傳', () => {
    const c = newCase({ RCLONE_REMOTE: ':local:/proc/nonexistent/cloud' });
    const r = sh('backup.sh', ['run'], c.env);
    expect(r.code, r.out + r.err).toBe(5);
    expect(status(c)).toMatchObject({ status: 'failed', stage: 'upload', cloud: 'failed' });
    expect(dumps(c.dir)).toHaveLength(1);
    expect(ages(join(c.dir, '.cloud-pending'))).toHaveLength(1);
    // 雲端恢復後，下一次備份會把先前留下的一併補傳
    const fixed = sh('backup.sh', ['run'], { ...c.env, RCLONE_REMOTE: `:local:${c.cloud}` });
    expect(fixed.code, fixed.out + fixed.err).toBe(0);
    expect(ages(c.cloud).length).toBeGreaterThanOrEqual(1);
    expect(ages(join(c.dir, '.cloud-pending'))).toHaveLength(0);
  });

  it('設定錯誤：把私鑰填進 AGE_PUBLIC_KEY → 結束代碼 2，私鑰不出現在輸出、日誌或狀態檔', () => {
    const secret = readFileSync(keyPair.identity, 'utf8').match(/AGE-SECRET-KEY-\w+/)![0];
    const c = newCase({ AGE_PUBLIC_KEY: secret });
    const r = sh('backup.sh', ['run'], c.env);
    expect(r.code).toBe(2);
    expect(status(c)).toMatchObject({ status: 'failed', stage: 'config' });
    expect(dumps(c.dir)).toHaveLength(0);
    for (const text of [
      r.out,
      r.err,
      readFileSync(join(c.dir, 'backup.log'), 'utf8'),
      readFileSync(join(c.dir, 'status.json'), 'utf8'),
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it('設定錯誤：只設 AGE_PUBLIC_KEY 沒設 RCLONE_REMOTE → 結束代碼 2；兩者都沒設 → 只做本機備份（partial）', () => {
    const half = newCase({ RCLONE_REMOTE: '' });
    expect(sh('backup.sh', ['run'], half.env).code).toBe(2);
    const none = newCase({ RCLONE_REMOTE: '', AGE_PUBLIC_KEY: '' });
    const r = sh('backup.sh', ['run'], none.env);
    expect(r.code, r.out + r.err).toBe(0);
    expect(status(none)).toMatchObject({ status: 'partial', cloud: 'skipped' });
    expect(dumps(none.dir)).toHaveLength(1);
  });

  it('鎖：另一個備份進行中 → 結束代碼 7，不動既有的鎖、不覆寫狀態檔', () => {
    const c = newCase();
    expect(sh('backup.sh', ['run'], c.env).code).toBe(0);
    const before = readFileSync(join(c.dir, 'status.json'), 'utf8');
    lockInfo(c, 1);
    const r = sh('backup.sh', ['run'], c.env);
    expect(r.code).toBe(7);
    expect(existsSync(join(c.dir, '.lock'))).toBe(true);
    expect(readFileSync(join(c.dir, 'status.json'), 'utf8')).toBe(before); // 不是「失敗」
    expect(status(c).status).toBe('ok');
    expect(dumps(c.dir)).toHaveLength(1);
  });

  it('鎖：沒有狀態檔時被鎖擋住也不會建立狀態檔', () => {
    const c = newCase();
    lockInfo(c, 1);
    expect(sh('backup.sh', ['run'], c.env).code).toBe(7);
    expect(existsSync(join(c.dir, 'status.json'))).toBe(false);
  });

  it('鎖：info 記錄超過 60 分鐘沒更新的殘留鎖會被清除並完成備份；59 分鐘內的不動', () => {
    const c = newCase();
    lockInfo(c, 50);
    expect(sh('backup.sh', ['run'], c.env).code).toBe(7);
    rmSync(join(c.dir, '.lock'), { recursive: true });
    lockInfo(c, 70);
    const r = sh('backup.sh', ['run'], c.env);
    expect(r.code, r.out + r.err).toBe(0);
    expect(existsSync(join(c.dir, '.lock'))).toBe(false);
    expect(readFileSync(join(c.dir, 'backup.log'), 'utf8')).toContain('移除殘留的鎖');
  });

  it('鎖：沒有 info 的舊式鎖看目錄修改時間（超過 60 分鐘清除）', () => {
    const c = newCase();
    mkdirSync(join(c.dir, '.lock'));
    expect(sh('backup.sh', ['run'], c.env).code).toBe(7);
    const t = new Date(Date.now() - 90 * 60_000);
    utimesSync(join(c.dir, '.lock'), t, t);
    expect(sh('backup.sh', ['run'], c.env).code).toBe(0);
  });

  it('鎖：多個行程同時搶殘留的鎖，沒有人失敗（不是拿到鎖就是結束代碼 7），也沒有人把對方的新鎖誤刪', async () => {
    for (let round = 0; round < 3; round++) {
      const c = newCase();
      lockInfo(c, 90);
      const codes = await Promise.all(
        [0, 1, 2, 3].map(
          () =>
            new Promise<number | null>((res) => {
              const ch = spawn('sh', [join(SCRIPTS, 'backup.sh'), 'run'], {
                env: { PATH: process.env.PATH ?? '', HOME: work, ...c.env },
                stdio: 'ignore',
              });
              ch.on('close', (code) => res(code));
            }),
        ),
      );
      expect(codes.filter((x) => x === 0).length).toBeGreaterThanOrEqual(1);
      const why = () =>
        existsSync(join(c.dir, 'backup.log'))
          ? readFileSync(join(c.dir, 'backup.log'), 'utf8')
          : '（沒有日誌）';
      for (const x of codes) expect([0, 7], why()).toContain(x);
      expect(status(c).status).toBe('ok');
      expect(existsSync(join(c.dir, '.lock'))).toBe(false);
    }
  });

  it('RCLONE_REMOTE 不合法（根目錄、空資料夾、/、.、開頭是 -）→ 結束代碼 2，不備份、不碰雲端', () => {
    for (const bad of [
      ':local:',
      ':local:/',
      'gdrive:',
      'gdrive:/',
      'gdrive:.',
      '/',
      '.',
      '-x:foo',
      'gdrive:a/../b',
      'no-colon',
    ]) {
      const c = newCase({ RCLONE_REMOTE: bad });
      const cwd = join(work, `cwd${seq++}`);
      mkdirSync(cwd);
      const r = sh('backup.sh', ['run'], c.env, cwd);
      expect(r.code, `${bad}\n${r.out}${r.err}`).toBe(2);
      // 設定不合法的遠端絕不拿來寫檔（例如 `.` 會寫到目前資料夾、`no-colon` 會變成本機資料夾）
      expect(readdirSync(cwd), bad).toEqual([]);
      expect(status(c)).toMatchObject({ status: 'failed', stage: 'config' });
      expect(status(c).reason).toContain('RCLONE_REMOTE');
      expect(dumps(c.dir)).toHaveLength(0);
    }
    // 合法的寫法：具名遠端＋子資料夾、「:backend:」連線字串
    const ok = newCase();
    expect(sh('backup.sh', ['run'], ok.env).code).toBe(0);
  });

  it('prune 指令：最近沒有成功紀錄、或本機沒有任何備份檔 → 拒絕（結束代碼 6）且不刪任何東西', () => {
    const c = newCase();
    const files = [nameDaysAgo(100), nameDaysAgo(200), nameDaysAgo(300), nameDaysAgo(400)];
    for (const n of files) writeFileSync(join(c.dir, n), 'x');
    const noSuccess = sh('backup.sh', ['prune'], c.env);
    expect(noSuccess.code).toBe(6);
    expect(noSuccess.out).toContain('拒絕清理');
    for (const n of files) expect(existsSync(join(c.dir, n)), n).toBe(true);
    // 有紀錄但太久以前
    writeFileSync(join(c.dir, '.last_success'), 'x');
    age(3, join(c.dir, '.last_success'));
    expect(sh('backup.sh', ['prune'], c.env).code).toBe(6);
    expect(existsSync(join(c.dir, files[3]!))).toBe(true);
    // 沒有備份檔
    const empty = newCase();
    writeFileSync(join(empty.dir, '.last_success'), 'x');
    expect(sh('backup.sh', ['prune'], empty.env).code).toBe(6);
    // 正常情況：最近有成功 → 清理，但最新 3 個保留
    age(0, join(c.dir, '.last_success'));
    writeFileSync(join(c.dir, '.last_success'), 'x');
    expect(sh('backup.sh', ['prune'], c.env).code).toBe(0);
    expect(existsSync(join(c.dir, files[2]!))).toBe(true);
    expect(existsSync(join(c.dir, files[3]!))).toBe(false);
    expect(existsSync(join(c.dir, 'status.json'))).toBe(false); // prune 不覆寫備份狀態
  });

  it('備份成功後清理雲端失敗 → 只是警告：結束代碼 0、status partial＋prune_error、成功時間已記錄、不被當成失敗', () => {
    const real = REAL_RCLONE;
    const PATH = fakeBin(
      'rclone',
      `if [ "$1" = lsf ]; then case " $* " in *" --format "*) ;; *) echo "boom: cannot list cloud folder" >&2; exit 1 ;; esac; fi
exec ${real} "$@"`,
    );
    const c = newCase({ PATH });
    const r = sh('backup.sh', ['run'], c.env);
    expect(r.code, r.out + r.err).toBe(0);
    const st = status(c);
    expect(st).toMatchObject({ status: 'partial', stage: 'prune', cloud: 'ok' });
    expect(st.prune_error).toContain('boom');
    expect(st.reason).toContain('清理雲端過期檔案失敗');
    expect(ages(c.cloud)).toHaveLength(1); // 上傳確實完成
    expect(existsSync(join(c.dir, '.last_success'))).toBe(true);
    expect(readFileSync(join(c.dir, '.last_success_day'), 'utf8').trim()).toMatch(/^\d{8}$/);
    expect(readFileSync(join(c.dir, 'backup.log'), 'utf8')).toContain(
      '[WARN] 備份已成功，但清理雲端過期檔案失敗',
    );
    // 不會讓服務變成 unhealthy
    expect(sh('backup-entrypoint.sh', ['health'], c.env).code).toBe(0);
  });

  it('rclone 把提示（NOTICE：找不到設定檔）寫到標準錯誤時，上傳後的大小比對仍正確（CI 真實 Docker 曾因此誤判失敗）', () => {
    const real = REAL_RCLONE;
    const PATH = fakeBin(
      'rclone',
      `echo "2026/12/05 06:49:22 NOTICE: Config file \\"/config/rclone/rclone.conf\\" not found - using defaults" >&2
exec ${real} "$@"`,
    );
    const c = newCase({ PATH });
    const r = sh('backup.sh', ['run'], c.env);
    expect(r.code, r.out + r.err).toBe(0);
    expect(status(c)).toMatchObject({ status: 'ok', cloud: 'ok' });
    expect(ages(c.cloud)).toHaveLength(1);
  });

  it('密碼認證失敗：原因文字（FATAL: password authentication failed）完整保留，密碼本身不出現在輸出、日誌、狀態檔或雲端副本', () => {
    const secret = 'hunter2-top-secret-pw';
    const PATH = fakeBin(
      'pg_dump',
      `cat >&2 <<'MSG'
pg_dump: error: connection to server at "db" (172.18.0.2), port 5432 failed: FATAL:  password authentication failed for user "buddha"
connection string: postgresql://buddha:${secret}@db:5432/buddha?password=${secret}
MSG
exit 1`,
    );
    const c = newCase({ PATH, PGPASSWORD: secret });
    const r = sh('backup.sh', ['run'], c.env);
    expect(r.code).toBe(3);
    const st = status(c);
    expect(st.reason).toContain('FATAL:  password authentication failed for user "buddha"');
    const texts = [
      r.out,
      r.err,
      readFileSync(join(c.dir, 'backup.log'), 'utf8'),
      readFileSync(join(c.dir, 'status.json'), 'utf8'),
      readFileSync(join(c.cloud, 'status.json'), 'utf8'),
    ];
    for (const t of texts) expect(t).not.toContain(secret);
    expect(texts[2]).toContain('password authentication failed for user');
  });

  it('redact()：只遮蔽「欄位＋值」，錯誤原因文字原樣保留；JSON 引號不亂', () => {
    const run = (input: string, env: Record<string, string> = {}) =>
      spawnSync('sh', ['-c', `. "${join(SCRIPTS, 'lib.sh')}"; printf '%s\\n' "$IN" | redact`], {
        env: { PATH: process.env.PATH ?? '', HOME: work, IN: input, ...env },
        encoding: 'utf8',
      }).stdout.trim();
    const keep = 'FATAL:  password authentication failed for user "buddha"';
    expect(run(keep)).toBe(keep);
    expect(run('psql: error: password is required')).toBe('psql: error: password is required');
    expect(run('password=hunter2 next')).toBe('password=[已遮蔽] next');
    expect(run('password: "a b c" next')).toBe('password:[已遮蔽] next');
    expect(run('PGPASSWORD=hunter2')).toBe('PGPASSWORD=[已遮蔽]');
    const j = run('{"refresh_token": "1//abcdef", "client_secret":"zzz9", "x": 1}');
    expect(j).not.toMatch(/abcdef|zzz9/);
    expect(j.match(/"/g)!.length % 2).toBe(0); // 引號成對，沒有多出來的
    expect(run('postgres://u:p4ssw0rd@db/x')).toBe('postgres://u:[已遮蔽]@db/x');
    expect(run('Bearer abc.def-123')).toBe('Bearer [已遮蔽]');
    expect(
      run(`key ${'AGE-SECRET-' + 'KEY-1ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOP'} end`),
    ).toBe('key [已遮蔽] end');
    // 環境變數 PGPASSWORD 的值本身出現在任何位置都會被遮蔽
    expect(run('boom wrongpw99 boom', { PGPASSWORD: 'wrongpw99' })).toBe('boom [已遮蔽] boom');
  });

  it('狀態檔的原因含很長的中文：截斷後仍是合法的 UTF-8 與 JSON（不會把字切成一半）', () => {
    for (const pad of ['', 'a', 'ab', 'abc']) {
      const long = '資料庫連線失敗，請檢查網路與密碼設定。'.repeat(40);
      const PATH = fakeBin('pg_dump', `printf '%s\\n' "${pad}${long}" >&2\nexit 1`);
      const c = newCase({ PATH });
      const r = sh('backup.sh', ['run'], c.env);
      expect(r.code).toBe(3);
      for (const f of [join(c.dir, 'status.json'), join(c.cloud, 'status.json')]) {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(f));
        const st = JSON.parse(text);
        expect(st.status).toBe('failed');
        expect(st.reason.length).toBeGreaterThan(20);
        expect(st.reason).not.toContain('\uFFFD');
      }
    }
  });

  it('多把公鑰：任一把私鑰都能解密', () => {
    const c = newCase({ AGE_PUBLIC_KEY: `${keyPair.pub} ${wrongKey.pub}` });
    expect(sh('backup.sh', ['run'], c.env).code).toBe(0);
    const f = join(c.cloud, ages(c.cloud)[0]!);
    for (const k of [keyPair, wrongKey]) {
      expect(
        spawnSync('age', ['-d', '-i', k.identity, '-o', join(work, 'multi.out'), f]).status,
      ).toBe(0);
    }
  });
});

suite('restore.sh（驗收 6）', () => {
  let c: Case;
  const created: string[] = [];
  beforeAll(() => {
    c = newCase();
    const r = sh('backup.sh', ['run'], c.env);
    if (r.code !== 0) throw new Error(r.out + r.err);
  });
  afterAll(async () => {
    for (const n of created) await dropDb(n);
  });
  const restoreEnv = () => ({ ...c.env });

  it('從雲端下載最新備份、解密、還原到全新資料庫；筆數與備份當時相同、筆記可讀', async () => {
    const target = `restore_${Math.random().toString(36).slice(2, 8)}`;
    created.push(target);
    const r = sh(
      'restore.sh',
      [
        '--latest-remote',
        '--age-identity',
        keyPair.identity,
        '--target-db',
        target,
        '--compare-live',
      ],
      restoreEnv(),
    );
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.out).toContain('健康檢查通過');
    for (const table of [
      'users',
      'classes',
      'class_members',
      'notes',
      'segments',
      'schema_migrations',
    ]) {
      expect(await scalar(target, `SELECT count(*) FROM ${table}`), table).toBe(
        await scalar(dbName, `SELECT count(*) FROM ${table}`),
      );
    }
    expect(await scalar(target, `SELECT count(*) FROM users`)).toBe('3');
    expect(await scalar(target, `SELECT count(*) FROM class_members`)).toBe('4');
    expect(await scalar(target, `SELECT count(*) FROM notes WHERE body = '${NOTE_TEXT}'`)).toBe(
      '2',
    );
    expect(r.out).not.toMatch(/不同/);
  });

  it('從本機 .dump（未加密）也能還原；只寫檔名會到 BACKUP_DIR 找', async () => {
    const target = `restore_${Math.random().toString(36).slice(2, 8)}`;
    created.push(target);
    const r = sh('restore.sh', ['--target-db', target, dumps(c.dir)[0]!], restoreEnv());
    expect(r.code, r.out + r.err).toBe(0);
    expect(await scalar(target, 'SELECT count(*) FROM notes')).toBe('2');
  });

  it('錯誤金鑰：結束代碼 3，且沒有建立資料庫', async () => {
    const target = `restore_${Math.random().toString(36).slice(2, 8)}`;
    const f = join(c.cloud, ages(c.cloud)[0]!);
    const r = sh(
      'restore.sh',
      ['--age-identity', wrongKey.identity, '--target-db', target, f],
      restoreEnv(),
    );
    expect(r.code).toBe(3);
    expect(r.err).toContain('解密失敗');
    expect(
      await scalar('postgres', `SELECT count(*) FROM pg_database WHERE datname='${target}'`),
    ).toBe('0');
  });

  it('缺金鑰、不存在的檔案、非法資料庫名稱：結束代碼 2', () => {
    const f = join(c.cloud, ages(c.cloud)[0]!);
    expect(sh('restore.sh', [f], restoreEnv()).code).toBe(2);
    expect(sh('restore.sh', [join(work, 'nope.dump')], restoreEnv()).code).toBe(2);
    expect(
      sh('restore.sh', ['--target-db', 'bad-name; DROP', dumps(c.dir)[0]!], restoreEnv()).code,
    ).toBe(2);
  });

  it('絕不覆蓋正在使用的資料庫，也不可還原到 postgres／template0／template1（不分大小寫）', async () => {
    const before = await scalar(dbName, 'SELECT count(*) FROM notes');
    for (const t of [
      dbName,
      dbName.toUpperCase(),
      'postgres',
      'POSTGRES',
      'template0',
      'template1',
    ]) {
      const r = sh('restore.sh', ['--target-db', t, dumps(c.dir)[0]!], restoreEnv());
      expect(r.code, t + r.out + r.err).toBe(2);
      expect(r.err).toMatch(/不可還原到/);
    }
    expect(await scalar(dbName, 'SELECT count(*) FROM notes')).toBe(before);
  });

  it('絕不覆蓋已經有資料表的資料庫（不論資料表在哪個 schema）', async () => {
    const target = `restore_${Math.random().toString(36).slice(2, 8)}`;
    created.push(target);
    const adm = new pg.Client({ connectionString: inject('adminDatabaseUrl') });
    await adm.connect();
    await adm.query(`CREATE DATABASE "${target}"`);
    await adm.end();
    const u = new URL(inject('adminDatabaseUrl'));
    u.pathname = `/${target}`;
    const cl = new pg.Client({ connectionString: u.toString() });
    await cl.connect();
    await cl.query(
      'CREATE SCHEMA other; CREATE TABLE other.keepme (id int); INSERT INTO other.keepme VALUES (1)',
    );
    await cl.end();
    const r = sh('restore.sh', ['--target-db', target, dumps(c.dir)[0]!], restoreEnv());
    expect(r.code).toBe(1);
    expect(r.err).toContain('不會覆蓋');
    expect(await scalar(target, 'SELECT count(*) FROM other.keepme')).toBe('1');
  });

  it('全新主機重建：目標資料庫已存在但是空的，可還原進去', async () => {
    const target = `restore_${Math.random().toString(36).slice(2, 8)}`;
    created.push(target);
    const adm = new pg.Client({ connectionString: inject('adminDatabaseUrl') });
    await adm.connect();
    await adm.query(`CREATE DATABASE "${target}"`);
    await adm.end();
    const r = sh('restore.sh', ['--target-db', target, dumps(c.dir)[0]!], restoreEnv());
    expect(r.code, r.out + r.err).toBe(0);
    expect(await scalar(target, 'SELECT count(*) FROM users')).toBe('3');
  });

  it('壞檔：結束代碼 1，並清掉半成品資料庫', async () => {
    const bad = join(work, 'bad.dump');
    writeFileSync(bad, 'this is not a dump');
    const target = `restore_${Math.random().toString(36).slice(2, 8)}`;
    const r = sh('restore.sh', ['--target-db', target, bad], restoreEnv());
    expect(r.code).toBe(1);
    expect(
      await scalar('postgres', `SELECT count(*) FROM pg_database WHERE datname='${target}'`),
    ).toBe('0');
  });
});

/** 啟動 daemon，輪詢到條件成立或逾時；結束時送 SIGTERM */
async function withDaemon(c: Case, until: () => boolean, extra: Record<string, string> = {}) {
  const child = spawn('sh', [join(SCRIPTS, 'backup-entrypoint.sh'), 'daemon'], {
    env: { PATH: process.env.PATH ?? '', HOME: work, BACKUP_HOUR: '0', ...c.env, ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = new Promise<number | null>((res) => child.on('close', (code) => res(code)));
  const deadline = Date.now() + 60_000;
  while (!until() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
  const ok = until();
  child.kill('SIGTERM');
  expect(await exited).toBe(0);
  return ok;
}

suite('backup-entrypoint.sh', () => {
  it('check：設定正確全部 OK；缺公鑰時回報 NG', () => {
    const c = newCase();
    const ok = sh('backup-entrypoint.sh', ['check'], c.env);
    expect(ok.code, ok.out + ok.err).toBe(0);
    expect(ok.out).not.toContain('NG');
    const bad = sh('backup-entrypoint.sh', ['check'], { ...c.env, AGE_PUBLIC_KEY: '' });
    expect(bad.code).toBe(1);
    expect(bad.out).toContain('NG  AGE_PUBLIC_KEY 未設定');
  });

  it('health：最近一次失敗 → 不健康；成功 → 健康；太久沒成功 → 不健康', () => {
    const c = newCase();
    expect(sh('backup-entrypoint.sh', ['health'], c.env).code).toBe(0); // 尚無紀錄
    expect(sh('backup.sh', ['run'], { ...c.env, PGDATABASE: 'no_such_db_abc' }).code).toBe(3);
    expect(sh('backup-entrypoint.sh', ['health'], c.env).code).toBe(1);
    expect(sh('backup.sh', ['run'], c.env).code).toBe(0);
    expect(sh('backup-entrypoint.sh', ['health'], c.env).code).toBe(0);
    age(3, join(c.dir, '.last_success'));
    expect(sh('backup-entrypoint.sh', ['health'], c.env).code).toBe(1);
  });

  it('health：全新安裝（沒有成功紀錄也沒有狀態檔）只在容器啟動後 26 小時內算健康', () => {
    const c = newCase();
    const marker = join(c.dir, '..', 'started');
    const env = { ...c.env, BACKUP_STARTED_FILE: marker };
    expect(sh('backup-entrypoint.sh', ['health'], env).code).toBe(0); // 沒有標記（還沒啟動）
    writeFileSync(marker, '1');
    age(1 / 24, marker); // 1 小時前
    expect(sh('backup-entrypoint.sh', ['health'], env).code).toBe(0);
    age(25 / 24, marker); // 25 小時前
    expect(sh('backup-entrypoint.sh', ['health'], env).code).toBe(0);
    age(27 / 24, marker); // 27 小時前，仍然沒有任何紀錄 → 排程根本沒跑
    expect(sh('backup-entrypoint.sh', ['health'], env).code).toBe(1);
    // 一旦有成功紀錄就回到以成功時間判斷
    expect(sh('backup.sh', ['run'], c.env).code).toBe(0);
    expect(sh('backup-entrypoint.sh', ['health'], env).code).toBe(0);
  });

  it('check：RCLONE_REMOTE 格式不合法會回報 NG', () => {
    const c = newCase({ RCLONE_REMOTE: 'gdrive:' });
    const r = sh('backup-entrypoint.sh', ['check'], c.env);
    expect(r.code).toBe(1);
    expect(r.out).toContain('NG  RCLONE_REMOTE 格式不正確');
  });

  it('BACKUP_HOUR 不合法 → 結束代碼 2', () => {
    const c = newCase({ BACKUP_HOUR: '25' });
    expect(sh('backup-entrypoint.sh', ['daemon'], c.env).code).toBe(2);
  });

  it('未知指令 → 結束代碼 2', () => {
    expect(sh('backup-entrypoint.sh', ['bogus'], newCase().env).code).toBe(2);
  });

  it('daemon 啟動時清掉超過 10 分鐘沒更新的殘留鎖，接著照常備份', async () => {
    const c = newCase();
    lockInfo(c, 11); // backup.sh 自己要 60 分鐘才認定殘留；daemon 啟動時 10 分鐘就清
    expect(await withDaemon(c, () => existsSync(join(c.dir, 'status.json')))).toBe(true);
    expect(status(c).status).toBe('ok');
    expect(readFileSync(join(c.dir, 'backup.log'), 'utf8')).toContain('移除上次殘留的鎖');
  });

  it('daemon 遇到有效的鎖（結束代碼 7）：不寫失敗狀態、不消耗當天的嘗試次數', async () => {
    const c = newCase();
    lockInfo(c, 2);
    const logFile = join(c.dir, 'backup.log');
    const ok = await withDaemon(
      c,
      () => existsSync(logFile) && readFileSync(logFile, 'utf8').includes('備份被鎖擋住'),
    );
    expect(ok).toBe(true);
    expect(existsSync(join(c.dir, 'status.json'))).toBe(false);
    expect(existsSync(join(c.dir, '.attempts'))).toBe(false);
    expect(existsSync(join(c.dir, '.lock'))).toBe(true); // 別人的鎖沒被動到
  });

  it('daemon：到了時間（含補跑）就備份一次，同一天不重複，收到 SIGTERM 乾淨結束', async () => {
    const c = newCase({ BACKUP_HOUR: '0' });
    const child = spawn('sh', [join(SCRIPTS, 'backup-entrypoint.sh'), 'daemon'], {
      env: { PATH: process.env.PATH ?? '', HOME: work, ...c.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const exited = new Promise<number | null>((res) => child.on('close', (code) => res(code)));
    const deadline = Date.now() + 60_000;
    while (!existsSync(join(c.dir, 'status.json')) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
    }
    expect(existsSync(join(c.dir, 'status.json'))).toBe(true);
    expect(status(c).status).toBe('ok');
    expect(existsSync(join(c.dir, '.last_success_day'))).toBe(true);
    child.kill('SIGTERM');
    expect(await exited).toBe(0);
    expect(readFileSync(join(c.dir, 'backup.log'), 'utf8')).toContain('收到停止訊號');
  });
});

describe('腳本品質', () => {
  it.skipIf(!have('shellcheck'))('shellcheck 通過', () => {
    const files = readdirSync(SCRIPTS)
      .filter((f) => f.endsWith('.sh'))
      .map((f) => join(SCRIPTS, f));
    const r = spawnSync('shellcheck', ['-x', '-P', 'SCRIPTDIR', '-s', 'sh', ...files], {
      encoding: 'utf8',
      env: { ...process.env, LANG: 'C.UTF-8' },
    });
    expect(r.stdout + r.stderr).toBe('');
    expect(r.status).toBe(0);
  });
  it('scripts 全是 POSIX sh 且 set -eu（不使用 bash 專屬語法）', () => {
    for (const f of readdirSync(SCRIPTS).filter((n) => n.endsWith('.sh') && n !== 'lib.sh')) {
      const text = readFileSync(join(SCRIPTS, f), 'utf8');
      if (f === 'deploy-check.sh' || f === 'secret-scan.sh') continue;
      expect(text.split('\n')[0], f).toBe('#!/bin/sh');
      expect(text, f).toMatch(/^set -euf?$/m);
      expect(text, f).not.toMatch(/\[\[|\bfunction \w+|<\(/);
    }
  });
});
