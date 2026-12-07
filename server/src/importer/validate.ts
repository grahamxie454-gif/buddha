import type { ReadResult, ScriptureData } from './types.js';

/** 驗證先行：列出全部問題（不是遇到第一個就停）。errors 非空就不可寫入資料庫。 */
export function validate(read: ReadResult): { errors: string[]; warnings: string[] } {
  const errors = [...read.errors];
  const warnings = [...read.warnings];
  const data = read.data;
  if (!data) return { errors, warnings };
  checkConfig(data, errors);
  checkTree(data, read.unreadableSegments, errors, warnings);
  checkSegments(data, errors, warnings);
  if (data.buildMissing && data.buildMissing.length > 0) {
    warnings.push(
      `build_report.json：missing 不是空的（${data.buildMissing.length} 項），資料建置時有缺漏`,
    );
  }
  return { errors, warnings };
}

function dupes(items: string[]): string[] {
  return [...new Set(items.filter((x, i) => items.indexOf(x) !== i))];
}

function checkConfig({ config, sections }: ScriptureData, errors: string[]) {
  for (const d of dupes(config.layers.map((l) => l.code)))
    errors.push(`scripture.json：層代號重複：${d}`);
  for (const d of dupes(config.layers.map((l) => l.jsonKey)))
    errors.push(`scripture.json：jsonKey 重複：${d}`);
  if (!config.layers.some((l) => l.kind === 'yuanwen'))
    errors.push('scripture.json：必須有一個 kind 為 yuanwen 的層');
  if (config.layers.filter((l) => l.kind === 'yuanwen').length > 1)
    errors.push('scripture.json：kind 為 yuanwen 的層只能有一個');
  for (const d of dupes(config.layers.map((l) => String(l.order))))
    errors.push(`scripture.json：層的 order 重複：${d}`);

  const cfgKeys = config.sections.map((s) => s.key);
  const kepanKeys = sections.map((s) => s.key);
  for (const d of dupes(cfgKeys)) errors.push(`scripture.json：篇章 key 重複：${d}`);
  for (const d of dupes(kepanKeys)) errors.push(`kepan.json：篇章 key 重複：${d}`);
  for (const k of kepanKeys)
    if (!cfgKeys.includes(k))
      errors.push(`scripture.json：缺少篇章「${k}」的設定（kepan.json 有此篇章）`);
  for (const k of cfgKeys)
    if (!kepanKeys.includes(k)) errors.push(`scripture.json：篇章「${k}」在 kepan.json 找不到`);
  const codes = new Set(config.layers.map((l) => l.code));
  for (const s of config.sections)
    for (const l of s.layers)
      if (!codes.has(l.code))
        errors.push(`scripture.json：篇章「${s.key}」使用了未定義的層「${l.code}」`);
}

function checkTree(
  data: ScriptureData,
  unreadable: Set<string>,
  errors: string[],
  warnings: string[],
) {
  const nodeIds: string[] = [];
  const segmentNodes: { id: string; section: string; title: string }[] = [];
  const walk = (list: ScriptureData['sections'][number]['tree'], section: string) => {
    for (const n of list) {
      nodeIds.push(n.id);
      if (n.segment) segmentNodes.push({ id: n.id, section, title: n.title });
      walk(n.children, section);
    }
  };
  for (const s of data.sections) walk(s.tree, s.key);
  for (const d of dupes(nodeIds)) errors.push(`kepan.json：節點編號重複：${d}`);

  const files = new Map(data.segments.map((f) => [f.fileId, f]));
  for (const n of segmentNodes) {
    const f = files.get(n.id);
    if (!f) {
      if (!unreadable.has(n.id))
        errors.push(`segments/${n.id}.json：科判節點 ${n.id} 是段，但找不到段檔`);
      continue;
    }
    if (f.section !== n.section)
      errors.push(
        `segments/${n.id}.json：section「${f.section}」與科判所屬篇章「${n.section}」不符`,
      );
    if (f.title !== n.title)
      warnings.push(`segments/${n.id}.json：標題「${f.title}」與科判標題「${n.title}」不同`);
  }
  const segIds = new Set(segmentNodes.map((n) => n.id));
  for (const f of [...data.segments.map((s) => s.fileId), ...unreadable])
    if (!segIds.has(f))
      errors.push(
        `segments/${f}.json：沒有對應的段節點（科判中找不到或不是段，或屬於 outOfScope）`,
      );
}

function checkSegments({ config, segments }: ScriptureData, errors: string[], warnings: string[]) {
  const yuanwen = config.layers.find((l) => l.kind === 'yuanwen');
  const secLayers = new Map(
    config.sections.map((s) => [s.key, new Set(s.layers.map((l) => l.code))]),
  );
  const byKey = new Map(config.layers.map((l) => [l.jsonKey, l]));
  for (const f of segments) {
    if (yuanwen && !f.content.has(yuanwen.jsonKey))
      errors.push(`segments/${f.fileId}.json：缺少 ${yuanwen.jsonKey}（原文必須存在）`);
    const allowed = secLayers.get(f.section);
    for (const key of f.content.keys()) {
      const layer = byKey.get(key)!;
      if (allowed && !allowed.has(layer.code))
        warnings.push(
          `segments/${f.fileId}.json：「${layer.label}」不在篇章「${f.section}」設定的層內，仍照常匯入`,
        );
    }
    for (const k of f.unknownKeys)
      warnings.push(`segments/${f.fileId}.json：不認得的欄位「${k}」，已忽略`);
  }
}
