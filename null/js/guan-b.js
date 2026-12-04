/* 第四觀（漩渦、芭蕉）、第五觀（短片、指出誕生的一刻）、第六觀（透鏡與四問） */
(() => {
  'use strict';
  const K = window.K, $ = K.$, $$ = K.$$;
  const TAU = Math.PI * 2;

  /* ── 第四觀：漩渦 ── */
  (() => {
    const cv = $('#cv-xuan'); if (!cv) return;
    const say = $('#xuan-say'), bFlow = $('#xuan-flow'), bMark = $('#xuan-mark');
    let P = [], W = 0, H = 0, Rm = 1, flow = 1, target = 1, mark = null, wipe = true;
    const spawn = (p, rim) => { p.r = rim ? Rm : 10 + (Rm - 10) * Math.sqrt(Math.random()); p.th = Math.random() * TAU; };

    K.stage(cv, {
      resize(w, h) {
        W = w; H = h; Rm = Math.hypot(w, h) / 2 + 8; P = [];
        const n = w < 520 ? 620 : 1150;
        for (let i = 0; i < n; i++) { const p = {}; spawn(p, false); P.push(p); }
        mark = null; wipe = true; bMark.disabled = false;
      },
      draw(ctx, w, h, dt) {
        flow += (target - flow) * Math.min(1, dt * 2);
        /* 水流越弱，舊的軌跡擦得越快；完全停止時不留殘影 */
        if (wipe || dt === 0 || flow < 0.04) { ctx.fillStyle = K.colors.panel; ctx.fillRect(0, 0, w, h); wipe = false; }
        else { ctx.fillStyle = K.rgba('panel', 0.09 + (1 - flow) * 0.3); ctx.fillRect(0, 0, w, h); }
        const cx = w / 2, cy = h / 2, sp = flow * K.motion * dt;
        let mx0 = 0, my0 = 0, mx1 = 0, my1 = 0, markMoved = false;
        ctx.strokeStyle = K.rgba('ink', 0.62); ctx.lineWidth = 1.2; ctx.lineCap = 'round';
        ctx.beginPath();
        for (let i = 0; i < P.length; i++) {
          const p = P[i];
          const x0 = cx + Math.cos(p.th) * p.r, y0 = cy + Math.sin(p.th) * p.r;
          p.th += 250 / (p.r + 28) * sp;
          p.r -= (14 + 900 / (p.r + 24)) * sp;
          if (p.r < 8) {
            if (p === mark) {
              mark = null; bMark.disabled = false;
              K.say(say, '那滴水流走了。漩渦還在原地，裡面已經沒有剛才那滴水。');
              K.bell(196);
            }
            spawn(p, true);
            continue;
          }
          const x1 = cx + Math.cos(p.th) * p.r, y1 = cy + Math.sin(p.th) * p.r;
          if (p === mark) { mx0 = x0; my0 = y0; mx1 = x1; my1 = y1; markMoved = true; continue; }
          ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
        }
        ctx.stroke();
        if (flow < 0.6) {
          ctx.fillStyle = K.rgba('ink', (1 - flow / 0.6) * 0.5);
          for (let i = 0; i < P.length; i++) { const p = P[i]; ctx.fillRect(cx + Math.cos(p.th) * p.r - 0.8, cy + Math.sin(p.th) * p.r - 0.8, 1.7, 1.7); }
        }
        if (mark && markMoved) {
          ctx.strokeStyle = K.colors.cinnabar; ctx.lineWidth = 3.2;
          ctx.beginPath(); ctx.moveTo(mx0, my0); ctx.lineTo(mx1, my1); ctx.stroke();
          ctx.fillStyle = K.colors.cinnabar;
          ctx.beginPath(); ctx.arc(mx1, my1, 4.2, 0, TAU); ctx.fill();
        }
      }
    });
    K.onTheme(() => { wipe = true; });
    bMark.addEventListener('click', () => {
      if (!P.length) return;
      mark = P[0]; mark.r = Math.min(W, H) * 0.46; mark.th = Math.random() * TAU;
      bMark.disabled = true;
      if (target === 0) { target = 1; bFlow.setAttribute('aria-pressed', 'false'); bFlow.textContent = '關掉水流'; }
      K.say(say, '紅點是一滴水。看它流進漩渦。');
    });
    bFlow.addEventListener('click', () => {
      const off = target === 1;
      target = off ? 0 : 1;
      bFlow.setAttribute('aria-pressed', off);
      bFlow.textContent = off ? '打開水流' : '關掉水流';
      K.say(say, off ? '水一滴也沒少。漩渦不見了。' : '水一流動，漩渦又出現了。它是水流的樣子，水流以外沒有它。');
    });
  })();

  /* ── 第四觀：芭蕉 ── */
  (() => {
    const svg = $('#ba'); if (!svg) return;
    const rings = $$('.ring', svg), labs = $$('.rl', svg), core = $('.core', svg), box = $('#ba-text'), say = $('#ba-say'), reset = $('#ba-reset');
    const T = [
      ['色', '身體', '細胞不斷汰換，吃下去的食物變成身體，身體又回到大地。沒有一個原子是你專屬的。', '如聚沫：河面上聚起的一團泡沫。'],
      ['受', '感受', '苦、樂、不苦不樂，生起幾秒就換下一個。你留不住任何一個感受。', '如水上泡：雨滴打在水面的水泡。'],
      ['想', '認知', '把眼前的東西認成「這是什麼」。它靠記憶和語言，換一種語言就換一種切法。', '如春時燄：熱天遠處的水影，走近就沒有。'],
      ['行', '意志與習慣', '念頭、衝動、決定，一個推著一個。找不到推動第一個念頭的那隻手。', '如芭蕉：層層剝開，沒有實心。'],
      ['識', '覺知', '知道「有東西出現」的那個知道。它跟著對象生滅，對象不在時也找不到它。', '如幻：幻術師變出來的象與馬。']
    ];
    const first = box.innerHTML;
    let k = 0;
    const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; e.textContent = text; return e; };
    const show = () => {
      rings.forEach((r, i) => { r.classList.toggle('gone', i < k); r.classList.toggle('cur', i === k); });
      labs.forEach((l, i) => l.classList.toggle('gone', i < k));
      core.classList.toggle('show', k === 5);
      reset.disabled = k === 0;
      if (k === 0) { box.innerHTML = first; K.say(say, '還有五層。'); return; }
      const t = T[k - 1];
      box.textContent = '';
      const h = mk('h4', '', t[0]); h.appendChild(mk('small', '', t[1])); box.appendChild(h);
      box.appendChild(mk('p', '', t[2]));
      box.appendChild(mk('p', 'yu', t[3]));
      if (k === 5) box.appendChild(mk('p', '', '「我」是這五層一起運作時的名字。'));
      K.say(say, k < 5 ? '剝下了「' + t[0] + '」。還有' + '零一二三四'[5 - k] + '層。' : '五層都剝開了，中心沒有東西。剝下來的每一層卻都是真的。');
    };
    const peel = () => { if (k >= 5) return; k++; show(); if (k === 5) K.bell(196); };
    svg.addEventListener('click', peel);
    svg.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); peel(); } });
    reset.addEventListener('click', () => { k = 0; show(); });
    show();
  })();

  /* ── 一株植物的一生：u 從 0 到 1 走完種子、芽、花、新種子。短片與第七觀共用 ── */
  K.plantScene = (ctx, w, h, u, t) => {
    const S = K.smooth, L = K.lerp;
    const gy = h * 0.72, cx = w * 0.5, un = Math.min(w / 160, h / 90);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';

    const day = (u * 3) % 1;
    ctx.fillStyle = K.rgba('gold', 0.85);
    ctx.beginPath(); ctx.arc(w * (0.06 + 0.88 * day), gy - Math.sin(day * Math.PI) * h * 0.6, un * 3.2, 0, TAU); ctx.fill();

    const rain = S(0.09, 0.13, u) * (1 - S(0.22, 0.27, u));
    if (rain > 0.01) {
      ctx.strokeStyle = K.rgba('azure', 0.75 * rain); ctx.lineWidth = Math.max(1, un * 0.22);
      ctx.beginPath();
      for (let i = 0; i < 70; i++) {
        const rx = (i * 97.31) % w, ry = ((t * 0.9 + i * 0.137) % 1) * gy;
        ctx.moveTo(rx, ry); ctx.lineTo(rx - un * 0.7, Math.min(gy, ry + un * 2.6));
      }
      ctx.stroke();
    }

    ctx.fillStyle = K.rgba('ink', 0.07); ctx.fillRect(0, gy, w, h - gy);
    ctx.strokeStyle = K.rgba('ink', 0.55); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke();

    const sy = gy + un * 7;
    const F = 1 - S(0.93, 0.995, u);
    const g = S(0.15, 0.56, u), wz = S(0.80, 0.93, u);
    const rg = S(0.12, 0.36, u);

    if (rg > 0 && F > 0) {
      ctx.strokeStyle = K.rgba('ink', 0.45 * F); ctx.lineWidth = Math.max(1, un * 0.25);
      ctx.beginPath();
      for (let k = -1; k <= 1; k++) {
        ctx.moveTo(cx, sy);
        ctx.quadraticCurveTo(cx + k * un * 4 * rg, sy + un * 3 * rg, cx + k * un * 6 * rg, sy + un * (8 - Math.abs(k) * 2) * rg);
      }
      ctx.stroke();
    }

    const len = (sy - gy) + un * 40;
    const tipX = cx + Math.sin(t * 1.2) * un * g + wz * un * 10;
    const tipY = sy - len * g * (1 - 0.35 * wz);
    const c1x = cx - un * 4 * g, c1y = (sy + tipY) / 2;
    const B = s => { const a = (1 - s) * (1 - s), b = 2 * (1 - s) * s, c = s * s; return [a * cx + b * c1x + c * tipX, a * sy + b * c1y + c * tipY]; };

    if (g > 0 && F > 0) {
      ctx.strokeStyle = K.rgba('ink', 0.85 * F); ctx.lineWidth = Math.max(1.5, un * 0.55);
      ctx.beginPath(); ctx.moveTo(cx, sy); ctx.quadraticCurveTo(c1x, c1y, tipX, tipY); ctx.stroke();

      [[0.45, -1], [0.6, 1], [0.76, -1]].forEach(lf => {
        const lg = S(lf[0], lf[0] + 0.24, g);
        if (lg <= 0) return;
        const b = B(lf[0]), size = un * 8.5 * lg * (1 - 0.4 * wz), ang = 0.5 - 1.0 * wz;
        const dx = lf[1] * Math.cos(ang), dy = -Math.sin(ang), nx = -dy, ny = dx;
        const tx = b[0] + dx * size, ty = b[1] + dy * size, mx = b[0] + dx * size * 0.5, my = b[1] + dy * size * 0.5;
        ctx.beginPath(); ctx.moveTo(b[0], b[1]);
        ctx.quadraticCurveTo(mx + nx * size * 0.3, my + ny * size * 0.3, tx, ty);
        ctx.quadraticCurveTo(mx - nx * size * 0.3, my - ny * size * 0.3, b[0], b[1]);
        ctx.fillStyle = K.rgba('azure', 0.4 * F); ctx.fill();
        ctx.strokeStyle = K.rgba('ink', 0.6 * F); ctx.lineWidth = 1; ctx.stroke();
      });
    }

    const bud = S(0.50, 0.58, u), bloom = S(0.58, 0.70, u), fall = S(0.76, 0.88, u), sd = S(0.86, 0.97, u);
    if (bloom > 0 && F > 0) {
      const plen = un * 7.5 * bloom, pw = un * 2.8 * bloom;
      ctx.fillStyle = K.rgba('gold', 0.82 * F);
      for (let k = 0; k < 9; k++) {
        const fk = K.clamp(fall * 1.7 - k / 9 * 0.7, 0, 1);
        const px = tipX + Math.sin(k * 2.3) * un * 11 * fk, py = L(tipY, gy - un * 0.8, fk * fk);
        const rot = k / 9 * TAU + 0.2 + fk * 2.5 * (k % 2 ? 1 : -1);
        ctx.save(); ctx.translate(px, py); ctx.rotate(rot);
        ctx.beginPath(); ctx.ellipse(plen * 0.56, 0, plen * 0.5, pw * 0.5, 0, 0, TAU); ctx.fill();
        ctx.restore();
      }
    }
    if (bud > 0 && F > 0) {
      ctx.fillStyle = K.rgba('ink', 0.9 * F);
      ctx.beginPath(); ctx.arc(tipX, tipY, un * (1.3 * bud + 0.9 * S(0.7, 0.86, u)) * (1 - 0.6 * sd), 0, TAU); ctx.fill();
    }

    const seed = (x, y, a) => {
      ctx.fillStyle = K.rgba('ink', a);
      ctx.beginPath(); ctx.ellipse(x, y, un * 1.9, un * 1.25, -0.3, 0, TAU); ctx.fill();
    };
    const sa = 1 - S(0.13, 0.30, u);
    if (sa > 0 && u < 0.5) seed(cx, sy, 0.9 * sa);
    if (sd > 0) seed(L(tipX, cx, sd), L(tipY, sy, sd * sd), 0.9);
  };

  /* ── 第五觀：短片與「指出誕生的一刻」 ── */
  (() => {
    const cv = $('#cv-film'); if (!cv) return;
    const cap = $('#film-cap'), bPlay = $('#film-play'), seek = $('#film-seek'), time = $('#film-time');
    const DUR = 40;
    const CAPS = [
      [0, '一粒種子，埋在土裡。'],
      [0.09, '雨來了。'],
      [0.15, '種子裂開。是種子滅了，還是芽生了？'],
      [0.30, '芽不是種子。離開種子，也沒有芽。'],
      [0.50, '花苞。這一刻，種子在哪裡？'],
      [0.60, '花開了。沒有東西從別處來。'],
      [0.77, '花謝了。也沒有東西去了哪裡。'],
      [0.87, '新的種子落回土裡。它是原來那一粒嗎？'],
      [0.97, '只有條件在聚散。']
    ];
    let u = 0, playing = false, shown = '';
    const sync = () => {
      seek.value = Math.round(u * 1000);
      time.textContent = Math.round(u * DUR) + ' / ' + DUR + ' 秒';
      let c = CAPS[0][1];
      for (let i = 0; i < CAPS.length; i++) if (u >= CAPS[i][0]) c = CAPS[i][1];
      if (c !== shown) { shown = c; cap.textContent = c; }
    };
    const setPlay = on => { playing = on; bPlay.textContent = on ? '暫停' : '播放'; };

    K.stage(cv, {
      draw(ctx, w, h, dt, t) {
        if (playing && dt > 0) { u += dt / DUR; if (u >= 1) u -= 1; sync(); }
        ctx.clearRect(0, 0, w, h);
        K.plantScene(ctx, w, h, u, t);
      }
    });
    bPlay.addEventListener('click', () => setPlay(!playing));
    seek.addEventListener('input', () => { u = Math.min(0.999, seek.value / 1000); sync(); });
    sync();

    const strip = $('#zoom-strip'), pin = $('#zoom-pin'), zs = $('#zoom-say'), za = $('#zoom-a'), zb = $('#zoom-b'), zx = $('#zoom-x'), zr = $('#zoom-reset');
    const A0 = 0.10, B0 = 0.34;
    let a = A0, b = B0, level = 0;
    strip.addEventListener('click', e => {
      if (level >= 3) return;
      const r = strip.getBoundingClientRect();
      const f = e.detail === 0 ? 0.5 : K.clamp((e.clientX - r.left) / r.width, 0, 1);
      const c = a + f * (b - a), hs = (b - a) / 10;
      a = c - hs; b = c + hs; level++;
      setPlay(false); u = K.clamp(c, 0, 0.999); sync();
      pin.style.display = 'block';
      const sec = (hs * DUR).toFixed(hs * DUR < 0.1 ? 3 : 2);
      za.textContent = sec + ' 秒前'; zb.textContent = sec + ' 秒後';
      zx.textContent = '放大 ' + Math.pow(5, level) + ' 倍';
      zr.disabled = false;
      if (level === 1) K.say(zs, '你指的是第 ' + (c * DUR).toFixed(1) + ' 秒。可是往前一點點，它已經幾乎是芽了。時間軸放大了五倍，紅線是你剛才指的位置。請再指一次。');
      else if (level === 2) K.say(zs, '這一格和前一格幾乎沒有差別。再放大五倍，再指一次。');
      else { K.say(zs, '放大了一百二十五倍，還是找不到那條線。「生」的界線是我們為了說話方便畫上去的。'); K.bell(196); }
    });
    zr.addEventListener('click', () => {
      a = A0; b = B0; level = 0; pin.style.display = 'none'; zr.disabled = true;
      za.textContent = '種子'; zb.textContent = '幼苗'; zx.textContent = '放大 1 倍';
      K.say(zs, '下面這條時間軸是「種子到幼苗」的一段。在你認為芽「誕生」的位置點一下。');
    });
  })();

  /* ── 第六觀：透鏡與四問 ── */
  (() => {
    const svg = $('#note'); if (!svg) return;
    const c = $('#lens-c'), ring = $('#lens-r'), hd = $('#lens-h');
    let x = 440, y = 140;
    const put = () => {
      x = K.clamp(x, 40, 600); y = K.clamp(y, 20, 280);
      c.setAttribute('cx', x); c.setAttribute('cy', y);
      ring.setAttribute('cx', x); ring.setAttribute('cy', y);
      hd.setAttribute('d', 'M' + (x + 57) + ' ' + (y + 57) + 'L' + (x + 88) + ' ' + (y + 88));
    };
    const move = e => {
      const m = svg.getScreenCTM(); if (!m) return;
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
      x = p.x; y = p.y; put();
    };
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerdown', move);
    svg.addEventListener('keydown', e => {
      const d = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] }[e.key];
      if (!d) return;
      e.preventDefault(); x += d[0]; y += d[1]; put();
    });

    const say = $('#probe-say'), seen = new Set();
    const A = [
      '紙和油墨的成本遠低於面額。把它燒掉，世界上並沒有少掉一千元的東西。',
      '玩具鈔票上也印著 1000，卻買不到任何東西。',
      '只有你一個人相信還不夠。店員不收，它就是一張紙。',
      '這個答案最接近。可是約定放在哪裡？它散在幾千萬人的習慣、法律和信任裡，同樣指不出一個定點。'
    ];
    $$('#probe-btns .btn').forEach(b => b.addEventListener('click', () => {
      const i = +b.dataset.probe;
      seen.add(i); b.classList.add('is-on');
      const done = seen.size === A.length;
      K.say(say, A[i] + (done ? ' 四個地方都找過了。找不到，卻買得到午餐。' : ''));
      if (done) K.bell(196);
    }));
  })();
})();
