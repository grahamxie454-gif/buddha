export type Inline = { t: 'text'; v: string } | { t: 'b' | 'i'; c: Inline[] };
export interface ListNode {
  t: 'list';
  ordered: boolean;
  items: { c: Inline[]; sub: ListNode[] }[];
}
export type Block =
  | { t: 'p'; indent: number; lines: Inline[][] }
  | { t: 'quote'; lines: Inline[][] }
  | ListNode;
export function indentLevel(ws: string): number;
export function parseInline(s: string): Inline[];
export function parseMarkdown(text: string): Block[];
export function mdToDom(text: string, doc?: Document): DocumentFragment;
export function mdPlain(text: string): string;
