export interface Seg {
  text: string;
  b?: boolean;
  i?: boolean;
}
export function segmentsToMd(segs: Seg[]): string;
export function domToMd(root: Element): string;
export interface EditorController {
  editor: HTMLElement;
  setVisible(v: boolean): void;
  run(id: string): void;
  state(): Record<string, boolean>;
  onChange(fn: () => void): void;
  isVisible(): boolean;
}
export function createEditor(ta: HTMLTextAreaElement): EditorController;
