import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { plainText, sanitizeHtml } from '../../src/importer/sanitize.js';

const SEGMENTS = join(import.meta.dirname, '..', '..', '..', 'data', 'lamrim', 'segments');

describe('sanitizeHtml（架構 §9.3）', () => {
  it('移除 script 與其內容', () => {
    expect(sanitizeHtml('<p>甲</p><script>alert(1)</script>')).toBe('<p>甲</p>');
  });

  it('移除 style、iframe、object 與其內容', () => {
    const out = sanitizeHtml(
      '<style>p{}</style><iframe src="http://x">壞</iframe><object>壞</object><p>乙</p>',
    );
    expect(out).toBe('<p>乙</p>');
  });

  it('移除 on* 事件屬性', () => {
    const out = sanitizeHtml('<p onclick="x()" class="a">甲</p><img src="/a.png" onerror="x()">');
    expect(out).not.toMatch(/onclick|onerror/i);
    expect(out).toContain('class="a"');
  });

  it('移除 javascript: 連結，保留 http/https 與站內連結', () => {
    expect(sanitizeHtml('<a href="javascript:alert(1)">壞</a>')).not.toMatch(/javascript/i);
    expect(sanitizeHtml('<a href=" JaVaScRiPt:alert(1)">壞</a>')).not.toMatch(/javascript/i);
    expect(sanitizeHtml('<a href="https://amec.amrtf.org/x">好</a>')).toContain(
      'href="https://amec.amrtf.org/x"',
    );
    expect(sanitizeHtml('<a href="/lamrim/1.1/">好</a>')).toContain('href="/lamrim/1.1/"');
    expect(sanitizeHtml('<a href="data:text/html,x">壞</a>')).not.toMatch(/data:/);
    expect(sanitizeHtml('<img src="javascript:x">')).not.toMatch(/javascript/i);
  });

  it('保留逐句對應的標記（span 的 class 與 data-s），其他 data-* 與非 span 的 data-s 一律移除', () => {
    const mark =
      '<span class="sent" data-s="3">甲</span><span class="hz-anchor" data-s="3"></span>';
    expect(sanitizeHtml(mark)).toBe(mark);
    const out = sanitizeHtml(
      '<p data-s="1" data-x="2"><span data-x="2" data-s="4" style="x:y">乙</span></p>',
    );
    expect(out).toBe('<p><span data-s="4">乙</span></p>');
  });

  it('保留 class（如 scripture-kai、supannotation-ba）與頁碼標記', () => {
    const html =
      '<p class="no-indent"><span class="scripture-kai">敬禮</span><span class="supannotation-ba">註</span><span class="pg">〔P.3〕</span></p>';
    expect(sanitizeHtml(html)).toBe(html);
  });

  it('保留表格、上下標與 colspan/rowspan，丟掉 style 屬性', () => {
    const out = sanitizeHtml(
      '<table><tbody><tr><td colspan="2" rowspan="3" style="x:y">格</td></tr></tbody></table><sup>1</sup><sub>2</sub>',
    );
    expect(out).toContain('colspan="2"');
    expect(out).toContain('rowspan="3"');
    expect(out).not.toContain('style');
    expect(out).toContain('<sup>1</sup><sub>2</sub>');
  });

  it('不在白名單的標籤被移除，但文字保留', () => {
    expect(sanitizeHtml('<font color="red">字</font>')).toBe('字');
  });
});

describe('plainText', () => {
  it('去標記並還原實體', () => {
    expect(plainText('<p>甲&amp;乙<br>丙</p><span class="x">丁</span>&lt;')).toBe('甲&乙丙丁<');
  });
});

describe('全部段檔：淨化前後純文字逐字相同（M2-6、ADR 0010）', () => {
  const files = readdirSync(SEGMENTS).filter((f) => f.endsWith('.json'));
  it('有 426 個段檔', () => {
    expect(files.length).toBe(426);
  });
  it('每個層每筆內容的文字不變，class 不丟', () => {
    let checked = 0;
    for (const f of files) {
      const d = JSON.parse(readFileSync(join(SEGMENTS, f), 'utf8')) as Record<string, unknown>;
      for (const [k, v] of Object.entries(d)) {
        const items = Array.isArray(v) ? v : typeof v === 'object' && v ? [v] : [];
        for (const it of items as { html?: string }[]) {
          if (typeof it.html !== 'string') continue;
          const clean = sanitizeHtml(it.html);
          expect(plainText(clean), `${f} ${k}`).toBe(plainText(it.html));
          const classes = (h: string) => [...h.matchAll(/class="([^"]*)"/g)].map((m) => m[1]);
          expect(classes(clean), `${f} ${k} class`).toEqual(classes(it.html));
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(300);
  });
});
