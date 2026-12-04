/* 第七觀（自性開關）、第八觀（空就是）、第九觀（源流）、第十觀（帝網）、下座、結 */
(() => {
  'use strict';
  const K = window.K, $ = K.$, $$ = K.$$;
  const TAU = Math.PI * 2;

  /* ── 第七觀：自性開關 ── */
  (() => {
    const cv = $('#cv-miao'); if (!cv) return;
    const sw = $('#miao-sw'), frost = $('#frost'), say = $('#miao-say');
    let T = 4, frozen = false;
    const cloud = (ctx, x, y, r) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU); ctx.arc(x + r * 1.15, y - r * 0.45, r * 1.25, 0, TAU); ctx.arc(x + r * 2.4, y, r * 0.95, 0, TAU);
      ctx.fill();
    };
    K.stage(cv, {
      draw(ctx, w, h, dt) {
        if (!frozen) T += dt * K.motion;
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = K.rgba('ink', 0.11);
        const r = Math.min(w, h) * 0.055;
        for (let k = 0; k < 4; k++) {
          const x = (((k * 0.31 + T * 0.012 * (1 + k * 0.35)) % 1.3) - 0.2) * w;
          cloud(ctx, x, h * (0.13 + k * 0.085), r * (1 - k * 0.12));
        }
        K.plantScene(ctx, w, h, (T / 30) % 1, T);
      }
    });
    sw.addEventListener('click', () => {
      frozen = !frozen;
      sw.setAttribute('aria-checked', frozen);
      cv.classList.toggle('frozen', frozen);
      frost.classList.toggle('show', frozen);
      K.say(say, frozen ? '自性：開。沒有東西能改變，也沒有東西能發生。' : '自性：關。世界在運轉。');
      if (frozen) K.bell(98, 0.2);
    });
  })();

  /* ── 第八觀：空就是＿＿＿ ── */
  (() => {
    const cv = $('#cv-kong'); if (!cv) return;
    const form = $('#kong-form'), input = $('#kong-input'), say = $('#kong-say');
    const REST = '空就是＿＿＿';
    let P = [], W = 0, H = 0, text = REST, phase = 'rest', clock = 0, tries = 0;
    const build = () => {
      const pts = K.glyphPoints(text, W, H, { step: 2, scale: 0.88, hScale: 0.5 });
      P = pts.map(q => ({ x: q[0], y: q[1], vx: 0, vy: 0, a: 0.85, d: Math.random() }));
    };
    const st = K.stage(cv, {
      resize(w, h) { W = w; H = h; build(); },
      draw(ctx, w, h, dt) {
        if (phase === 'hold') {
          clock += dt;
          if (clock > 1.4) { phase = 'go'; clock = 0; P.forEach(p => { p.vx = (Math.random() - 0.35) * 70; p.vy = -15 - Math.random() * 55; }); }
        } else if (phase === 'go') {
          clock += dt;
          let alive = 0;
          for (let i = 0; i < P.length; i++) {
            const p = P[i], k = clock - p.d * 1.3;
            if (k > 0) { p.x += p.vx * dt; p.y += p.vy * dt; p.a = Math.max(0, 0.85 - k * 0.5); }
            if (p.a > 0) alive++;
          }
          if (!alive) { phase = 'back'; clock = 0; text = REST; build(); }
        } else if (phase === 'back') {
          clock += dt;
          const a = Math.min(0.85, clock * 0.9);
          for (let i = 0; i < P.length; i++) P[i].a = a;
          if (a >= 0.85) phase = 'rest';
        }
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = K.colors.ink;
        for (let i = 0; i < P.length; i++) {
          const p = P[i];
          if (p.a <= 0) continue;
          ctx.globalAlpha = p.a; ctx.fillRect(p.x, p.y, 1.7, 1.7);
        }
        ctx.globalAlpha = 1;
      }
    });
    K.fontsReady.then(() => { if (W && phase === 'rest') { build(); st.repaint(); } });
    const R = [
      v => '「空就是' + v + '」。這句話一成立，空就成了一樣可以抓住的東西。看它散掉，再試一次。',
      () => '還是一個概念。龍樹說：「若復見有空，諸佛所不化。」',
      () => '定義本身沒有錯，抓住它才出問題。空是拿來解開執著的，用完就放下，像過河之後的木筏。'
    ];
    form.addEventListener('submit', e => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v) {
        text = '空就是';
        K.say(say, '你什麼都沒有填。《維摩詰經》裡，眾菩薩輪流解說不二法門，輪到維摩詰，他「默然無言」。文殊讚歎：「乃至無有文字語言，是真入不二法門。」');
        K.bell(196);
      } else {
        text = '空就是' + v;
        K.say(say, R[tries < 3 ? tries : 1 + (tries % 2)](v));
        tries++;
      }
      input.value = '';
      build(); phase = 'hold'; clock = 0; st.kick();
    });
  })();

  /* ── 第九觀：源流 ── */
  (() => {
    const mapBox = $('#liu-map'), panel = $('#liu-panel'); if (!mapBox || !panel) return;
    const NS = 'http://www.w3.org/2000/svg';
    const L = [
      { id: 'agama', name: '阿含', x: 80, y: 190, full: '佛陀與阿含經', era: '約西元前5世紀起',
        one: '世間是空的，因為裡面找不到「我」和「我的」。',
        rows: [['空掉什麼', '我、我所，以及任何恆常不變的東西'], ['怎麼說有', '五蘊、六處依緣起流轉；有業報，沒有作者'], ['代表經論', '《雜阿含經》；《中阿含經》的〈小空經〉〈大空經〉']],
        q: '眼空，常、恒、不變易法空，我所空。所以者何？此性自爾。', qs: '《雜阿含經》第232經' },
      { id: 'thera', name: '南傳上座部', x: 262, y: 318, full: '南傳上座部', era: '西元前3世紀傳入斯里蘭卡，延續至今',
        one: '空就是無我：五蘊之中，空無「我」與「我的」。',
        rows: [['空掉什麼', '我、我所'], ['怎麼說有', '名色的生滅，在內觀中可以直接看見'], ['代表經論', '巴利《相應部》〈空世間經〉、《中部》〈小空經〉〈大空經〉、《清淨道論》']],
        q: '若此中無者，以此故我見是空；若此有餘者，我見真實有。', qs: '《中阿含經．小空經》，與巴利《中部》第121經相當' },
      { id: 'abhi', name: '部派阿毘達磨', x: 262, y: 190, full: '部派阿毘達磨', era: '約西元前3世紀至西元2世紀',
        one: '把「我」拆成更基本的「法」。人是空的，組成人的要素各有自性。',
        rows: [['空掉什麼', '人我'], ['怎麼說有', '諸法各有自性；說一切有部主張法體三世實有'], ['代表經論', '《大毘婆沙論》《俱舍論》'], ['補充', '各部派看法不一，也有主張法同樣是假名的。「法有自性」這個立場，後來成為般若經與龍樹批評的對象。']] },
      { id: 'prajna', name: '般若經', x: 446, y: 190, full: '般若經', era: '約西元前1世紀起',
        one: '連「法」也沒有自性。一切法空，空也不可得。',
        rows: [['空掉什麼', '一切法的自性，包括涅槃、佛、空本身'], ['怎麼說有', '一切只是名字；菩薩不住於任何一法而行六度'], ['代表經論', '《八千頌般若》《摩訶般若》《金剛經》《心經》；十八空、十喻']],
        q: '凡所有相，皆是虛妄。若見諸相非相，則見如來。', qs: '《金剛般若波羅蜜經》' },
      { id: 'madhy', name: '中觀', x: 626, y: 82, full: '中觀', era: '約2至3世紀，龍樹、提婆；後有佛護、清辨、月稱',
        one: '緣起就是空，空就是假名，這就是中道。',
        rows: [['空掉什麼', '一切自性見，連對「空」的執取在內'], ['怎麼說有', '依二諦說假名有；自己不另立主張，只指出對方立場的矛盾'], ['代表經論', '龍樹《中論》《迴諍論》《十二門論》、提婆《百論》、月稱《入中論》']],
        q: '若我宗有者，我則是有過；我宗無物故，如是不得過。', qs: '龍樹《迴諍論》' },
      { id: 'yoga', name: '瑜伽行唯識', x: 626, y: 190, full: '瑜伽行唯識', era: '約4至5世紀，彌勒、無著、世親',
        one: '空掉的是我們加在經驗上的能、所二分。依緣而起的心識如幻而有。',
        rows: [['空掉什麼', '遍計所執：把「能認識的我」和「被認識的外境」當成各自實在'], ['怎麼說有', '依他起的識如幻而有；看清之後的樣子叫圓成實'], ['代表經論', '《瑜伽師地論》《辯中邊論》《唯識三十頌》《成唯識論》']],
        q: '虛妄分別有，於此二都無，此中唯有空，於彼亦有此。', qs: '彌勒《辯中邊論頌》' },
      { id: 'tatha', name: '如來藏', x: 626, y: 298, full: '如來藏', era: '約3至5世紀',
        one: '空掉的是煩惱。眾生本具的覺性不空。',
        rows: [['空掉什麼', '遮蔽心性的煩惱，稱為空如來藏'], ['怎麼說有', '與覺性不相離的無量功德，稱為不空如來藏'], ['代表經論', '《如來藏經》《勝鬘經》《大般涅槃經》《寶性論》'], ['補充', '這是不是究竟的說法，中觀學者與如來藏學者看法不同。']],
        q: '空如來藏，若離、若脫、若異一切煩惱藏。……不空如來藏，過於恒沙不離、不脫、不異、不思議佛法。', qs: '《勝鬘經．空義隱覆真實章》' },
      { id: 'han', name: '漢傳諸宗', x: 806, y: 130, full: '漢傳諸宗', era: '5至8世紀',
        one: '三論承接龍樹；天台說一念之中即空、即假、即中；華嚴說萬物互相含攝；禪直指當下。',
        rows: [['空掉什麼', '三論：一切有所得的見解。天台、華嚴：把空與有隔開的看法。禪：對文字概念的依賴'], ['怎麼說有', '僧肇「不真空」；天台「一心三觀」；華嚴「事事無礙」；慧能「本來無一物」'], ['代表經論', '僧肇《肇論》、吉藏《三論玄義》、智顗《摩訶止觀》、法藏《華嚴五教章》、《六祖壇經》']],
        q: '一空一切空，無假中而不空，總空觀也。一假一切假，無空中而不假，總假觀也。一中一切中，無空假而不中，總中觀也。', qs: '智顗《摩訶止觀》卷五' },
      { id: 'tibet', name: '藏傳', x: 806, y: 250, full: '藏傳', era: '8至15世紀',
        one: '多數教派以月稱的中觀為究竟。宗喀巴強調空與緣起互相成立；覺囊派另立「他空」。',
        rows: [['空掉什麼', '自空見：一切法的自性。他空見：勝義以外的世俗法'], ['怎麼說有', '自空見：只靠名言安立的緣起。他空見：勝義的佛智本身不空'], ['代表經論', '月稱《入中論》、宗喀巴《菩提道次第廣論》毘缽舍那章、篤補巴《山法了義海論》'], ['補充', '宗喀巴《三主要道》的判準，大意是：看見緣起絲毫不虛，同時就破除了對實有的執取，這時對空的理解才算圓滿。']] },
      { id: 'modern', name: '當代', x: 936, y: 190, full: '當代', era: '20世紀至今',
        one: '回到原典重新整理，並把緣起翻成今天的語言。',
        rows: [['印順', '把大乘判為三系：性空唯名、虛妄唯識、真常唯心，對應中觀、唯識、如來藏'], ['一行禪師', '用「相即」解釋緣起：一張紙裡看得見雲、雨、樹和伐木工人'], ['學界', '梵文、藏文、巴利文獻的校勘與比較，讓各傳統可以放在同一張桌上對讀']] }
    ];
    const E = [
      ['agama', 'abhi', '分析成法'], ['agama', 'thera', '巴利傳承'], ['abhi', 'prajna', '法也空'],
      ['prajna', 'madhy', '論證'], ['prajna', 'yoga', '回到心識'], ['prajna', 'tatha', '肯定覺性'],
      ['madhy', 'han', ''], ['yoga', 'han', ''], ['tatha', 'han', ''],
      ['madhy', 'tibet', ''], ['yoga', 'tibet', ''], ['tatha', 'tibet', ''],
      ['han', 'modern', ''], ['tibet', 'modern', '']
    ];
    const AX = [[80, '前5世紀'], [262, '前3世紀'], [446, '前1世紀'], [626, '2–5世紀'], [806, '5–15世紀'], [936, '20世紀']];
    const el = (tag, at, text) => { const e = document.createElementNS(NS, tag); if (at) Object.keys(at).forEach(k => e.setAttribute(k, at[k])); if (text) e.textContent = text; return e; };
    const svg = el('svg', { viewBox: '0 0 990 360', role: 'group', 'aria-label': '空性思想的流變圖，由左至右為時間' });
    const by = {}; L.forEach(n => { n.w = Array.from(n.name).length * 17 + 26; by[n.id] = n; });
    AX.forEach(a => {
      svg.appendChild(el('line', { class: 'axl', x1: a[0], y1: 34, x2: a[0], y2: 350 }));
      svg.appendChild(el('text', { class: 'axis', x: a[0], y: 22, 'text-anchor': 'middle' }, a[1]));
    });
    E.forEach(e => {
      const a = by[e[0]], b = by[e[1]];
      const x1 = a.x + a.w / 2, x2 = b.x - b.w / 2, mx = (x1 + x2) / 2;
      svg.appendChild(el('path', { d: 'M' + x1 + ' ' + a.y + 'C' + mx + ' ' + a.y + ' ' + mx + ' ' + b.y + ' ' + x2 + ' ' + b.y }));
      if (e[2]) svg.appendChild(el('text', { class: 'el', x: mx, y: (a.y + b.y) / 2 - 7, 'text-anchor': 'middle' }, e[2]));
    });
    const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
    const select = n => {
      L.forEach(m => { m.g.classList.toggle('on', m === n); m.g.setAttribute('aria-pressed', m === n); });
      panel.textContent = '';
      const left = mk('div'), right = mk('div');
      left.appendChild(mk('h4', '', n.full));
      left.appendChild(mk('p', 'era', n.era));
      left.appendChild(mk('p', 'one', n.one));
      const dl = mk('dl');
      n.rows.forEach(r => { dl.appendChild(mk('dt', '', r[0])); dl.appendChild(mk('dd', '', r[1])); });
      if (n.q) { dl.appendChild(mk('dt', '', '經文')); const dd = mk('dd', 'q', n.q); dd.appendChild(mk('small', '', n.qs)); dl.appendChild(dd); }
      right.appendChild(dl);
      panel.appendChild(left); panel.appendChild(right);
    };
    L.forEach(n => {
      const g = el('g', { class: 'ln', tabindex: 0, role: 'button', 'aria-label': n.full, transform: 'translate(' + n.x + ',' + n.y + ')' });
      g.appendChild(el('rect', { x: -n.w / 2, y: -18, width: n.w, height: 36, rx: 2 }));
      g.appendChild(el('text', { 'text-anchor': 'middle', dy: '.36em' }, n.name));
      g.addEventListener('click', () => select(n));
      g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(n); } });
      n.g = g; svg.appendChild(g);
    });
    mapBox.appendChild(svg);
    select(by.madhy);
  })();

  /* ── 第十觀：帝網 ── */
  (() => {
    const cv = $('#cv-net'); if (!cv) return;
    const say = $('#net-say'), bRand = $('#net-rand');
    let J = [], LK = [], EV = [], W = 0, H = 0, s = 70, R = 24, auto = true, nextAuto = 0;
    const build = () => {
      s = K.clamp(W / 9, 58, 98); R = s * 0.35;
      J = []; LK = []; EV = [];
      const dy = s * 0.866, rows = Math.max(2, Math.floor((H - R * 2 - 8) / dy) + 1);
      const cols = Math.max(2, Math.floor((W - R * 2 - 8) / s) + 1);
      const x0 = (W - (cols - 1) * s) / 2, y0 = (H - (rows - 1) * dy) / 2;
      for (let r = 0; r < rows; r++) {
        const odd = r % 2, n = odd ? cols - 1 : cols;
        for (let c = 0; c < n; c++) J.push({ x: x0 + c * s + (odd ? s / 2 : 0), y: y0 + r * dy, g: 0 });
      }
      for (let i = 0; i < J.length; i++) for (let j = i + 1; j < J.length; j++) {
        if (Math.hypot(J[i].x - J[j].x, J[i].y - J[j].y) < s * 1.05) LK.push([i, j]);
      }
    };
    const fire = (i, quiet) => {
      EV.push({ i, t: performance.now() / 1000 });
      if (!quiet) {
        auto = false;
        K.say(say, '你點亮了一顆。其餘 ' + (J.length - 1) + ' 顆珠子裡，各有一個它的影子跟著亮起來。');
        K.bell(147 * Math.pow(2, (i % 6) / 6), 0.18);
      }
    };
    K.stage(cv, {
      resize(w, h) { W = w; H = h; build(); },
      draw(ctx, w, h, dt, t) {
        if (auto && dt > 0 && t > nextAuto && J.length) { fire((Math.random() * J.length) | 0, true); nextAuto = t + 5.5 / K.motion; }
        EV = EV.filter(e => t - e.t < 7);
        /* g：這顆珠子自己被點亮的程度；wv：漣漪經過時珠框的微光 */
        for (let i = 0; i < J.length; i++) {
          let g = 0, wv = 0;
          for (let k = 0; k < EV.length; k++) {
            const e = EV[k], age = t - e.t, src = J[e.i];
            if (!src) continue;
            if (i === e.i) { g += Math.exp(-age / 2.4); continue; }
            const x = Math.hypot(J[i].x - src.x, J[i].y - src.y) - 340 * age;
            wv += Math.exp(-(x * x) / 6000) * Math.exp(-age / 2.6);
          }
          J[i].g = Math.min(1, g); J[i].wv = Math.min(1, wv);
        }
        ctx.clearRect(0, 0, w, h);
        ctx.strokeStyle = K.rgba('mute', 0.35); ctx.lineWidth = 1;
        ctx.beginPath();
        for (let k = 0; k < LK.length; k++) { const a = J[LK[k][0]], b = J[LK[k][1]]; ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
        ctx.stroke();
        for (let i = 0; i < J.length; i++) {
          const a = J[i];
          ctx.fillStyle = K.colors.panel;
          ctx.beginPath(); ctx.arc(a.x, a.y, R, 0, TAU); ctx.fill();
          ctx.strokeStyle = K.rgba('azure', 0.9); ctx.lineWidth = 1.3; ctx.stroke();
          const lit = Math.max(a.g, a.wv * 0.55);
          if (lit > 0.03) { ctx.strokeStyle = K.rgba('gold', lit); ctx.lineWidth = 1.3 + lit * 2.2; ctx.stroke(); }
        }
        /* 每顆珠子裡，依方向與遠近畫出其餘每一顆的影子 */
        for (let j = 0; j < J.length; j++) J[j].col = J[j].g > 0.05 ? K.rgba('gold', 0.35 + 0.65 * J[j].g) : '';
        for (let pass = 0; pass < 2; pass++) {
          if (!pass) { ctx.fillStyle = K.rgba('azure', 0.5); ctx.beginPath(); }
          for (let i = 0; i < J.length; i++) {
            const a = J[i];
            for (let j = 0; j < J.length; j++) {
              if (j === i) continue;
              const b = J[j];
              if ((b.col ? 1 : 0) !== pass) continue;
              const dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy);
              const k = R * 0.82 * (1 - Math.exp(-d / (2.4 * s)));
              const rr = pass ? Math.max(1.6, R * 0.17 * Math.exp(-d / (3.2 * s))) * (0.6 + b.g * 0.9) + 0.8
                : Math.max(0.6, R * 0.115 * Math.exp(-d / (2.2 * s)));
              const px = a.x + dx / d * k, py = a.y + dy / d * k;
              if (!pass) { ctx.moveTo(px + rr, py); ctx.arc(px, py, rr, 0, TAU); }
              else { ctx.fillStyle = b.col; ctx.beginPath(); ctx.arc(px, py, rr, 0, TAU); ctx.fill(); }
            }
          }
          if (!pass) ctx.fill();
        }
      }
    });
    cv.addEventListener('click', e => {
      const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      let best = -1, bd = s * 0.62;
      J.forEach((j, i) => { const d = Math.hypot(j.x - x, j.y - y); if (d < bd) { bd = d; best = i; } });
      if (best >= 0) fire(best, false);
    });
    bRand.addEventListener('click', () => { if (J.length) fire((Math.random() * J.length) | 0, false); });
  })();

  /* ── 下座：四個時刻 ── */
  (() => {
    const tabs = $$('#zuo-tabs [role=tab]'), pa = $('#zuo-a'), pb = $('#zuo-b'), pc = $('#zuo-c'), panel = $('#zuo-panel');
    if (!tabs.length) return;
    const Z = [
      [pa.textContent, pb.textContent, pc.textContent],
      ['一樣確實存在的東西，徹底消失了。',
        '浪落下去的時候，水沒有少。雲不見了，它成了雨，成了茶，成了你。形式一直在換，「從有變成沒有」的那一刻卻指不出來。',
        '想一位已經不在的人。看看他說話的方式、教過你的事，現在在誰身上繼續。'],
      ['有一個固定的「我」可能受損，所以必須防守。',
        '《心經》說：「心無罣礙，無罣礙故，無有恐怖。」沒有一座需要死守的堡壘，恐懼就少了立足的地方。',
        '害怕的時候問一句：此刻我在保護什麼？它真有我以為的那麼固定嗎？'],
      ['我的個性、我的缺點是固定的，改不了。',
        '這句話是把自性見用在自己身上，等於替自己打開第七觀的開關。你今天的樣子是條件造成的；條件換了，樣子就跟著變。',
        '把「我就是沒耐心」改成「在這些條件下，不耐煩會生起」。看看哪一個條件動得了。']
    ];
    const pick = i => {
      tabs.forEach((t, k) => { t.setAttribute('aria-selected', k === i); t.tabIndex = k === i ? 0 : -1; });
      pa.textContent = Z[i][0]; pb.textContent = Z[i][1]; pc.textContent = Z[i][2];
      panel.setAttribute('aria-labelledby', tabs[i].id);
    };
    tabs.forEach((t, i) => {
      t.addEventListener('click', () => pick(i));
      t.addEventListener('keydown', e => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        const n = (i + d + tabs.length) % tabs.length; pick(n); tabs[n].focus();
      });
    });
  })();

  /* ── 下座：一分鐘 ── */
  (() => {
    const go = $('#min1-go'); if (!go) return;
    const text = $('#min1-text'), dots = $$('#min1-dots i'), say = $('#min1-say'), breath = $('#breath');
    const STEPS = [
      '看著它。先只是看，不必想什麼。',
      '它是誰做的？用什麼做的？那些材料又從哪裡來？',
      '在心裡把這些條件一樣一樣拿掉。它還剩下什麼？',
      '現在把注意力轉向正在看的這個「我」。',
      '問同樣的問題：它從哪裡來？靠什麼維持？',
      '不必回答。停在這個「找不到」上面，呼吸。'
    ];
    const intro = text.textContent;
    let i = -1, timer = 0, br = 0;
    const step = () => {
      text.textContent = STEPS[i];
      dots.forEach((d, k) => d.classList.toggle('on', k <= i));
      K.say(say, '第 ' + (i + 1) + ' 步，共 6 步。');
    };
    const stop = done => {
      clearInterval(timer); clearInterval(br); i = -1;
      breath.classList.remove('in'); go.textContent = '開始';
      if (done) { text.textContent = '結束了。剛才那個「找不到」，可以帶著走。'; K.say(say, '想再做一次，隨時可以。'); K.bell(196); }
      else { text.textContent = intro; dots.forEach(d => d.classList.remove('on')); K.say(say, '準備好就開始。'); }
    };
    go.addEventListener('click', () => {
      if (i >= 0) { stop(false); return; }
      i = 0; step(); go.textContent = '停止'; K.bell(196);
      breath.classList.add('in');
      br = setInterval(() => breath.classList.toggle('in'), 4000);
      timer = setInterval(() => { i++; if (i >= STEPS.length) stop(true); else step(); }, 10000);
    });
  })();

  /* ── 結：色與空 ── */
  const end = $('#cv-end');
  if (end) K.inkGlyph(end, { texts: ['色', '空'], period: 5, scale: 0.8 });
})();
