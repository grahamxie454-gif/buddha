import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('docker-compose.yml（M1-1、M1-9 的靜態檢查）', () => {
  const compose = parse(read('docker-compose.yml')) as {
    services: Record<string, Record<string, unknown>>;
    volumes: Record<string, unknown>;
  };

  it('服務是 db、app、backup', () => {
    expect(Object.keys(compose.services).sort()).toEqual(['app', 'backup', 'db']);
  });

  it('app 只綁 127.0.0.1:3000，db 與 backup 不對主機開連接埠', () => {
    expect(compose.services.app!.ports).toEqual(['127.0.0.1:3000:3000']);
    expect(compose.services.db!.ports).toBeUndefined();
    expect(compose.services.backup!.ports).toBeUndefined();
  });

  it('每個服務都有 healthcheck、restart: unless-stopped 與日誌輪替', () => {
    for (const name of ['app', 'db', 'backup']) {
      expect(compose.services[name]!.healthcheck, name).toBeTruthy();
      expect(compose.services[name]!.restart, name).toBe('unless-stopped');
      expect(compose.services[name]!.logging, name).toMatchObject({
        driver: 'json-file',
        options: { 'max-size': expect.stringMatching(/^\d+m$/), 'max-file': expect.any(String) },
      });
    }
  });

  it('app 等 db healthy 才啟動；db 資料在具名 volume', () => {
    expect(compose.services.app!.depends_on).toMatchObject({
      db: { condition: 'service_healthy' },
    });
    expect(Object.keys(compose.volumes)).toContain('pgdata');
    expect(compose.services.db!.volumes).toEqual(
      expect.arrayContaining([expect.stringMatching(/^pgdata:\/var\/lib\/postgresql/)]),
    );
  });

  it('預設不啟用測試登入', () => {
    expect(JSON.stringify(compose.services.app)).not.toMatch(
      /TEST_LOGIN_ENABLED=1|TEST_LOGIN_ENABLED: *"?1/,
    );
  });
});

