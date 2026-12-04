import type pg from 'pg';
import { listPublicScriptures, type ScriptureCard } from '../db/queries/books.js';
import {
  listClassesOf,
  listClassScriptures,
  listWeeklyOfClass,
  type PortalClass,
  type PortalWeekly,
} from '../db/queries/portal.js';
import type { Viewer } from './access.js';

type Db = Pick<pg.Pool, 'query'>;

export interface PortalData {
  /** 公開經典（訪客與無班級者看這個） */
  publicScriptures: ScriptureCard[];
  /** 登入者的班級；訪客為空 */
  classes: PortalClass[];
  currentClass: PortalClass | null;
  weekly: PortalWeekly[];
  classScriptures: ScriptureCard[];
}

/**
 * 入口頁資料。訪客只有公開經典。
 * 登入者（M4 起）另帶班級、本週研討段與班級研讀的經典；`clsCookie` 為 cookie `cls` 的值，
 * 不屬於自己的班級一律忽略（M6-11）。
 */
export async function loadPortal(
  db: Db,
  viewer: Viewer | null,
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
  const currentClass = classes.find((c) => String(c.id) === clsCookie) ?? classes[0] ?? null;
  const [weekly, classScriptures] = currentClass
    ? await Promise.all([
        listWeeklyOfClass(db, currentClass.id),
        listClassScriptures(db, currentClass.id),
      ])
    : [[], []];
  return { publicScriptures, classes, currentClass, weekly, classScriptures };
}
