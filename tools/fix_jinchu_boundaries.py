"""將「今初」之前、留在相鄰前段的純科判引導段移入本段。只用標準函式庫。"""
import argparse
import json
import re
from html.parser import HTMLParser
from pathlib import Path

ORIGINAL = 1_000_000
MOVED = 3_000_000
VOID = {"br", "hr", "img", "input", "meta", "link", "wbr"}


class Scan(HTMLParser):
    def __init__(self, source):
        super().__init__(convert_charrefs=True)
        self.source = source
        self.lines = [0]
        for m in re.finditer("\n", source):
            self.lines.append(m.end())
        self.root = {"parts": []}
        self.stack = [self.root]
        self.outlines = []
        self.feed(source)
        self.close()

    def pos(self):
        line, col = self.getpos()
        return self.lines[line - 1] + col

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        node = {"tag": tag, "attrs": attrs, "start": self.pos(),
                "open_end": self.pos() + len(self.get_starttag_text()), "parts": []}
        self.stack[-1]["parts"].append(node)
        if "scripture-outline" in (attrs.get("class") or "").split() and not any(
            "scripture-outline" in (p.get("attrs", {}).get("class") or "").split()
            for p in self.stack
        ):
            self.outlines.append(node)
        if tag in VOID:
            node["end"] = node["open_end"]
        else:
            self.stack.append(node)

    def handle_endtag(self, tag):
        if tag in VOID:
            return
        while len(self.stack) > 1:
            node = self.stack.pop()
            node["end"] = self.source.find(">", self.pos()) + 1
            if node["tag"] == tag:
                break

    def handle_data(self, data):
        self.stack[-1]["parts"].append(data)


def text(node, skip_outline=False):
    if isinstance(node, str):
        return node
    classes = (node.get("attrs", {}).get("class") or "").split()
    if "pg" in classes or "lm" in classes or (skip_outline and "scripture-outline" in classes):
        return ""
    return "".join(text(p, skip_outline) for p in node["parts"])


def trailing(scan):
    blocks = [p for p in scan.root["parts"] if isinstance(p, dict)]
    result = []
    for p in reversed(blocks):
        outlines = [o for o in scan.outlines if p["start"] <= o["start"] < p["end"]]
        if not text(p).strip():
            continue
        if not outlines or text(p, skip_outline=True).strip():
            break
        result.insert(0, p)
    return result


def stable_ids(source):
    edits = []
    for i, node in enumerate(Scan(source).outlines):
        if "data-outline-n" not in node["attrs"]:
            edits.append((node["open_end"] - 1, f' data-outline-n="{ORIGINAL + i}"'))
    for at, value in reversed(edits):
        source = source[:at] + value + source[at:]
    return source


def repair(directory, write=True):
    directory = Path(directory)
    kepan = json.loads((directory / "kepan.json").read_text(encoding="utf-8"))
    ordered = []

    def walk(nodes):
        for node in nodes:
            if node.get("segment") and not node.get("outOfScope"):
                ordered.append(node["id"])
            walk(node.get("children", []))

    for section in kepan["sections"]:
        walk(section["tree"])
    rows = [json.loads((directory / "segments" / f"{sid}.json").read_text(encoding="utf-8")) for sid in ordered]
    original = "".join(r["yuanwen"]["html"] for r in rows)
    candidates = [i for i in range(1, len(rows))
                  if text(Scan(rows[i]["yuanwen"]["html"]).root).strip().startswith("今初")]
    changes = []
    touched = set()
    for i in candidates:
        previous, current = rows[i - 1], rows[i]
        if previous["section"] != current["section"]:
            raise ValueError(f'{current["id"]} 的前段屬於不同篇章，不可自動移動')
        blocks = trailing(Scan(previous["yuanwen"]["html"]))
        if not blocks:
            raise ValueError(f'{current["id"]} 以今初開頭，但前段沒有可安全移動的純科判段')
        for row in (previous, current):
            if row["id"] not in touched:
                row["yuanwen"]["html"] = stable_ids(row["yuanwen"]["html"])
                touched.add(row["id"])
        source = previous["yuanwen"]["html"]
        start = trailing(Scan(source))[0]["start"]
        prefix = source[start:]
        transfers = []
        for node in Scan(prefix).outlines:
            old = int(node["attrs"]["data-outline-n"])
            if not ORIGINAL <= old < 2_000_000:
                raise ValueError("來源科判已被移動，不可重複改號")
            transfers.append({"fromSegment": previous["id"], "fromN": old,
                              "toN": MOVED + old - ORIGINAL,
                              "excerpt": text(node).strip()[:40]})
        prefix = re.sub(r'data-outline-n="(\d+)"',
                        lambda m: f'data-outline-n="{MOVED + int(m[1]) - ORIGINAL}"', prefix)
        previous["yuanwen"]["html"] = source[:start]
        current["yuanwen"]["html"] = prefix + current["yuanwen"]["html"]
        current["yuanwen"]["outlineTransfers"] = transfers
        # 頁碼／行碼跟原文移動；前段的末頁不再算進已移走的科判。
        pages = re.findall(r'data-p="(\d+)"|〔P\.(\d+)〕', source[:start])
        if pages:
            previous["endPage"] = int(next(x for x in pages[-1] if x))
        changes.append({"from": previous["id"], "to": current["id"],
                        "title": current["title"], "headings": len(transfers),
                        "text": text(Scan(prefix).root).strip()})
    combined = "".join(r["yuanwen"]["html"] for r in rows)
    unnumbered = re.sub(r' data-outline-n="\d+"', "", combined)
    if unnumbered != re.sub(r' data-outline-n="\d+"', "", original):
        raise ValueError("移動後全書原文標記或文字有增減，取消寫入")
    if write:
        for row in rows:
            if row["id"] in touched:
                (directory / "segments" / f'{row["id"]}.json').write_text(
                    json.dumps(row, ensure_ascii=False), encoding="utf-8")
    return changes


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", nargs="?", default=Path(__file__).resolve().parents[1] / "data/lamrim")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    changes = repair(args.directory, write=not args.check)
    print(json.dumps(changes, ensure_ascii=False, indent=2))
