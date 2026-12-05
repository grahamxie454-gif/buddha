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
