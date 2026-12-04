/** 匯入程式用的資料型別（來源檔契約見架構 §9.2）。 */

export type LayerKind = 'yuanwen' | 'fazun' | 'hezhu' | 'lecture';
export type LayerShape = 'single' | 'list';

export interface LayerConfig {
  code: string;
  kind: LayerKind;
  label: string;
  jsonKey: string;
  shape: LayerShape;
  order: number;
  publicDefault: boolean;
  sourceTitle: string | null;
  workIds: string[];
  /** 未指定則用經典層級的聲明 */
  notice: { url: string; text: string } | null;
}

export interface SectionConfig {
  key: string;
  /** 該篇章使用的層（顯示用）；label 為該篇章專用的名稱 */
  layers: { code: string; label: string | null }[];
}

export interface ScriptureConfig {
  code: string;
  title: string;
  shortTitle: string | null;
  public: boolean;
  sortOrder: number;
  notice: { url: string; text: string };
  layers: LayerConfig[];
  sections: SectionConfig[];
}

export interface KepanNodeData {
  id: string;
  title: string;
  level: number;
  startPage: number | null;
  segment: boolean;
  outOfScope: boolean;
  /** startOffset、startPhrase、note（僅保留有出現者） */
  meta: Record<string, unknown>;
  children: KepanNodeData[];
}

export interface KepanSectionData {
  key: string;
  title: string;
  textBase: unknown;
  tree: KepanNodeData[];
}

export interface ContentItemData {
  title: string | null;
  range: string | null;
  audio: string | null;
  html: string;
  source: Record<string, unknown>;
  /** 其餘欄位（如 startPage、endPage） */
  meta: Record<string, unknown>;
}

export interface SegmentFileData {
  /** 檔名（不含 .json） */
  fileId: string;
  id: string;
  section: string;
  title: string;
  startPage: number | null;
  endPage: number | null;
  /** jsonKey → 內容（single 為 1 筆；list 依陣列順序） */
  content: Map<string, ContentItemData[]>;
  /** 不認得的鍵（只警告） */
  unknownKeys: string[];
}

export interface ScriptureData {
  config: ScriptureConfig;
  sections: KepanSectionData[];
  segments: SegmentFileData[];
  /** build_report.json 的 missing（若檔案存在） */
  buildMissing: unknown[] | null;
}

export interface ReadResult {
  /** 設定檔與科判可用時才有值（段檔有錯時仍有值，錯誤在 errors） */
  data: ScriptureData | null;
  /** 有檔案但解析失敗的段檔（檔名，不含 .json）；validate 不再重複回報「缺檔」 */
  unreadableSegments: Set<string>;
  errors: string[];
  warnings: string[];
}
