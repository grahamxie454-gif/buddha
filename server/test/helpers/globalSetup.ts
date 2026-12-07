import { execFileSync } from 'node:child_process';
import { chownSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';

/**
 * 整合測試需要真實 PostgreSQL。
 * - 設了 TEST_DATABASE_URL（CI 的 service container）：直接使用。
 * - 否則在暫存目錄 initdb 一個臨時叢集（隨機本機連接埠），測試結束後關閉並刪除。
 *   以 root 執行時（容器或沙箱）PostgreSQL 拒絕啟動，改以 postgres（或 nobody）身分執行。
 */

declare module 'vitest' {
  export interface ProvidedContext {
    adminDatabaseUrl: string;
  }
}

function findPgBin(): string {
  if (process.env.PG_BIN && existsSync(join(process.env.PG_BIN, 'initdb'))) {
    return process.env.PG_BIN;
  }
  const root = '/usr/lib/postgresql';
  if (existsSync(root)) {
    const versions = readdirSync(root).sort((a, b) => Number(b) - Number(a));
    for (const v of versions) {
      if (existsSync(join(root, v, 'bin', 'initdb'))) return join(root, v, 'bin');
    }
  }
  for (const dir of (process.env.PATH ?? '').split(':')) {
    if (dir && existsSync(join(dir, 'initdb'))) return dir;
  }
  throw new Error(
    '找不到 PostgreSQL 執行檔（initdb）。請安裝 PostgreSQL 16，或設定 PG_BIN，或設定 TEST_DATABASE_URL 使用現成的資料庫。',
  );
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function lookupUser(name: string): { uid: number; gid: number } | null {
  try {
    for (const line of readFileSync('/etc/passwd', 'utf8').split('\n')) {
      const f = line.split(':');
      if (f[0] === name) return { uid: Number(f[2]), gid: Number(f[3]) };
    }
  } catch {
    /* ignore */
  }
  return null;
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const external = process.env.TEST_DATABASE_URL;
  if (external) {
    project.provide('adminDatabaseUrl', external);
    return async () => {};
  }

  let bin: string;
  try {
    bin = findPgBin();
  } catch (e) {
    return dockerSetup(project, e as Error);
  }
  const dir = mkdtempSync(join(tmpdir(), 'buddha-pg-'));
  let ids: { uid: number; gid: number } | undefined;
  if (process.getuid?.() === 0) {
    const u = lookupUser('postgres') ?? lookupUser('nobody');
    if (!u)
      throw new Error('以 root 執行但找不到 postgres 或 nobody 使用者，無法啟動臨時 PostgreSQL。');
    ids = u;
    chownSync(dir, u.uid, u.gid);
  }
  const data = join(dir, 'data');
  const run = (cmd: string, args: string[]) =>
    execFileSync(join(bin, cmd), args, { stdio: 'pipe', cwd: dir, ...(ids ?? {}) });

  const port = await freePort();
  run('initdb', ['-D', data, '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--locale=C.UTF-8']);
  run('pg_ctl', [
    '-D',
    data,
    '-w',
    '-l',
    join(dir, 'pg.log'),
    '-o',
    `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=${dir} -c fsync=off -c synchronous_commit=off -c full_page_writes=off`,
    'start',
  ]);
  project.provide('adminDatabaseUrl', `postgres://postgres@127.0.0.1:${port}/postgres`);

  return async () => {
    try {
      run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
    } catch {
      /* ignore */
    }
    rmSync(dir, { recursive: true, force: true });
  };
}

/** 沒有本機 PostgreSQL 程式時，改用 Docker 起一個 postgres:16 容器（只需要 Docker）。 */
async function dockerSetup(project: TestProject, cause: Error): Promise<() => Promise<void>> {
  let id: string;
  try {
    id = execFileSync(
      'docker',
      [
        'run',
        '-d',
        '--rm',
        '-p',
        '127.0.0.1::5432',
        '-e',
        'POSTGRES_PASSWORD=postgres',
        'postgres:16',
      ],
      { stdio: 'pipe' },
    )
      .toString()
      .trim();
  } catch {
    throw new Error(`${cause.message}\n也無法使用 Docker 啟動 postgres:16。`);
  }
  const stop = () => {
    try {
      execFileSync('docker', ['rm', '-f', id], { stdio: 'pipe' });
    } catch {
      /* ignore */
    }
  };
  try {
    let ready = false;
    for (let i = 0; i < 60 && !ready; i++) {
      try {
        execFileSync('docker', ['exec', id, 'pg_isready', '-U', 'postgres', '-h', '127.0.0.1'], {
          stdio: 'pipe',
        });
        ready = true;
      } catch {
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    if (!ready) throw new Error('postgres:16 容器未在 60 秒內就緒。');
    const out = execFileSync('docker', ['port', id, '5432/tcp'], { stdio: 'pipe' }).toString();
    const port = /:(\d+)\s*$/m.exec(out)?.[1];
    if (!port) throw new Error(`無法取得容器連接埠：${out}`);
    project.provide('adminDatabaseUrl', `postgres://postgres:postgres@127.0.0.1:${port}/postgres`);
  } catch (e) {
    stop();
    throw e;
  }
  return async () => stop();
}