describe('backup 服務（M7）', () => {
  const compose = parse(read('docker-compose.yml')) as {
    services: Record<string, Record<string, unknown>>;
  };
  const backup = compose.services.backup as {
    build: { dockerfile: string };
    user: string;
    depends_on: Record<string, { condition: string }>;
    environment: Record<string, string>;
    volumes: string[];
    cap_drop: string[];
    security_opt: string[];
  };

  it('用 backup/Dockerfile 建置、等 db healthy、以非 root 使用者執行', () => {
    expect(backup.build.dockerfile).toBe('backup/Dockerfile');
    expect(backup.depends_on.db!.condition).toBe('service_healthy');
    expect(backup.user).toMatch(/^\$\{BACKUP_UID:-\d+\}:\$\{BACKUP_GID:-\d+\}$/);
    expect(backup.user).not.toMatch(/^0:|^root/);
    expect(backup.cap_drop).toContain('ALL');
    expect(backup.security_opt).toContain('no-new-privileges:true');
  });

  it('stop_grace_period 給進行中的備份 60 秒收尾', () => {
    expect((backup as unknown as { stop_grace_period: string }).stop_grace_period).toBe('60s');
  });

  it('掛載備份資料夾與 rclone 設定資料夾（都由 .env 決定位置）', () => {
    expect(backup.volumes).toEqual(
      expect.arrayContaining([
        '${BACKUP_DIR:-./backups}:/backups',
        '${RCLONE_CONFIG_DIR:-./rclone}:/config/rclone',
      ]),
    );
  });

  it('設定只來自 .env 變數；密碼不寫死、沒有任何私鑰', () => {
    const env = backup.environment;
    for (const k of [
      'PGPASSWORD',
      'AGE_PUBLIC_KEY',
      'RCLONE_REMOTE',
      'BACKUP_HOUR',
      'BACKUP_RETENTION_DAYS',
    ]) {
      expect(env[k], k).toMatch(/^\$\{[A-Z_]+/);
    }
    expect(env.BACKUP_DIR).toBe('/backups');
    expect(env.PGPASSWORD).toContain('POSTGRES_PASSWORD');
    expect(JSON.stringify(compose)).not.toMatch(/AGE-SECRET-KEY/);
    expect(JSON.stringify(backup)).not.toMatch(/TEST_LOGIN/);
  });

  it('docker-compose.yml 引用的每個 ${變數} 都在 .env.example 有說明', () => {
    const keys = new Set(
      read('.env.example')
        .split('\n')
        .map((l) => /^([A-Z][A-Z0-9_]*)=/.exec(l)?.[1])
        .filter(Boolean),
    );
    const used = new Set(
      [...read('docker-compose.yml').matchAll(/\$\{([A-Z][A-Z0-9_]*)/g)].map((m) => m[1]),
    );
    for (const k of used) expect(keys.has(k), k).toBe(true);
  });

  it('backup/Dockerfile：postgres:16-alpine ＋ age ＋ rclone，腳本進映像，不含祕密', () => {
    const f = read('backup/Dockerfile');
    expect(f).toMatch(/^FROM postgres:16-alpine$/m);
    expect(f).toMatch(/apk add .*\bage\b.*\brclone\b/);
    expect(f).toMatch(/ENTRYPOINT \["\/scripts\/backup-entrypoint\.sh"\]/);
    expect(f).not.toMatch(/PGPASSWORD|POSTGRES_PASSWORD|AGE-SECRET|GOCSPX|client_secret/i);
    expect(f).not.toMatch(/^USER (0|root)\b/m);
  });

  it('scripts 存在、為 LF、.gitattributes 強制 .sh 用 LF', () => {
    for (const f of [
      'lib.sh',
      'backup.sh',
      'restore.sh',
      'backup-entrypoint.sh',
      'secret-scan.sh',
      'deploy-check.sh',
    ]) {
      expect(existsSync(join(root, 'scripts', f)), f).toBe(true);
      expect(read(`scripts/${f}`), f).not.toContain('\r');
    }
    const attrs = read('.gitattributes');
    for (const pat of ['*.sh', 'Dockerfile', '*.yml', '*.yaml', '.env.example']) {
      expect(attrs.split('\n'), pat).toContain(`${pat} text eol=lf`);
    }
  });

  it('app 映像以非 root（node）執行', () => {
    expect(read('server/Dockerfile')).toMatch(/^USER node$/m);
  });
});

describe('.env.example（架構 §8）', () => {
  it('不使用行尾註解（docker compose 對「空值＋行尾註解」會把註解當成值，CI 曾因此讓 backup 設定錯誤）', () => {
    const bad = read('.env.example')
      .split('\n')
      .filter((l) => /^[A-Z][A-Z0-9_]*=.*\s#/.test(l));
    expect(bad).toEqual([]);
  });
  const keys = new Set(
    read('.env.example')
      .split('\n')
      .map((l) => /^([A-Z][A-Z0-9_]*)=/.exec(l)?.[1])
      .filter(Boolean),
  );
  it.each([
    'NODE_ENV',
    'PORT',
    'BASE_URL',
    'LOG_LEVEL',
    'TRUST_PROXY',
    'POSTGRES_USER',
    'POSTGRES_PASSWORD',
    'POSTGRES_DB',
    'DATABASE_URL',
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'OWNER_EMAIL',
    'SESSION_SECRET',
    'SESSION_TTL_DAYS',
    'TEST_LOGIN_ENABLED',
    'DATA_DIR',
    'BACKUP_DIR',
    'BACKUP_HOUR',
    'BACKUP_RETENTION_DAYS',
    'AGE_PUBLIC_KEY',
    'RCLONE_REMOTE',
    'RCLONE_CONFIG_DIR',
  ])('含 %s', (k) => {
    expect(keys.has(k)).toBe(true);
  });
  it('備份預設值：保留 30 天；沒有任何祕密或私鑰；已移除舊的未使用鍵', () => {
    const t = read('.env.example');
    expect(t).toMatch(/^BACKUP_RETENTION_DAYS=30\b/m);
    expect(t).toMatch(/^AGE_PUBLIC_KEY=\s*(#.*)?$/m);
    expect(t).toMatch(/^GOOGLE_CLIENT_SECRET=\s*(#.*)?$/m);
    expect(t).toMatch(/^SESSION_SECRET=\s*(#.*)?$/m);
    expect(t).not.toMatch(/AGE-SECRET-KEY-[0-9A-Z]{10,}/);
    expect(t).not.toMatch(/^(BACKUP_AGE_RECIPIENT|BACKUP_RCLONE_REMOTE|BACKUP_NOTIFY_EMAIL)=/m);
  });
  it('TEST_LOGIN_ENABLED 預設為 0', () => {
    expect(read('.env.example')).toMatch(/^TEST_LOGIN_ENABLED=0/m);
  });
});

describe('.gitignore 與 .dockerignore', () => {
  it('忽略 node_modules、dist、.env', () => {
    const g = read('.gitignore').split('\n');
    for (const e of ['node_modules/', 'dist/', '.env']) expect(g).toContain(e);
  });
  it('.gitignore 涵蓋備份資料夾、備份檔、rclone 設定、age 金鑰與 .env 變體', () => {
    const g = read('.gitignore').split('\n');
    for (const e of [
      '/backups/',
      '/rclone/',
      'rclone.conf',
      '*.dump',
      '*.dump.age',
      '*.age',
      'age.key',
      '.env.*',
      '!.env.example',
    ]) {
      expect(g, e).toContain(e);
    }
  });
  it('.dockerignore 排除備份資料夾、rclone 設定與金鑰（建置情境是 repo 根目錄）', () => {
    const d = read('.dockerignore').split('\n');
    for (const e of ['backups', 'rclone', '*.dump.age', 'age.key', 'rclone.conf']) {
      expect(d, e).toContain(e);
    }
  });
  it('.dockerignore 只放行 data/lamrim，原始下載 data/amec 不進映像', () => {
    const d = read('.dockerignore').split('\n');
    expect(d).toContain('data/*');
    expect(d).toContain('!data/lamrim');
    expect(d).not.toContain('data/amec/raw');
    expect(d.indexOf('!data/lamrim')).toBeGreaterThan(d.indexOf('data/*'));
  });
  it('.dockerignore 排除 .env 與 node_modules', () => {
    const d = read('.dockerignore').split('\n');
    expect(d).toContain('.env');
    expect(d).toContain('**/node_modules');
  });
});

describe('匯入資料與映像（M2）', () => {
  it('Dockerfile 把 data/lamrim 放進映像並設定 DATA_DIR，且不複製 data/amec', () => {
    const f = read('server/Dockerfile');
    expect(f).toMatch(/^COPY data\/lamrim \/app\/data\/lamrim$/m);
    expect(f).toMatch(/DATA_DIR=\/app\/data/);
    expect(f).not.toMatch(/^COPY .*data\/amec/m);
  });
  it('compose 唯讀掛載 ./data 並以 DATA_DIR=/data 覆寫', () => {
    const compose = parse(read('docker-compose.yml')) as {
      services: Record<string, { volumes?: string[]; environment?: Record<string, string> }>;
    };
    expect(compose.services.app!.volumes).toContain('./data:/data:ro');
    expect(compose.services.app!.environment!.DATA_DIR).toBe('/data');
  });
  it('README 說明如何以 docker compose 執行匯入', () => {
    expect(read('README.md')).toContain(
      'docker compose run --rm app node dist/cli/import.js --scripture lamrim',
    );
  });
  it('package.json 有 import 指令', () => {
    expect(JSON.parse(read('server/package.json')).scripts.import).toBe('node dist/cli/import.js');
  });
});

describe('秘密檢查與文件（M7）', () => {
  it('scripts/secret-scan.sh 對目前的 repo 通過', () => {
    const r = spawnSync('sh', ['scripts/secret-scan.sh'], { cwd: root, encoding: 'utf8' });
    if (r.error || /not a git repository/.test(r.stderr)) return; // 非 git 環境（如原始碼壓縮檔）略過
    expect(r.stdout + r.stderr).not.toMatch(/^NG/m);
    expect(r.status).toBe(0);
  });

  it('INSTALL.md 含從 clone 到上線的關鍵指令', () => {
    const t = read('docs/INSTALL.md');
    for (const needle of [
      'git clone',
      'cp .env.example .env',
      'tailscale funnel --bg 3000',
      'docker compose up -d --build',
      'dist/cli/import.js --scripture lamrim',
      'age-keygen',
      'rclone config',
      'drive.file',
      'backup now',
      'PowerShell',
    ]) {
      expect(t, needle).toContain(needle);
    }
  });

  it('OPERATIONS.md 含更新、重新匯入、新增同學、更換 BASE_URL、私鑰遺失、故障排除與還原演練', () => {
    const t = read('docs/OPERATIONS.md');
    for (const needle of [
      'git pull',
      'docker compose up -d --build',
      'import.js --scripture lamrim',
      'docker compose restart app',
      '更換網址（BASE_URL）',
      '/auth/callback',
      'age 私鑰遺失',
      'Funnel 斷線',
      'Docker 沒有執行',
      '磁碟滿',
      '還原演練（必做）',
      'restore --latest-remote',
      'down -v',
    ]) {
      expect(t, needle).toContain(needle);
    }
  });

  it('DEPLOY-CHECKLIST.md 含驗收 9 的八個項目（核取方塊）', () => {
    const t = read('docs/DEPLOY-CHECKLIST.md');
    for (const needle of [
      '`.env` 沒有預設密碼',
      '`TEST_LOGIN_ENABLED` 為 0',
      '`NODE_ENV=production`',
      '`BASE_URL` 與 Google 登記的回呼網址一致',
      '`/healthz` 通過',
      '頁尾聲明存在',
      '`/admin` 對訪客不可進入',
      '`/auth/test-login` 為 404',
    ]) {
      expect(
        t.split('\n').some((l) => l.startsWith('- [ ] ') && l.includes(needle)),
        needle,
      ).toBe(true);
    }
    expect((t.match(/^- \[ \] /gm) ?? []).length).toBeGreaterThanOrEqual(25);
  });

  it('README 連到安裝、維運與部署檢查文件', () => {
    const t = read('README.md');
    for (const l of ['docs/INSTALL.md', 'docs/OPERATIONS.md', 'docs/DEPLOY-CHECKLIST.md']) {
      expect(t, l).toContain(l);
    }
  });

  it('CI 檢查 shellcheck 與 docker compose config', () => {
    const t = read('.github/workflows/ci.yml');
    expect(t).toContain('shellcheck');
    expect(t).toContain('docker compose config');
    expect(t).toContain('REQUIRE_BACKUP_TOOLS');
  });
});

/** 在暫存資料夾放假的 docker／curl 並跑 deploy-check.sh（驗收 9 的自動化部分）。 */
describe('scripts/deploy-check.sh', () => {
  const GOOD_ENV = [
    'POSTGRES_PASSWORD=Zk3-very-strong-db-pass',
    'DATABASE_URL=postgres://buddha:Zk3-very-strong-db-pass@db:5432/buddha',
    'SESSION_SECRET=0123456789abcdef0123456789abcdef0123',
    'NODE_ENV=production',
    'TEST_LOGIN_ENABLED=0',
    'BASE_URL=https://box.example-tailnet.ts.net',
    'GOOGLE_CLIENT_ID=123-abc.apps.googleusercontent.com',
    'GOOGLE_CLIENT_SECRET=not-a-real-secret-value',
    'OWNER_EMAIL=me@gmail.com',
    'AGE_PUBLIC_KEY=age1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq',
    'RCLONE_REMOTE=gdrive:buddha-backups',
    '',
  ].join('\n');

  function run(uid: string | null, extraArgs: string[] = []) {
    const dir = mkdtempSync(join(tmpdir(), 'buddha-deploycheck-'));
    try {
      const bin = join(dir, 'bin');
      mkdirSync(bin);
      const fake = (name: string, body: string) => {
        writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
        chmodSync(join(bin, name), 0o755);
      };
      // 假的 curl：-w 要的是狀態碼；否則輸出首頁（含頁尾聲明）
      fake(
        'curl',
        `case "$*" in
  *%{http_code}*)
    for last; do :; done
    case "$last" in
      */healthz) printf 200 ;;
      */admin) printf 403 ;;
      */auth/test-login) printf 404 ;;
      *) printf 500 ;;
    esac ;;
  *) echo '<footer>本站為研討班自學用，非福智官方網站</footer>' ;;
esac`,
      );
      // 假的 docker：compose exec … id -u 回傳 FAKE_UID（null＝指令失敗）；compose ps 回報全部 healthy
      fake(
        'docker',
        `case "$*" in
  *"exec -T app id -u"*) [ -n "\${FAKE_UID+x}" ] || exit 1; printf '%s\\n' "$FAKE_UID" ;;
  *"compose ps"*) echo 'app healthy'; echo 'db healthy' ;;
esac`,
      );
      writeFileSync(join(dir, '.env'), GOOD_ENV);
      const env: Record<string, string> = {
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        HOME: dir,
      };
      if (uid !== null) env.FAKE_UID = uid;
      const r = spawnSync('sh', [join(root, 'scripts', 'deploy-check.sh'), ...extraArgs], {
        cwd: dir,
        env,
        encoding: 'utf8',
        timeout: 60_000,
      });
      return { code: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('uid 1000：全部通過、結束代碼 0', () => {
    const r = run('1000');
    expect(r.err).toBe('');
    expect(r.out).toContain('OK  app 不以 root 執行（uid=1000）');
    expect(r.out).toContain('全部通過');
    expect(r.code).toBe(0);
  });

  it('uid 0（以 root 執行）：不能無聲結束——要印出 NG 與「共 N 項未通過」、結束代碼 1', () => {
    const r = run('0');
    expect(r.out).toContain('NG  app 不以 root 執行（uid=0）');
    expect(r.out).toContain('OK  沒有 unhealthy 的服務'); // 後面的檢查仍有執行
    expect(r.err).toContain('共 1 項未通過');
    expect(r.code).toBe(1);
  });

  it('uid 取不到（空字串）：同樣是 NG＋摘要＋結束代碼 1', () => {
    const r = run(null);
    expect(r.out).toContain('NG  app 不以 root 執行（uid=?）');
    expect(r.out).toContain('OK  沒有 unhealthy 的服務');
    expect(r.err).toContain('共 1 項未通過');
    expect(r.code).toBe(1);
  });

  it('--offline 只檢查 .env，不呼叫 docker／curl', () => {
    const r = run('0', ['--offline']);
    expect(r.out).toContain('略過連線檢查');
    expect(r.out).not.toContain('app 不以 root');
    expect(r.code).toBe(0);
  });
});

describe('scripts/secret-scan.sh：佔位字只略過「佔位字本身」', () => {
  // 以拼接方式組出假祕密，避免這個測試檔本身被秘密檢查抓到
  const GOCSPX = ['GOCSPX'].join('');
  function scan(files: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), 'buddha-secretscan-'));
    try {
      const git = (...a: string[]) =>
        spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], {
          cwd: dir,
          encoding: 'utf8',
        });
      git('init', '-q');
      for (const [n, c] of Object.entries(files)) writeFileSync(join(dir, n), c);
      git('add', '-A');
      git('commit', '-qm', 'x');
      const r = spawnSync('sh', [join(root, 'scripts', 'secret-scan.sh'), '--history'], {
        cwd: dir,
        encoding: 'utf8',
      });
      return r.stdout + r.stderr;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('文件裡的 GOCSPX-xxxxxxxx 佔位字不算；乾淨的歷史通過', () => {
    const out = scan({ 'doc.md': 'client_secret=GOCSPX-xxxxxxxxxxxxxxxxxxxx\n' });
    expect(out).toContain('OK  追蹤的檔案內容沒有祕密樣式');
    expect(out).toContain('OK  git 歷史沒有祕密樣式');
  });

  it('同一行有佔位字也有真的祕密時，仍然抓得到（不再整行略過）', () => {
    const out = scan({
      'doc.md': `a=GOCSPX-xxxxxxxxxxxxxxxxxxxx b=${GOCSPX}-Ab12Cd34Ef56Gh78Ij90\n`,
    });
    expect(out).toContain('NG  下列檔案含有疑似祕密的內容');
    expect(out).toContain('doc.md');
    expect(out).toContain('NG  git 歷史中有提交含疑似祕密的內容');
    expect(out).not.toContain('Ab12Cd34'); // 不印出內容
  });

  it('夾帶 x 的真祕密（不是純佔位字）也抓得到', () => {
    const out = scan({ 'k.txt': `${GOCSPX}-xxxxxxxxxxxxSecretValue123\n` });
    expect(out).toContain('NG  下列檔案含有疑似祕密的內容');
  });
});
