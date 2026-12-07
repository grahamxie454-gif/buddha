import type { ContentItemData, ScriptureData, SegmentFileData } from './types.js';

/**
 * 站主在後台調整的「講次歸段與排序」（ADR 0063）：套用在讀進來的來源資料上，再交給 buildPlan，
 * 所以逐句對應、時間區塊都照新的歸段重新計算。純函式，不碰資料庫。
 */

export interface ArrangementItemKey {
  work: string;
  volume: number;
}

export interface Arrangement {
  segId: string;
  layerCode: string;
  /** 依顯示順序 */
  items: ArrangementItemKey[];
}

export const itemKey = (k: ArrangementItemKey): string => `${k.work}#${k.volume}`;

/** 來源資料裡一則講次的鍵（沒有作品代號或卷號者回傳 null） */
export function keyOfItem(it: ContentItemData): ArrangementItemKey | null {
  const w = it.source['work'];
  const v = it.source['volume'];
  return typeof w === 'string' && typeof v === 'number' ? { work: w, volume: v } : null;
}

const MOVED_IN_NOTE = '（站主指定歸入本段）';

export function applyArrangements(
  data: ScriptureData,
  arrangements: ReadonlyArray<Arrangement>,
): { data: ScriptureData; warnings: string[] } {
  const warnings: string[] = [];
  if (arrangements.length === 0) return { data, warnings };

  const layerByCode = new Map(data.config.layers.map((l) => [l.code, l]));
  const fileOf = new Map<string, SegmentFileData>();
  for (const f of data.segments) fileOf.set(f.id, f);

  // 各層的講次池：同一講在不同段內容相同（只有 range 說明不同），取第一次出現的
  const pool = new Map<string, Map<string, ContentItemData>>();
  const poolOf = (jsonKey: string) => {
    let p = pool.get(jsonKey);
    if (!p) {
      p = new Map();
      for (const f of data.segments) {
        for (const it of f.content.get(jsonKey) ?? []) {
          const k = keyOfItem(it);
          if (k && !p.has(itemKey(k))) p.set(itemKey(k), it);
        }
      }
      pool.set(jsonKey, p);
    }
    return p;
  };

  // 站主清單裡出現過的講次（同一層）：來源有、但完全沒出現在任何清單的，是新加進資料的講次
  const listedByLayer = new Map<string, Set<string>>();
  for (const a of arrangements) {
    let set = listedByLayer.get(a.layerCode);
    if (!set) listedByLayer.set(a.layerCode, (set = new Set()));
    for (const k of a.items) set.add(itemKey(k));
  }

  const replaced = new Map<string, SegmentFileData>();
  for (const a of arrangements) {
    const layer = layerByCode.get(a.layerCode);
    const file = fileOf.get(a.segId);
    if (!layer || layer.kind !== 'lecture' || layer.shape !== 'list') {
      warnings.push(`講次排列：不支援的層「${a.layerCode}」，已略過（段 ${a.segId}）`);
      continue;
    }
    if (!file) {
      warnings.push(`講次排列：找不到段「${a.segId}」，已略過`);
      continue;
    }
    const own = new Map<string, ContentItemData>();
    for (const it of file.content.get(layer.jsonKey) ?? []) {
      const k = keyOfItem(it);
      if (k) own.set(itemKey(k), it);
    }
    const out: ContentItemData[] = [];
    const seen = new Set<string>();
    for (const k of a.items) {
      const key = itemKey(k);
      if (seen.has(key)) continue;
      seen.add(key);
      const mine = own.get(key);
      if (mine) {
        out.push(mine);
        continue;
      }
      const moved = poolOf(layer.jsonKey).get(key);
      if (!moved) {
        warnings.push(`講次排列：段 ${a.segId} 的「${key}」在來源資料裡找不到，已略過`);
        continue;
      }
      out.push({ ...moved, range: MOVED_IN_NOTE });
    }
    for (const key of own.keys()) {
      if (!seen.has(key) && !listedByLayer.get(a.layerCode)?.has(key)) {
        warnings.push(
          `講次排列：段 ${a.segId} 的來源資料有新講次「${key}」，但不在站主自訂的清單裡，所以沒有顯示；請到後台「講次歸段」加入`,
        );
      }
    }
    const base = replaced.get(a.segId) ?? file;
    const content = new Map(base.content);
    content.set(layer.jsonKey, out);
    replaced.set(a.segId, { ...base, content });
  }
  return {
    data: { ...data, segments: data.segments.map((f) => replaced.get(f.id) ?? f) },
    warnings,
  };
}
