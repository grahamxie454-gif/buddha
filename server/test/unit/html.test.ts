import { describe, expect, it } from 'vitest';
import { esc, html, raw } from '../../src/views/html.js';

describe('html 樣板跳脫', () => {
  it('插入的字串一律跳脫', () => {
    const evil = `<script>alert("x")</script>&'`;
    expect(html`<p>${evil}</p>`.value).toBe(
      '<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;</p>',
    );
  });
  it('raw 與巢狀 html 不再跳脫；陣列串接；null／false 省略', () => {
    const inner = html`<b>${'<'}</b>`;
    expect(html`<i>${inner}</i>${raw('<hr>')}${[1, 'a']}${null}${false}${undefined}`.value).toBe(
      '<i><b>&lt;</b></i><hr>1a',
    );
  });
  it('esc 處理屬性用引號', () => {
    expect(esc(`"a" 'b'`)).toBe('&quot;a&quot; &#39;b&#39;');
  });
});
