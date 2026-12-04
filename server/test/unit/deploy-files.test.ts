import { readFileSync } from 'node:fs';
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

  it('只有 app 與 db 兩個服務', () => {
    expect(Object.keys(compose.services).sort()).toEqual(['app', 'db']);
  });

  it('app 只綁 127.0.0.1:3000，db 不對主機開連接埠', () => {
    expect(compose.services.app!.ports).toEqual(['127.0.0.1:3000:3000']);
    expect(compose.services.db!.ports).toBeUndefined();
  });

  it('兩個服務都有 healthcheck 與 restart: unless-stopped', () => {
    for (const name of ['app', 'db']) {
      expect(compose.services[name]!.healthcheck, name).toBeTruthy();
      expect(compose.services[name]!.restart, name).toBe('unless-stopped');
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

describe('.env.example（架構 §8）', () => {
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
  ])('含 %s', (k) => {
    expect(keys.has(k)).toBe(true);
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
