import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  ContentItemData,
  KepanNodeData,
  KepanSectionData,
  LayerConfig,
  ReadResult,
  ScriptureConfig,
  SegmentFileData,
} from './types.js';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNonEmptyStr = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** 讀 JSON 檔；失敗時把原因加進 errors 並回傳 undefined。 */
async function readJson(path: string, label: string, errors: string[]): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (e) {
    errors.push(`${label}：讀不到檔案（${(e as NodeJS.ErrnoException).code ?? String(e)}）`);
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    errors.push(`${label}：不是合法的 JSON（${(e as Error).message}）`);
    return undefined;
  }
}

export function parseScriptureConfig(raw: unknown, errors: string[]): ScriptureConfig | null {
  const L = 'scripture.json';
  const before = errors.length;
  const err = (m: string) => errors.push(`${L}：${m}`);
  if (!isObj(raw)) {
    err('最外層必須是物件');
    return null;
  }
  if (!isStr(raw.code) || !/^[a-z][a-z0-9-]*$/.test(raw.code))
    err('code 必須是小寫英數與連字號、字母開頭');
  if (!isNonEmptyStr(raw.title)) err('title 必須是非空字串');
  if (raw.shortTitle !== undefined && !isNonEmptyStr(raw.shortTitle))
    err('shortTitle 必須是非空字串');
  if (raw.public !== undefined && typeof raw.public !== 'boolean') err('public 必須是布林值');
  if (raw.sortOrder !== undefined && !isInt(raw.sortOrder)) err('sortOrder 必須是整數');
  const parseNotice = (v: unknown, where: string): { url: string; text: string } | null => {
    if (!isObj(v) || !isNonEmptyStr(v.url) || !isNonEmptyStr(v.text)) {
      err(`${where} 必須有非空的 url 與 text（月光藏聲明，ADR 0010）`);
      return null;
    }
    if (!/^https?:\/\//.test(v.url)) err(`${where}.url 必須是 http(s) 網址`);
    return { url: v.url, text: v.text };
  };
  const notice = parseNotice(raw.notice, 'notice');

  const layers: LayerConfig[] = [];
  if (!Array.isArray(raw.layers) || raw.layers.length === 0) {
    err('layers 必須是至少一項的陣列');
  } else {
    raw.layers.forEach((l: unknown, i) => {
      const w = `layers[${i}]`;
      if (!isObj(l)) return err(`${w} 必須是物件`);
      if (!isStr(l.code) || !/^[a-z][a-z0-9-]*$/.test(l.code)) err(`${w}.code 格式不正確`);
      if (!['yuanwen', 'fazun', 'hezhu', 'lecture'].includes(l.kind as string))
        err(`${w}.kind 必須是 yuanwen／fazun／hezhu／lecture`);
      if (!isNonEmptyStr(l.label)) err(`${w}.label 必須是非空字串`);
      if (!isNonEmptyStr(l.jsonKey)) err(`${w}.jsonKey 必須是非空字串`);
      if (l.shape !== 'single' && l.shape !== 'list') err(`${w}.shape 必須是 single 或 list`);
      if (!isInt(l.order)) err(`${w}.order 必須是整數`);
      if (typeof l.publicDefault !== 'boolean') err(`${w}.publicDefault 必須是布林值`);
      if (l.sourceTitle !== undefined && !isNonEmptyStr(l.sourceTitle))
        err(`${w}.sourceTitle 必須是非空字串`);
      if (l.workIds !== undefined && !(Array.isArray(l.workIds) && l.workIds.every(isNonEmptyStr)))
        err(`${w}.workIds 必須是字串陣列`);
      const ln = l.notice === undefined ? null : parseNotice(l.notice, `${w}.notice`);
      layers.push({
        code: l.code as string,
        kind: l.kind as LayerConfig['kind'],
        label: l.label as string,
        jsonKey: l.jsonKey as string,
        shape: l.shape as LayerConfig['shape'],
        order: l.order as number,
        publicDefault: l.publicDefault as boolean,
        sourceTitle: isNonEmptyStr(l.sourceTitle) ? l.sourceTitle : null,
        workIds: Array.isArray(l.workIds) ? (l.workIds as string[]) : [],
        notice: ln,
      });
    });
  }

  const sections: ScriptureConfig['sections'] = [];
  if (!Array.isArray(raw.sections) || raw.sections.length === 0) {
    err('sections 必須是至少一項的陣列（篇章順序與各篇章使用的層）');
  } else {
    raw.sections.forEach((s: unknown, i) => {
      const w = `sections[${i}]`;
      if (!isObj(s)) return err(`${w} 必須是物件`);
      if (!isNonEmptyStr(s.key)) err(`${w}.key 必須是非空字串`);
      const ls: { code: string; label: string | null }[] = [];
      if (!Array.isArray(s.layers)) err(`${w}.layers 必須是陣列`);
      else
        s.layers.forEach((x: unknown, j) => {
          if (!isObj(x) || !isNonEmptyStr(x.code)) return err(`${w}.layers[${j}] 必須有 code`);
          if (x.label !== undefined && !isNonEmptyStr(x.label))
            err(`${w}.layers[${j}].label 必須是非空字串`);
          ls.push({ code: x.code, label: isNonEmptyStr(x.label) ? x.label : null });
        });
      sections.push({ key: s.key as string, layers: ls });
    });
  }

  if (errors.length > before || !notice) return null;
  return {
    code: raw.code as string,
    title: raw.title as string,
    shortTitle: isNonEmptyStr(raw.shortTitle) ? raw.shortTitle : null,
    public: raw.public === undefined ? true : (raw.public as boolean),
    sortOrder: isInt(raw.sortOrder) ? raw.sortOrder : 0,
    notice,
    layers,
    sections,
  };
}

function parseKepanNode(raw: unknown, path: string, errors: string[]): KepanNodeData | null {
  const L = 'kepan.json';
  if (!isObj(raw)) {
    errors.push(`${L}：${path} 必須是物件`);
    return null;
  }
  const before = errors.length;
  if (!isNonEmptyStr(raw.id)) errors.push(`${L}：${path}.id 必須是非空字串`);
  const id = isStr(raw.id) ? raw.id : '?';
  const w = `節點 ${id}（${path}）`;
  if (!isNonEmptyStr(raw.title)) errors.push(`${L}：${w} 缺少 title`);
  if (!isInt(raw.level)) errors.push(`${L}：${w} 的 level 必須是整數`);
  if (raw.startPage !== undefined && raw.startPage !== null && !isInt(raw.startPage))
    errors.push(`${L}：${w} 的 startPage 必須是整數`);
  const children: KepanNodeData[] = [];
  if (raw.children !== undefined) {
    if (!Array.isArray(raw.children)) errors.push(`${L}：${w} 的 children 必須是陣列`);
    else
      raw.children.forEach((c, i) => {
        const n = parseKepanNode(c, `${path}.children[${i}]`, errors);
        if (n) children.push(n);
      });
  }
  const segment = raw.segment === true;
  const outOfScope = raw.outOfScope === true;
  if (segment && outOfScope) errors.push(`${L}：${w} 不可同時是 segment 與 outOfScope`);
  if (segment && children.length > 0) errors.push(`${L}：${w} 是段，不可有子節點`);
  if (errors.length > before) return null;
  const meta: Record<string, unknown> = {};
  for (const k of ['startOffset', 'startPhrase', 'note'])
    if (raw[k] !== undefined && raw[k] !== null) meta[k] = raw[k];
  return {
    id,
    title: raw.title as string,
    level: raw.level as number,
    startPage: isInt(raw.startPage) ? raw.startPage : null,
    segment,
    outOfScope,
    meta,
    children,
  };
}

function parseKepan(raw: unknown, errors: string[]): KepanSectionData[] | null {
  const L = 'kepan.json';
  const before = errors.length;
  if (!isObj(raw) || !Array.isArray(raw.sections) || raw.sections.length === 0) {
    errors.push(`${L}：必須有 sections 陣列`);
    return null;
  }
  const out: KepanSectionData[] = [];
  raw.sections.forEach((s: unknown, i) => {
    if (!isObj(s)) return void errors.push(`${L}：sections[${i}] 必須是物件`);
    if (!isNonEmptyStr(s.key)) errors.push(`${L}：sections[${i}].key 必須是非空字串`);
    if (!isNonEmptyStr(s.title)) errors.push(`${L}：sections[${i}].title 必須是非空字串`);
    const tree: KepanNodeData[] = [];
    if (!Array.isArray(s.tree)) errors.push(`${L}：sections[${i}].tree 必須是陣列`);
    else
      s.tree.forEach((n, j) => {
        const p = parseKepanNode(n, `sections[${i}].tree[${j}]`, errors);
        if (p) tree.push(p);
      });
    out.push({
      key: s.key as string,
      title: s.title as string,
      textBase: s.textBase ?? null,
      tree,
    });
  });
  return errors.length > before ? null : out;
}

function parseContentItem(raw: unknown, where: string, errors: string[]): ContentItemData | null {
  if (!isObj(raw)) {
    errors.push(`${where}：必須是物件`);
    return null;
  }
  const before = errors.length;
  if (!isStr(raw.html)) errors.push(`${where}：缺少 html（字串）`);
  else if (raw.html.trim() === '') errors.push(`${where}：html 是空的`);
  const src = raw.source;
  if (!isObj(src)) errors.push(`${where}：缺少 source`);
  else {
    const present = (v: unknown) => (isStr(v) && v.trim() !== '') || typeof v === 'number';
    if (!present(src.work)) errors.push(`${where}：source 缺少 work（著作編號）`);
    if (!present(src.version)) errors.push(`${where}：source 缺少 version（版本）`);
  }
  for (const k of ['title', 'range', 'audio'] as const) {
    if (raw[k] !== undefined && raw[k] !== null && !isStr(raw[k]))
      errors.push(`${where}：${k} 必須是字串`);
  }
  if (errors.length > before) return null;
  const meta: Obj = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!['title', 'range', 'audio', 'html', 'source'].includes(k)) meta[k] = v;
  }
  const s = (v: unknown) => (isStr(v) && v !== '' ? v : null);
  return {
    title: s(raw.title),
    range: s(raw.range),
    audio: s(raw.audio),
    html: raw.html as string,
    source: src as Obj,
    meta,
  };
}

