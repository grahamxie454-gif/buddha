import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyPluginAsync } from 'fastify';
import { PUBLIC_DIR } from '../db/paths.js';
import { SITE_NAME } from '../services/format.js';
import { html } from '../views/html.js';
import { renderPage } from '../views/layout.js';

/** Web App Manifest：讓手機可以「安裝」成 App（ADR 0057）。 */
export const MANIFEST = {
  name: `${SITE_NAME}・廣論研討`,
  short_name: '廣論研討',
  description: '菩提道次第廣論逐段對讀與自學研討（非官方）',
  lang: 'zh-Hant',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  background_color: '#fff3d4',
  theme_color: '#0a0f2e',
  icons: [
    { src: '/static/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/static/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    {
      src: '/static/icons/icon-maskable-512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    },
  ],
};

export const pwaRoutes: FastifyPluginAsync = async (app) => {
  const sw = await readFile(join(PUBLIC_DIR, 'sw.js'), 'utf8');

  app.get('/manifest.webmanifest', async (_req, reply) =>
    reply
      .type('application/manifest+json; charset=utf-8')
      .header('cache-control', 'public, max-age=3600')
      .send(JSON.stringify(MANIFEST)),
  );

  // 放在根目錄，Service Worker 才管得到整個網站；每次都確認有沒有新版
  app.get('/sw.js', async (_req, reply) =>
    reply.type('text/javascript; charset=utf-8').header('cache-control', 'no-cache').send(sw),
  );

  app.get('/offline', async (_req, reply) =>
    reply
      .header('cache-control', 'public, max-age=3600')
      .type('text/html; charset=utf-8')
      .send(
        renderPage({
          title: '目前離線',
          path: '/offline',
          body: html`<h1>目前沒有網路</h1>
            <p>這一頁還沒有讀過，離線時打不開。請連上網路後再試，或回到讀過的頁面。</p>
            <p><a class="btn btn-gold" href="/">回首頁</a></p>`,
        }),
      ),
  );
};
