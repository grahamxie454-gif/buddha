import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { importScripture } from '../../src/importer/run.js';
import { Browser } from '../helpers/authEnv.js';
import { createTestDatabase, testEnv, type TestDatabase } from '../helpers/db.js';
import { REAL_DATA_DIR } from '../helpers/importer.js';

/** 段落頁：廣海明月、止觀初探的播放列（ADR 0055、0065）。 */
describe('段落頁輸出：廣海明月、止觀初探', () => {
  let db: TestDatabase;
  let app: FastifyInstance;

  beforeAll(async () => {
    db = await createTestDatabase();
    const out = await importScripture(db.pool, { dataDir: REAL_DATA_DIR, code: 'lamrim' });
    if (!out.ok) throw new Error(out.errors.join('\n'));
    app = await buildApp({
      config: loadConfig(testEnv(db.url, { BASE_URL: 'https://study.example.ts.net' })),
      pool: db.pool,
    });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await db.drop();
  });

  const get = async (seg: string) => (await new Browser(app).get(`/lamrim/${seg}/`)).body;
  const tracksOf = (body: string, id: string): { ord: number; audioUrl?: string }[] => {
    const m = new RegExp(`id="${id}"[^>]*?data-tracks="([^"]*)"`).exec(body);
    expect(m, id).not.toBeNull();
    return JSON.parse(m![1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
  };

  it('廣海明月有對應的段：第二條播放列（前綴 gm-、data-attr=g）帶各講音檔，主播放列不受影響', async () => {
    const body = await get('1.2.1');
    expect(body).toContain('id="gm-lect-bar"');
    expect(body).toMatch(/id="gm-lect-bar"[^>]*data-layer="ghmy"/);
    expect(body).toMatch(/id="gm-lect-bar"[^>]*data-attr="g"/);
    expect(body).toContain('id="gm-lb-play"');
    expect(body).toContain('id="gm-lect-audio"');
    // 沒有「修正對應」「這句對錯了」（只有日常講記有）
    const gm = body.slice(body.indexOf('id="gm-lect-bar"'));
    const gmBar = gm.slice(0, gm.indexOf('id="gm-lb-live"'));
    expect(gmBar).not.toContain('lb-fix-open');
    expect(gmBar).not.toContain('lb-report');
    const tracks = tracksOf(body, 'gm-lect-bar');
    expect(tracks.length).toBeGreaterThan(0);
    expect(tracks.every((t) => (t.audioUrl ?? '').startsWith('https://'))).toBe(true);
    expect(body).toMatch(/<span class="sn" data-n="\d+"[^>]*data-g="[^"]+" data-ga="\d"/);
  });

  it('日常講記與廣海明月都有對應的段：兩條播放列都在，原文句子同時帶 data-j 與 data-g', async () => {
    for (const seg of ['0', '1.1', '1.2.1', '1.3.2', '2.1', '2.2', '3.1.1']) {
      const body = await get(seg);
      if (!body.includes('id="lect-bar"') || !body.includes('id="gm-lect-bar"')) continue;
      expect(body).toMatch(/<span class="sn" data-n="\d+"(?=[^>]* data-j=")[^>]* data-g="/);
      return;
    }
    throw new Error('找不到兩層都有對應的段');
  });

  it('止觀初探有對應的段：第三條播放列（前綴 zr-、data-attr=z）帶各講 mp3，不再有 #zr-data', async () => {
    const body = await get('Z3');
    expect(body).toMatch(/id="zr-lect-bar"[^>]*data-layer="zhenru"/);
    expect(body).toMatch(/id="zr-lect-bar"[^>]*data-attr="z"/);
    expect(body).toContain('id="zr-lb-play"');
    expect(body).toContain('id="zr-lect-audio"');
    expect(body).not.toContain('id="zr-data"');
    expect(body).toMatch(/<span class="sn" data-n="\d+"[^>]*data-z="[^"]+" data-za="\d"/);
    const tracks = tracksOf(body, 'zr-lect-bar');
    expect(tracks.length).toBeGreaterThan(0);
    expect(
      tracks.every((t) => (t.audioUrl ?? '').includes('cdn.amec.amrtf.org/volumeMedia/')),
    ).toBe(true);
    // 止觀篇沒有廣海明月
    expect(body).not.toContain('id="gm-lect-bar"');
  });

  it('鳳山寺版有對應的段：第四條播放列（前綴 fs-、data-attr=f）帶各卷 mp3；原文句帶 data-f', async () => {
    const body = await get('2.1');
    expect(body).toMatch(/id="fs-lect-bar"[^>]*data-layer="fengshan"/);
    expect(body).toMatch(/id="fs-lect-bar"[^>]*data-attr="f"/);
    expect(body).toContain('id="fs-lb-play"');
    expect(body).toContain('id="fs-lect-audio"');
    expect(body).toMatch(/<span class="sn" data-n="\d+"[^>]*data-f="[^"]+" data-fa="\d"/);
    const tracks = tracksOf(body, 'fs-lect-bar');
    expect(tracks.length).toBeGreaterThan(0);
    expect(tracks.every((t) => (t.audioUrl ?? '').includes('/volumeMedia/B000028/'))).toBe(true);
  });

  it('鳳山寺版、廣海明月、止觀初探分頁各卷的原播放條有 data-wired（有底部播放列時由 CSS 隱藏）', async () => {
    const fs = (await new Browser(app).get('/lamrim/2.1/layer/fengshan/?fragment=1')).body;
    expect(fs).toMatch(/<audio[^>]*data-wired="1"/);
    const gm = (await new Browser(app).get('/lamrim/2.1/layer/ghmy/?fragment=1')).body;
    expect(gm).toMatch(/<audio[^>]*data-wired="1"/);
    const zr = (await new Browser(app).get('/lamrim/Z3/layer/zhenru/?fragment=1')).body;
    expect(zr).toMatch(/<audio[^>]*data-wired="1"/);
    // 只有 YouTube 的那一講（0096）仍是連結
    const yt = (
      await new Browser(app).get('/lamrim/Z6.2.1.3.2.1.2.1.2.1.3/layer/zhenru/?fragment=1')
    ).body;
    expect(yt).toMatch(/<a href="https:\/\/youtu\.be\//);
  });

  it('沒有這幾層的段落：沒有第二、三、四條播放列，原文沒有 data-g／data-z／data-f', async () => {
    const body = await get('S1'); // 上士道
    expect(body).not.toContain('gm-lect-bar');
    expect(body).not.toContain('zr-lect-bar');
    expect(body).not.toContain('fs-lect-bar');
    expect(body).not.toMatch(/ data-[gzf]="/);
  });

  it('各分頁的底部播放列與各卷原播放條：四層在有播放列時都隱藏原播放條（YouTube 連結不是播放條，保留）', async () => {
    const css = await new Browser(app).get('/static/css/reader.css');
    expect(css.body).toMatch(/\[data-layer='jiangji'\] \.lect-audio\[data-wired\]/);
    expect(css.body).not.toMatch(/body:has\(#lect-bar\) \.lect-audio\[data-wired\]/);
    // 鳳山寺版（ADR 0067）比照日常講記：有底部播放列就隱藏各則的原播放條
    expect(css.body).toMatch(/\[data-layer='fengshan'\] \.lect-audio\[data-wired\]/);
    expect(css.body).toMatch(/\[data-layer='ghmy'\] \.lect-audio\[data-wired\]/);
    expect(css.body).toMatch(/\[data-layer='zhenru'\] \.lect-audio\[data-wired\]/);
  });
});