function parseSegmentFile(
  fileId: string,
  raw: unknown,
  config: ScriptureConfig,
  errors: string[],
): SegmentFileData | null {
  const L = `segments/${fileId}.json`;
  if (!isObj(raw)) {
    errors.push(`${L}：最外層必須是物件`);
    return null;
  }
  const before = errors.length;
  if (!isNonEmptyStr(raw.id)) errors.push(`${L}：缺少 id`);
  else if (raw.id !== fileId) errors.push(`${L}：檔內 id「${raw.id}」與檔名不符`);
  if (!isNonEmptyStr(raw.section)) errors.push(`${L}：缺少 section`);
  if (!isNonEmptyStr(raw.title)) errors.push(`${L}：缺少 title`);
  for (const k of ['startPage', 'endPage']) {
    if (raw[k] !== undefined && raw[k] !== null && !isInt(raw[k]))
      errors.push(`${L}：${k} 必須是整數`);
  }
  const content = new Map<string, ContentItemData[]>();
  const known = new Set(['id', 'section', 'title', 'startPage', 'endPage']);
  for (const layer of config.layers) {
    known.add(layer.jsonKey);
    const v = raw[layer.jsonKey];
    if (v === undefined) continue;
    const w = `${L}：${layer.jsonKey}`;
    if (layer.shape === 'single') {
      if (!isObj(v)) {
        errors.push(`${w} 必須是物件（單筆層）`);
        continue;
      }
      const item = parseContentItem(v, w, errors);
      if (item) content.set(layer.jsonKey, [item]);
    } else {
      if (!Array.isArray(v)) {
        errors.push(`${w} 必須是陣列（多筆層）`);
        continue;
      }
      const items: ContentItemData[] = [];
      v.forEach((x, i) => {
        const item = parseContentItem(x, `${w}[${i}]`, errors);
        if (item) items.push(item);
      });
      if (items.length > 0) content.set(layer.jsonKey, items);
    }
  }
  if (errors.length > before) return null;
  return {
    fileId,
    id: raw.id as string,
    section: raw.section as string,
    title: raw.title as string,
    startPage: isInt(raw.startPage) ? raw.startPage : null,
    endPage: isInt(raw.endPage) ? raw.endPage : null,
    content,
    unknownKeys: Object.keys(raw).filter((k) => !known.has(k)),
  };
}

