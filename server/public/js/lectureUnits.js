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
