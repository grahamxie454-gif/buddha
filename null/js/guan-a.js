/* 序（墨點字）、第二觀（析車）、第三觀（緣起網） */
(() => {
  'use strict';
  const K = window.K, $ = K.$, $$ = K.$$;

  /* ── 墨點字：一群流動的點聚成字形。序與結共用 ── */
  K.inkGlyph = (canvas, opt) => {
    const texts = opt.texts;
    let idx = 0, pts = [[0, 0]], P = [], W = 0, H = 0, lastSwitch = null;
    const mouse = { x: -1e4, y: -1e4 };

    const near = (x, y) => {
      let best = pts[0], bd = Infinity;
      for (let k = 0; k < 6; k++) {
        const q = pts[(Math.random() * pts.length) | 0];
        const d = (q[0] - x) * (q[0] - x) + (q[1] - y) * (q[1] - y);
        if (d < bd) { bd = d; best = q; }
      }
      return best;
    };
    const sample = () => {
      pts = K.glyphPoints(texts[idx], W, H, { step: 3, scale: opt.scale || 0.86, bold: 0.045 });
      if (!pts.length) pts = [[W / 2, H / 2]];
    };
    const build = () => {
      sample();
      const n = Math.min(pts.length, K.clamp(Math.round(W * H / 75), 1200, 3400));
      P = [];
      for (let i = 0; i < n; i++) {
        const q = pts[(Math.random() * pts.length) | 0];
        P.push({ x: q[0], y: q[1], vx: 0, vy: 0, tx: q[0], ty: q[1], life: Math.random() * 8, s: 1 + Math.random() * 1.7, a: 0.35 + Math.random() * 0.6, g: Math.random() < 0.08 });
      }
      if (opt.onCount) opt.onCount(n);
    };
    const retarget = () => {
      sample();
      P.forEach(p => { const q = pts[(Math.random() * pts.length) | 0]; p.tx = q[0]; p.ty = q[1]; });
    };
    const scatter = () => { P.forEach(p => { p.vx += (Math.random() - 0.5) * 1500; p.vy += (Math.random() - 0.5) * 1500; }); };

    K.stage(canvas, {
      resize(w, h) { W = w; H = h; build(); },
      draw(ctx, w, h, dt, t) {
        if (opt.period && dt > 0) {
          if (lastSwitch === null) lastSwitch = t;
          else if (t - lastSwitch > opt.period / K.motion) { lastSwitch = t; idx = (idx + 1) % texts.length; retarget(); }
        }
        ctx.clearRect(0, 0, w, h);
        const R = Math.min(w, h) * 0.26, R2 = R * R;
        for (let pass = 0; pass < 2; pass++) {
          ctx.fillStyle = pass ? K.colors.gold : K.colors.ink;
          for (let i = 0; i < P.length; i++) {
            const p = P[i];
            if ((p.g ? 1 : 0) !== pass) continue;
            if (dt > 0) {
              p.life -= dt * K.motion;
              if (p.life <= 0) { const q = near(p.tx, p.ty); p.tx = q[0]; p.ty = q[1]; p.life = 3 + Math.random() * 7; }
              let ax = (p.tx - p.x) * 18, ay = (p.ty - p.y) * 18;
              const dx = p.x - mouse.x, dy = p.y - mouse.y, d2 = dx * dx + dy * dy;
              if (d2 < R2) { const d = Math.sqrt(d2) + 0.01, f = (1 - d / R) * 2600; ax += dx / d * f; ay += dy / d * f; }
              p.vx = (p.vx + ax * dt) * 0.9; p.vy = (p.vy + ay * dt) * 0.9;
              p.x += p.vx * dt; p.y += p.vy * dt;
            }
            ctx.globalAlpha = p.a;
            ctx.fillRect(p.x, p.y, p.s, p.s);
          }
        }
        ctx.globalAlpha = 1;
      }
    });
    canvas.addEventListener('pointermove', e => { const r = canvas.getBoundingClientRect(); mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; });
    canvas.addEventListener('pointerleave', () => { mouse.x = mouse.y = -1e4; });
    canvas.addEventListener('pointerdown', () => { scatter(); K.bell(147, 0.12); });
    K.fontsReady.then(() => { if (W) build(); });
    return { scatter };
  };

  const hero = $('#cv-hero');
  if (hero) K.inkGlyph(hero, { texts: ['空'], onCount: n => K.say($('#hero-count'), n.toLocaleString('en-US')) });

  /* ── 第二觀：析車 ── */
  (() => {
    const svg = $('#che'); if (!svg) return;
    const parts = $$('.part', svg), tray = $('#che-tray'), say = $('#che-say'), reset = $('#che-reset');
    const names = {}, order = [];
    parts.forEach(p => { if (p.dataset.name) { names[p.dataset.part] = p.dataset.name; order.push(p.dataset.part); } });
    const off = new Set();
    let emptied = false;

    const line = last => {
      const n = off.size, nm = last ? names[last] : '';
      if (n === 0) return emptied ? '車回來了。可是你裝回去的只有零件，沒有另外裝上一樣叫「車」的東西。' : '六樣零件都在。這是一輛車。';
      if (!off.has(last)) return '裝回了' + nm + '。現在它算不算一輛車？';
      if (n === 1) return '少了' + nm + '。大概還算一輛車。';
      if (n === 2) return '又少了' + nm + '。壞掉的車，還是車嗎？';
      if (n === 3) return '只剩一半。這時你還叫它車嗎？';
      if (n === 4) return '剩兩樣零件。車是在哪一步消失的？';
      if (n === 5) { const left = order.find(id => !off.has(id)); return '只剩' + names[left] + '。它是車嗎？它剛才是「車的一部分」嗎？'; }
      return '零件一樣不少，都在下面。車呢？';
    };
    const render = last => {
      parts.forEach(p => {
        const o = off.has(p.dataset.part);
        p.classList.toggle('off', o);
        if (p.hasAttribute('tabindex')) p.setAttribute('aria-pressed', o);
      });
      tray.textContent = '';
      if (off.size) { const l = document.createElement('span'); l.className = 'tray-label'; l.textContent = '已拆下'; tray.appendChild(l); }
      off.forEach(id => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'chip'; b.textContent = names[id]; b.title = '把' + names[id] + '裝回去';
        b.addEventListener('click', () => toggle(id));
        tray.appendChild(b);
      });
      reset.disabled = off.size === 0;
      K.say(say, line(last));
      if (off.size === order.length) { emptied = true; K.bell(196); }
    };
    const toggle = id => { if (off.has(id)) off.delete(id); else off.add(id); render(id); };
    parts.forEach(p => {
      if (!p.dataset.name) return;
      p.addEventListener('click', () => toggle(p.dataset.part));
      p.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(p.dataset.part); } });
    });
    reset.addEventListener('click', () => { off.clear(); render(null); });
  })();

  /* ── 第三觀：緣起網 ── */
  (() => {
    const svg = $('#wang'); if (!svg) return;
    const say = $('#wang-say'), bCut = $('#wang-cut'), bReset = $('#wang-reset');
    const NS = 'http://www.w3.org/2000/svg';
    const D = {
      tea: ['一杯茶', ['leaf', 'water', 'cup', 'heat', 'maker', 'you']],
      leaf: ['茶葉', ['bush', 'picker', 'roast']],
      water: ['水', ['rain', 'river', 'plant']],
      cup: ['茶杯', ['clay', 'kiln', 'potter']],
      heat: ['火候', ['fuel', 'air']],
      maker: ['泡茶的人', ['parents', 'food', 'skill']],
      you: ['喝茶的你', ['thirst', 'word', 'parents']],
      bush: ['茶樹', ['soil', 'rain', 'sun', 'oldbush']],
      picker: ['採茶人', ['food', 'parents', 'market']],
      roast: ['製茶師', ['skill', 'fuel']],
      rain: ['雨', ['cloud']],
      river: ['河流', ['rain', 'mount']],
      plant: ['淨水廠', ['worker', 'power']],
      clay: ['陶土', ['mount', 'rain']],
      kiln: ['窯火', ['fuel', 'air']],
      potter: ['陶工', ['skill', 'food']],
      fuel: ['燃料', ['forest']],
      air: ['氧氣', ['forest', 'sea']],
      parents: ['父母', ['ancestors', 'food']],
      food: ['食物', ['farmer', 'soil', 'sun']],
      skill: ['師傅教的手藝', ['teacher', 'word']],
      thirst: ['口渴', ['body']],
      word: ['「茶」這個字', ['lang']],
      soil: ['土壤', ['mount', 'decay']],
      sun: ['陽光', ['fusion']],
      oldbush: ['上一代茶樹', []],
      market: ['買茶的人', ['you']],
      cloud: ['雲', ['sea', 'sun', 'wind']],
      mount: ['山與岩石', ['crust']],
      worker: ['值班的工人', ['food', 'parents']],
      power: ['電', ['fuel', 'sun']],
      forest: ['森林', ['sun', 'soil', 'rain']],
      sea: ['海', ['river']],
      ancestors: ['祖先', []],
      farmer: ['農夫', ['parents', 'skill']],
      teacher: ['師傅的師傅', []],
      lang: ['語言', ['ancestors']],
      body: ['身體', ['food', 'water']],
      decay: ['落葉與微生物', ['forest']],
      fusion: ['恆星的核融合', ['gravity']],
      wind: ['風', ['sun']],
      crust: ['地殼運動', []],
      gravity: ['重力', []]
    };
    const el = (tag, at) => { const e = document.createElementNS(NS, tag); if (at) Object.keys(at).forEach(k => e.setAttribute(k, at[k])); return e; };
    let gL, gN, nodes, byId, links, W = 800, H = 500, alpha = 0, raf = 0, visible = false;

    const count = () => nodes.length - 1;
    const add = (id, from) => {
      if (byId[id]) return byId[id];
      const lab = D[id][0], kids = D[id][1];
      const n = { id, lab, vx: 0, vy: 0, open: false, w: Array.from(lab).length * 14.5 + 22,
        x: from ? from.x + (Math.random() - 0.5) * 80 : W / 2, y: from ? from.y + (Math.random() - 0.5) * 80 : H / 2 };
      const g = el('g', { class: 'nd' + (id === 'tea' ? ' root' : '') + (kids.length ? '' : ' end'), tabindex: 0, role: 'button', 'aria-label': lab });
      g.appendChild(el('rect', { x: -n.w / 2, y: -15, width: n.w, height: 30, rx: 15 }));
      const t = el('text', { 'text-anchor': 'middle', dy: '.36em' }); t.textContent = lab; g.appendChild(t);
      g.addEventListener('click', () => open(n, true));
      g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(n, true); } });
      gN.appendChild(g); n.g = g; nodes.push(n); byId[id] = n;
      return n;
    };
    const link = (a, b) => {
      if (a === b || links.some(l => (l.a === a && l.b === b) || (l.a === b && l.b === a))) return;
      const ln = el('line'); gL.appendChild(ln); links.push({ a, b, ln });
    };
    const open = (n, talk) => {
      const kids = D[n.id][1];
      if (!kids.length) { if (talk) K.say(say, '「' + n.lab + '」還可以再問下去，這裡先停。已看見 ' + count() + ' 個緣。'); return; }
      if (n.open) { if (talk) K.say(say, '「' + n.lab + '」已經展開了。試試虛線框。'); return; }
      const before = nodes.length;
      n.open = true; n.g.classList.add('open');
      kids.forEach(k => link(n, add(k, n)));
      alpha = 1; kick();
      if (talk) {
        const fresh = nodes.length - before;
        const names = kids.map(k => D[k][0]).join('、');
        K.say(say, '「' + n.lab + '」靠著' + names + '。' + (fresh ? '' : '這些你都見過了，線又多了幾條。') + '已看見 ' + count() + ' 個緣。');
      }
    };
    const tick = () => {
      const n = nodes.length, L = K.clamp(Math.min(W, H) / 5.2, 66, 104);
      for (let i = 0; i < n; i++) {
        const a = nodes[i];
        for (let j = i + 1; j < n; j++) {
          const b = nodes[j];
          let dx = a.x - b.x, dy = a.y - b.y;
          if (!dx && !dy) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; }
          const d = Math.max(14, Math.sqrt(dx * dx + dy * dy)), f = 30 * (1 + (a.w + b.w) / 150) / d;
          a.vx += dx / d * f; a.vy += dy / d * f; b.vx -= dx / d * f; b.vy -= dy / d * f;
          const ox = (a.w + b.w) / 2 + 8 - Math.abs(dx), oy = 38 - Math.abs(dy);
          if (ox > 0 && oy > 0) {
            if (oy < ox) { const s = (dy >= 0 ? 1 : -1) * oy * 0.5; a.y += s; b.y -= s; }
            else { const s = (dx >= 0 ? 1 : -1) * ox * 0.5; a.x += s; b.x -= s; }
          }
        }
      }
      links.forEach(l => {
        const dx = l.b.x - l.a.x, dy = l.b.y - l.a.y, d = Math.hypot(dx, dy) || 1, f = (d - L) * 0.03;
        l.a.vx += dx / d * f; l.a.vy += dy / d * f; l.b.vx -= dx / d * f; l.b.vy -= dy / d * f;
      });
      nodes.forEach(p => {
        const pull = p.id === 'tea' ? 0.03 : 0.0022;
        p.vx += (W / 2 - p.x) * pull; p.vy += (H / 2 - p.y) * pull * 1.5;
        p.vx *= 0.8; p.vy *= 0.8;
        p.x = K.clamp(p.x + p.vx * alpha, p.w / 2 + 4, W - p.w / 2 - 4);
        p.y = K.clamp(p.y + p.vy * alpha, 20, H - 20);
      });
      alpha *= 0.992;
    };
    const paint = () => {
      nodes.forEach(p => p.g.setAttribute('transform', 'translate(' + p.x.toFixed(1) + ',' + p.y.toFixed(1) + ')'));
      links.forEach(l => { l.ln.setAttribute('x1', l.a.x.toFixed(1)); l.ln.setAttribute('y1', l.a.y.toFixed(1)); l.ln.setAttribute('x2', l.b.x.toFixed(1)); l.ln.setAttribute('y2', l.b.y.toFixed(1)); });
    };
    const frame = () => {
      raf = 0;
      if (!visible || alpha < 0.02) return;
      tick(); tick(); paint();
      raf = requestAnimationFrame(frame);
    };
    const kick = () => { if (!raf && visible) raf = requestAnimationFrame(frame); };
    const init = () => {
      svg.textContent = '';
      gL = el('g'); gN = el('g'); svg.appendChild(gL); svg.appendChild(gN);
      nodes = []; byId = {}; links = [];
      svg.classList.remove('cut'); bCut.setAttribute('aria-pressed', 'false'); bCut.textContent = '把茶單獨切出來';
      open(add('tea', null), false);
      for (let i = 0; i < 160; i++) tick();
      alpha = 0.5; paint(); kick();
      K.say(say, '一杯茶，眼前有六個緣。');
    };
    new ResizeObserver(() => {
      const r = svg.getBoundingClientRect();
      if (r.width < 10) return;
      W = Math.round(r.width); H = Math.round(r.height);
      svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
      alpha = Math.max(alpha, 0.6); kick();
    }).observe(svg);
    new IntersectionObserver(es => { visible = es[es.length - 1].isIntersecting; kick(); }, { rootMargin: '60px' }).observe(svg);
    bCut.addEventListener('click', () => {
      const on = svg.classList.toggle('cut');
      bCut.setAttribute('aria-pressed', on);
      bCut.textContent = on ? '把緣接回去' : '把茶單獨切出來';
      K.say(say, on ? '切斷所有的緣之後，留下來的不是一杯「獨立的茶」。什麼都沒有留下。' : '緣接回來，茶也回來了。已看見 ' + count() + ' 個緣。');
      if (on) K.bell(196);
    });
    bReset.addEventListener('click', init);
    const r0 = svg.getBoundingClientRect();
    if (r0.width > 10) { W = Math.round(r0.width); H = Math.round(r0.height); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); }
    init();
  })();
})();