/**
 * 讀取 `${dataDir}/${code}/` 的全部來源。盡量收集所有錯誤而不是遇到第一個就停；
 * 只有完全沒有結構錯誤時 data 才有值。跨檔案的檢查在 validate.ts。
 */
export async function readScripture(dataDir: string, code: string): Promise<ReadResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const dir = join(dataDir, code);

  const rawConfig = await readJson(join(dir, 'scripture.json'), 'scripture.json', errors);
  const config = rawConfig === undefined ? null : parseScriptureConfig(rawConfig, errors);
  if (config && config.code !== code) {
    errors.push(`scripture.json：code「${config.code}」與目錄名稱「${code}」不符`);
  }

  const rawKepan = await readJson(join(dir, 'kepan.json'), 'kepan.json', errors);
  const sections = rawKepan === undefined ? null : parseKepan(rawKepan, errors);

  const segments: SegmentFileData[] = [];
  const unreadableSegments = new Set<string>();
  let files: string[] = [];
  try {
    files = (await readdir(join(dir, 'segments'))).filter((f) => f.endsWith('.json')).sort();
  } catch {
    errors.push('segments/：讀不到目錄');
  }
  if (config) {
    for (const f of files) {
      const fileId = f.slice(0, -'.json'.length);
      const raw = await readJson(join(dir, 'segments', f), `segments/${f}`, errors);
      const seg = raw === undefined ? null : parseSegmentFile(fileId, raw, config, errors);
      if (seg) segments.push(seg);
      else unreadableSegments.add(fileId);
    }
  }

  let buildMissing: unknown[] | null = null;
  const br = await readJson(join(dir, 'build_report.json'), 'build_report.json', []);
  if (isObj(br) && Array.isArray(br.missing)) buildMissing = br.missing;

  // 即使有檔案錯誤也盡量回傳資料，讓 validate 能一併檢查其餘項目、一次列出所有錯誤
  if (!config || !sections) return { data: null, errors, warnings, unreadableSegments };
  return {
    data: { config, sections, segments, buildMissing },
    errors,
    warnings,
    unreadableSegments,
  };
}
