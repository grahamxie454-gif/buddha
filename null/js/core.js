/* 共用工具：色票、畫布舞台、字形取點、鐘聲、章節導覽 */
(() => {
  'use strict';
  const K = window.K = {};
  K.$ = (s, r) => (r || document).querySelector(s);
  K.$$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  K.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  K.motion = K.reduced ? 0.25 : 1;
  K.clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  K.lerp = (a, b, t) => a + (b - a) * t;
  K.smooth = (a, b, x) => { const t = K.clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  K.say = (el, text) => { if (el) el.textContent = text; };

  /* 色票：一律讀 CSS 變數，主題切換時通知各畫布重畫 */
  const NAMES = ['ground', 'panel', 'ink', 'mute', 'line', 'gold', 'azure', 'cinnabar'];
  const subs = [];
  K.colors = {};
  K.readColors = () => {
    const cs = getComputedStyle(document.documentElement);
    NAMES.forEach(n => { K.colors[n] = cs.getPropertyValue('--' + n).trim() || '#888888'; });
  };
  K.rgba = (name, a) => {
    const h = K.colors[name] || '#888888';
    const n = parseInt(h.slice(1), 16);
    return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + a + ')';
  };
  K.onTheme = fn => subs.push(fn);
  const themeChanged = () => { K.readColors(); subs.forEach(f => f()); };
  new MutationObserver(themeChanged).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', themeChanged);
  K.readColors();

  /* 畫布舞台：處理解析度、尺寸變化，只有在畫面內才跑動畫 */
  K.stage = (canvas, o) => {
    const ctx = canvas.getContext('2d');
    let w = 0, h = 0, dpr = 1, visible = false, raf = 0, last = 0;
    const paint = dt => { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); o.draw(ctx, w, h, dt, performance.now() / 1000); };
    const size = () => {
      const r = canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const nw = Math.max(1, Math.round(r.width)), nh = Math.max(1, Math.round(r.height));
      if (nw === w && nh === h) return;
      w = nw; h = nh; dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      if (o.resize) o.resize(w, h);
      paint(0);
    };
    const frame = t => {
      raf = 0;
      if (!visible) return;
      const dt = Math.min(0.05, (t - last) / 1000 || 0.016); last = t;
      paint(dt);
      raf = requestAnimationFrame(frame);
    };
    const kick = () => { if (!raf && visible) { last = performance.now(); raf = requestAnimationFrame(frame); } };
    new ResizeObserver(size).observe(canvas);
    new IntersectionObserver(es => { visible = es[es.length - 1].isIntersecting; kick(); }, { rootMargin: '60px' }).observe(canvas);
    K.onTheme(() => { if (w) paint(0); });
    size();
    return { ctx, kick, get w() { return w; }, get h() { return h; }, repaint: () => { if (w) paint(0); } };
  };

  /* 字形取點：把文字畫到離屏畫布，取出有墨的位置 */
  K.fDisplay = '"Cactus Classical Serif","Noto Serif TC","Songti TC","PMingLiU",serif';
  K.glyphPoints = (text, w, h, o) => {
    o = o || {};
    w = Math.max(2, Math.floor(w)); h = Math.max(2, Math.floor(h));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true });
    const n = Array.from(text).length || 1;
    const size = Math.min(h * (o.hScale || o.scale || 0.8), w * (o.scale || 0.8) / n);
    x.font = '400 ' + size + 'px ' + K.fDisplay;
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#000'; x.strokeStyle = '#000';
    x.fillText(text, w / 2, h / 2 + size * 0.03);
    if (o.bold) { x.lineWidth = size * o.bold; x.lineJoin = 'round'; x.strokeText(text, w / 2, h / 2 + size * 0.03); }
    const d = x.getImageData(0, 0, w, h).data, pts = [], step = o.step || 3;
    for (let yy = 0; yy < h; yy += step) {
      for (let xx = 0; xx < w; xx += step) {
        if (d[(yy * w + xx) * 4 + 3] > 120) pts.push([xx + (Math.random() - 0.5) * step, yy + (Math.random() - 0.5) * step]);
      }
    }
    return pts;
  };
  K.fontsReady = (document.fonts && document.fonts.load)
    ? Promise.race([
        document.fonts.load('64px "Cactus Classical Serif"', '空色就是'),
        new Promise(r => setTimeout(r, 5000))
      ]).catch(() => {})
    : Promise.resolve();

  /* 鐘聲：幾個衰減的正弦泛音合成的缽聲，預設關閉，只在點擊後發聲 */
  let ac = null, bellOn = false;
  K.bell = (f, vol) => {
    if (!bellOn) return;
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      if (ac.state === 'suspended') ac.resume();
      const t = ac.currentTime, out = ac.createGain();
      out.gain.value = vol || 0.22; out.connect(ac.destination);
      [[1, 1, 6], [2.76, 0.42, 4], [5.4, 0.2, 2.6], [8.93, 0.08, 1.5]].forEach(p => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'sine'; o.frequency.value = (f || 196) * p[0];
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(p[1], t + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t + p[2]);
        o.connect(g); g.connect(out); o.start(t); o.stop(t + p[2] + 0.1);
      });
    } catch (e) { /* 沒有聲音也不影響閱讀 */ }
  };
  const bBell = K.$('#tool-bell');
  if (bBell) bBell.addEventListener('click', () => {
    bellOn = !bellOn;
    bBell.setAttribute('aria-pressed', bellOn);
    bBell.textContent = bellOn ? '鐘聲 開' : '鐘聲';
    K.bell(196);
  });

  /* 晝夜切換 */
  const bTheme = K.$('#tool-theme');
  if (bTheme) bTheme.addEventListener('click', () => {
    const root = document.documentElement;
    const cur = root.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    root.setAttribute('data-theme', cur === 'dark' ? 'light' : 'dark');
  });

  /* 章節導覽：用網址片段記錄目前顯示的一觀 */
  const bar = K.$('.bar');
  const nav = K.$('#chapter-nav');
  const toggle = K.$('.chapter-toggle');
  const currentLabel = K.$('.chapter-current');
  const mobile = matchMedia('(max-width: 700px)');
  const chapters = new Map(K.$$('[data-sec]').map(section => [section.id, section]));
  const links = new Map(K.$$('[data-nav]', nav).map(link => [link.dataset.nav, link]));
  const menuIsOpen = () => toggle.getAttribute('aria-expanded') === 'true';

  function closeMenu(returnFocus = false) {
    if (!menuIsOpen()) return;
    toggle.setAttribute('aria-expanded', 'false');
    if (returnFocus) toggle.focus();
  }

  function showChapter(hash, focusHeading = false) {
    const id = chapters.has(hash) ? hash : 'xu';
    for (const [key, section] of chapters) {
      section.hidden = key !== id;
    }
    for (const [key, link] of links) {
      if (key === id) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    currentLabel.textContent = K.$('.chapter-label', links.get(id)).textContent;
    closeMenu();
    if (focusHeading) {
      const heading = K.$('h1, h2', chapters.get(id));
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  bar.addEventListener('click', event => {
    const link = event.target.closest('a[href^="#"]');
    if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (location.hash !== link.hash) history.pushState(null, '', link.hash);
    showChapter(link.hash.slice(1), true);
  });
  toggle.addEventListener('click', () => {
    if (menuIsOpen()) closeMenu();
    else {
      toggle.setAttribute('aria-expanded', 'true');
      K.$('[aria-current="page"]', nav).focus();
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menuIsOpen()) {
      event.preventDefault();
      closeMenu(true);
    }
  });
  document.addEventListener('pointerdown', event => {
    if (menuIsOpen() && !nav.contains(event.target) && !toggle.contains(event.target)) closeMenu();
  });
  mobile.addEventListener('change', () => closeMenu());
  window.addEventListener('hashchange', () => showChapter(location.hash.slice(1)));
  toggle.hidden = false;
  showChapter(location.hash.slice(1));
})();
