import type pg from 'pg';
import { listPublicScriptures, type ScriptureCard } from '../db/queries/books.js';
import { listClassesOf, listClassScriptures, type PortalClass } from '../db/queries/portal.js';
import { listWeeklyOfClass } from '../db/queries/weekly.js';
import type { WeeklyRange } from './weekly.js';
import type { Viewer } from './access.js';

type Db = Pick<pg.Pool, 'query'>;

export interface PortalData {
  /** 公開經典（訪客與無班級者看這個） */
  publicScriptures: ScriptureCard[];
  /** 登入者的班級；訪客為空 */
  classes: PortalClass[];
  currentClass: PortalClass | null;
  weekly: WeeklyRange[];
  classScriptures: ScriptureCard[];
}

/**
 * 目前選定的班級：依序看候選值（?cls=、cookie cls），第一個屬於自己（且未封存）的班級；
 * 都不是就取第一個班。非自己所屬的班級 id 一律忽略（M6-11）。
 */
export function pickClass(
  classes: PortalClass[],
  ...candidates: Array<string | undefined>
): PortalClass | null {
  for (const raw of candidates) {
    if (typeof raw !== 'string' || !/^[1-9]\d{0,14}$/.test(raw)) continue;
    const hit = classes.find((c) => c.id === Number(raw));
    if (hit) return hit;
  }
  return classes[0] ?? null;
}

/**
 * 閱讀頁（經典首頁、段落頁、層片段）只認 cookie `cls`（只認自己的班），不看 ?cls=：
 * 只有入口頁會改寫 cookie，這樣頁面與稍後載入的片段一定用同一個班級。取不到班級回 null。
 */
export async function currentClassOf(
  db: Db,
  viewer: Viewer | null,
  req: { cookies?: Record<string, string | undefined> },
): Promise<PortalClass | null> {
  if (!viewer) return null;
  const classes = viewer.classes ?? (await listClassesOf(db, viewer.id));
  return pickClass(classes, undefined, req.cookies?.cls);
}

/**
 * 入口頁資料。訪客只有公開經典。
 * 登入者（M4 起）另帶班級、本週研討段與班級研讀的經典；`clsCookie` 為 cookie `cls` 的值，
 * 不屬於自己的班級一律忽略（M6-11）。
 */
export async function loadPortal(
  db: Db,
  viewer: Viewer | null,
  clsQuery?: string,
  clsCookie?: string,
): Promise<PortalData> {
  const publicScriptures = await listPublicScriptures(db);
  if (!viewer) {
    return {
      publicScriptures,
      classes: [],
      currentClass: null,
      weekly: [],
      classScriptures: [],
    };
  }
  const classes = await listClassesOf(db, viewer.id);
  const currentClass = pickClass(classes, clsQuery, clsCookie);
  const [weekly, classScriptures] = currentClass
    ? await Promise.all([
        listWeeklyOfClass(db, currentClass.id),
        listClassScriptures(db, currentClass.id),
      ])
    : [[], []];
  return { publicScriptures, classes, currentClass, weekly, classScriptures };
}
