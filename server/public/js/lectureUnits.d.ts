export interface UnitPart {
  ord: number;
  from: number;
  to: number;
  t0: number;
  t1: number | null;
}
export interface Unit {
  parts: UnitPart[];
}
export function buildUnits(
  tracks: { ord: number; title?: string | null; blocks: (number | null)[][] }[],
  opts?: { perTrack?: boolean },
): { units: Unit[]; byBlock: Map<string, number> };
export function unitResolver(
  tracks: { ord: number; blocks: (number | null)[][] }[],
  units: Unit[],
  byBlock: Map<string, number>,
): (ref: string) => {
  unit: Unit & { custom?: boolean };
  idx: number | null;
  key: string;
} | null;
