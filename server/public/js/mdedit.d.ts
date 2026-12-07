export interface Edit {
  from: number;
  to: number;
  text: string;
  selStart: number;
  selEnd: number;
}
export function toggleWrap(value: string, s: number, e: number, mark: string): Edit;
export function toggleBullet(value: string, s: number, e: number): Edit;
export function toggleNumber(value: string, s: number, e: number): Edit;
export function toggleQuote(value: string, s: number, e: number): Edit;
export function shiftIndent(value: string, s: number, e: number, dir: number): Edit;
export function attachToolbar(ta: HTMLTextAreaElement): HTMLElement;
