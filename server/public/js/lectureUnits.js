// 日常老和尚講記的「單位」（ADR 0049）：老和尚讀誦一段原文，到下一次讀誦之前。
// 把這一段所有講次（錄音帶）依序接成一條，再切成單位：單位可以跨到下一面。
// 不依賴瀏覽器，伺服器端測試也直接載入這個檔。

/**
 * 講次標題（如 015A、015B）轉成帶序號，用來判斷兩講是不是緊接著的兩面。
 * @param {string|null|undefined} title
 */
function tapeSeq(title) {
  const m = /^(\d+)([AB])$/.exec(title ?? '');
  return m ? Number(m[1]) * 2 + (m[2] === 'B' ? 1 : 0) : null;
}

/**
 * @param {{ord:number,title?:string|null,blocks:(number|null)[][]}[]} tracks 依講次順序
 *   blocks 每項 [起秒, 終秒|null, 有無文字(1/0), 引文(0 無、1 引文加其他文字、2 純引文)]
 * @param {{perTrack?: boolean}} [opts] perTrack：每一講各自成單位，不接到前一講（廣海明月、止觀初探：每講是獨立的一集）
 * @returns {{units:{parts:{ord:number,from:number,to:number,t0:number,t1:number|null}[]}[],
 *   byBlock:Map<string,number>}}
 */
export function buildUnits(tracks, opts = {}) {
  const units = [];
  const byBlock = new Map();
  let cur = null;
  let prevPure = false;
  let prevSeq = null;
  for (const t of tracks) {
    const bs = t.blocks ?? [];
    if (bs.length === 0) continue;
    if (opts.perTrack) {
      cur = null;
      prevPure = false;
    }
    const seq = tapeSeq(t.title);
    // 兩講不是緊接著的兩面（中間缺了一面）：不跨過去接
    if (cur && seq !== null && prevSeq !== null && seq !== prevSeq + 1) {
      cur = null;
      prevPure = false;
    }
    prevSeq = seq;
    let part = null;
    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      if (b[2] !== 1) {
        // 沒有文字的區塊：接在目前單位後面（單位開頭之前的不算）
        if (cur && part) part.to = i + 1;
        continue;
      }
      const q = Number(b[3] ?? 0);
      if (!cur || (q > 0 && !prevPure)) {
        cur = { parts: [] };
        units.push(cur);
        part = null;
      }
      if (!part) {
        part = { ord: t.ord, from: i, to: i + 1, t0: Number(b[0]), t1: null };
        cur.parts.push(part);
      } else {
        part.to = i + 1;
      }
      prevPure = q === 2;
    }
  }
  units.forEach((u, k) => {
    for (const p of u.parts) {
      const bs = tracks.find((t) => t.ord === p.ord)?.blocks ?? [];
      p.t1 = bs[p.to - 1]?.[1] ?? null;
      for (let i = p.from; i < p.to; i++) byBlock.set(`${p.ord}.${i}`, k);
    }
  });
  return { units, byBlock };
}

/**
 * 句子上的 data-j／g／z 對到的單位（ADR 0049、0050）。
 * 「講次.區塊」是自動切的單位（含它的區塊）；「講次.區塊~講次.區塊」是站主、班長指定的起迄段，可以跨面。
 * 回傳的函式：ref → { unit, idx（自動單位的序號，起迄段取起段所在的單位）, key } 或 null。
 * @param {{ord:number,blocks:(number|null)[][]}[]} tracks
 * @param {{parts:object[]}[]} units
 * @param {Map<string,number>} byBlock
 */
export function unitResolver(tracks, units, byBlock) {
  const cache = new Map();
  return function unitForRef(ref) {
    if (!ref) return null;
    if (cache.has(ref)) return cache.get(ref);
    let r = null;
    const m = /^(\d+)\.(\d+)~(\d+)\.(\d+)$/.exec(ref);
    if (m) {
      const [o1, b1, o2, b2] = m.slice(1).map(Number);
      const i1 = tracks.findIndex((t) => t.ord === o1);
      const i2 = tracks.findIndex((t) => t.ord === o2);
      const parts = [];
      for (let i = i1; i1 >= 0 && i <= i2; i++) {
        const t = tracks[i];
        const bs = t.blocks ?? [];
        const from = i === i1 ? b1 : bs.findIndex((b) => b[2] === 1);
        const to = i === i2 ? b2 + 1 : bs.length;
        if (from < 0 || from >= to || !bs[from] || !bs[to - 1]) continue;
        parts.push({ ord: t.ord, from, to, t0: Number(bs[from][0]), t1: bs[to - 1][1] ?? null });
      }
      if (parts.length > 0) {
        r = { unit: { parts, custom: true }, idx: byBlock.get(`${o1}.${b1}`) ?? null, key: ref };
      }
    } else {
      const idx = byBlock.get(ref);
      if (idx !== undefined) r = { unit: units[idx], idx, key: ref };
    }
    cache.set(ref, r);
    return r;
  };
}
