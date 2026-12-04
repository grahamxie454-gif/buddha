"""把月光藏原始 JSON（data/amec/raw）依科判切成段落資料（data/lamrim/segments/{id}.json）。

用法：python tools/build_segments.py
需要先執行 tools/fetch_amec.py。只用 Python 標準函式庫。
"""
import difflib, html, json, os, re, sys
from html.parser import HTMLParser

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
RAW = os.path.join(ROOT, "data", "amec", "raw")
OUT = os.path.join(ROOT, "data", "lamrim", "segments")
KEPAN = os.path.join(ROOT, "data", "lamrim", "kepan.json")
READER = "https://amec.amrtf.org/reader/{}/{}"

VOID = {"br", "img", "hr", "meta", "link", "input", "wbr"}
DROP_CLASSES = {"seek-to", "toc-anchor"}
KEEP_ATTRS = {"class"}
ANNOT = re.compile(r"\b(super-)?supannotation-(ba|yu|miao)\b")


def load(work, name):
    with open(os.path.join(RAW, work, f"{name}.json"), encoding="utf-8") as f:
        return json.load(f)


def source(work, vol, v, info):
    return {"title": info["title"], "work": work, "volume": vol, "version": v.get("version"),
            "timestamp": v.get("timestamp"), "url": READER.format(work, vol)}


class Flat(HTMLParser):
    """把 body 攤平成事件串列並建立純文字；記錄頁碼錨點與「僅原文」文字位置。"""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.ev = []          # ("open", tag, attrs) / ("close", tag) / ("text", s, offset) / ("page", n, offset)
        self.text = []
        self.n = 0
        self.stack = []       # (tag, dropped, annot)
        self.in_body = False
        self.root_map = []    # 僅原文（非箋註）字元在全文中的位置

    def handle_starttag(self, tag, attrs):
        if tag == "body":
            self.in_body = True
            return
        if not self.in_body or tag in ("html", "head", "meta"):
            return
        a = dict(attrs)
        cls = set((a.get("class") or "").split())
        if "pageAnchor" in cls:
            self.ev.append(("page", int(a.get("data-pagenum")), self.n))
            if tag not in VOID:
                self.stack.append((tag, True, False))
            return
        drop = bool(cls & DROP_CLASSES)
        annot = bool(ANNOT.search(a.get("class") or "")) or any(s[2] for s in self.stack)
        if tag in VOID:
            if not drop:
                self.ev.append(("void", tag, {k: v for k, v in a.items() if k in KEEP_ATTRS}))
            return
        self.stack.append((tag, drop, annot))
        if not drop:
            self.ev.append(("open", tag, {k: v for k, v in a.items() if k in KEEP_ATTRS}))

    def handle_endtag(self, tag):
        if tag in ("body", "html", "head") or tag in VOID:
            return
        while self.stack:
            t, drop, _ = self.stack.pop()
            if not drop:
                self.ev.append(("close", t))
            if t == tag:
                break

    def handle_data(self, data):
        if not self.in_body:
            return
        if any(s[1] for s in self.stack):
            return
        self.ev.append(("text", data, self.n))
        annot = any(s[2] for s in self.stack)
        if not annot:
            self.root_map.extend(range(self.n, self.n + len(data)))
        self.text.append(data)
        self.n += len(data)


def flatten(bodies):
    p = Flat()
    for b in bodies:
        p.in_body = False
        p.stack = []
        p.feed(b)
    p.close()
    p.full = "".join(p.text)
    p.root = "".join(p.full[i] for i in p.root_map)
    return p


def attrs_str(a):
    return "".join(f' {k}="{html.escape(v, quote=True)}"' for k, v in a.items())


def slice_html(p, a, b):
    """輸出全文位置 [a, b) 範圍內的 HTML，於邊界補開/補關標籤。"""
    out, stack, started = [], [], False
    for e in p.ev:
        kind = e[0]
        if kind == "open":
            stack.append(e)
            if started:
                out.append(f"<{e[1]}{attrs_str(e[2])}>")
        elif kind == "close":
            if stack:
                stack.pop()
            if started:
                out.append(f"</{e[1]}>")
        elif kind == "void":
            if started:
                out.append(f"<{e[1]}{attrs_str(e[2])}>")
        elif kind == "page":
            if a <= e[2] < b and started:
                out.append(f'<span class="pg">〔P.{e[1]}〕</span>')
        elif kind == "text":
            s, off = e[1], e[2]
            end = off + len(s)
            if end <= a:
                continue
            if off >= b:
                break
            if not started:
                started = True
                out.extend(f"<{t}{attrs_str(at)}>" for _, t, at in stack)
            out.append(html.escape(s[max(0, a - off):b - off], quote=False))
    out.extend(f"</{t}>" for _, t, _ in reversed(stack)) if started else None
    h = "".join(out)
    h = re.sub(r"<(\w+)(?: [^>]*)?>\s*</\1>", "", h)  # 去除空標籤
    return h.strip()


def page_at(p, off):
    pg = None
    for e in p.ev:
        if e[0] == "page":
            if e[2] <= off:
                pg = e[1]
            else:
                break
    return pg


def walk(nodes, parents=()):
    for n in nodes:
        yield n, parents
        yield from walk(n.get("children", []), parents + (n,))


SQUEEZE = re.compile(r"[\s‧　，、。；：「」『』（）()﹙﹚…《》〈〉！？]")


def squeeze(s):
    keep = [i for i, c in enumerate(s) if not SQUEEZE.match(c)]
    return "".join(s[i] for i in keep), keep


def find_phrase(hay, needle, start=0):
    """忽略標點與空白搜尋；傳回 hay 中的位置或 -1。"""
    hs, hk = squeeze(hay)
    ns, _ = squeeze(needle)
    if not ns:
        return -1
    lo = 0
    while lo < len(hk) and hk[lo] < start:
        lo += 1
    i = hs.find(ns, lo)
    return hk[i] if i >= 0 else -1


def range_info(front):
    """解析 front 中的「廣論段落」：('P27-L5 ~ P28-L3 如是修行……堪為聞器。') → (27, 28, '如是修行', '堪為聞器')"""
    for f in front or []:
        if f.get("title") == "廣論段落":
            v = f.get("value") or ""
            m = re.match(r"\s*P(\d+)-L+\d+(?:\s*~\s*P(\d+)-L+\d+)?\s*(.*)", v)
            if not m:
                return None, v
            quote = m.group(3)
            parts = re.split(r"…+|⋯+", quote)
            return (int(m.group(1)), int(m.group(2) or m.group(1)), parts[0].strip(), parts[-1].strip(" 。")), v
    return None, None


def front_text(front):
    return "；".join(f"{f['title']}：{f['value']}" for f in front or [] if f.get("title") in ("廣論段落", "手抄頁/行", "音檔", "科判"))


def main():
    K = json.load(open(KEPAN, encoding="utf-8"))
    nodes = [n for n, _ in walk(K["tree"])]
    segs = [n for n in nodes if n.get("segment")]
    report = {"missing": [], "unmapped": {}}

    # ---- 原文 ----
    yw_info = load("B000026", "work")
    yw_vols = [load("B000026", str(v)) for v in (1, 2, 3)]
    yw = flatten([v["body"] for v in yw_vols])
    starts = {}
    cur = 0
    for n in nodes:
        if n.get("startPhrase") is None:
            starts[n["id"]] = 0
            continue
        i = find_phrase(yw.full, n["startPhrase"], cur)
        if i < 0:
            report["missing"].append(("原文", n["id"], n["startPhrase"]))
            i = cur
        starts[n["id"]] = i
        cur = i
    end_all = find_phrase(yw.full, "第二正取心要分三")
    bounds = sorted(set(starts[s["id"]] for s in segs)) + [end_all]
    seg_range = {}
    for s in segs:
        a = starts[s["id"]]
        b = min(x for x in bounds if x > a)
        seg_range[s["id"]] = (a, b)

    # ---- 四家合註：以序列比對把原文位置對應到合註中的原文 ----
    hz_info = load("B000029", "work")
    hz_vols = [load("B000029", str(v)) for v in (2, 3, 4, 5, 6)]
    hz = flatten([v["body"] for v in hz_vols])
    sa, ak = squeeze(yw.full)
    sb, bk = squeeze(hz.root)
    blocks = difflib.SequenceMatcher(None, sa, sb, autojunk=False).get_matching_blocks()

    def to_hz(off):
        ia = next((k for k, x in enumerate(ak) if x >= off), len(ak))
        for bl in blocks:
            if bl.size and bl.a <= ia < bl.a + bl.size:
                ib = bl.b + (ia - bl.a)
                break
            if bl.a > ia:
                ib = bl.b
                break
        else:
            return None
        if ib >= len(bk):
            return None
        r = bk[ib]
        return hz.root_map[r - 1] + 1 if r > 0 else 0

    hz_bounds = {}
    for s in segs:
        x = to_hz(seg_range[s["id"]][0])
        if x is None:
            report["missing"].append(("合註", s["id"], s.get("startPhrase")))
        else:
            hz_bounds[s["id"]] = x
    hz_end = to_hz(end_all) or len(hz.full)
    hz_points = sorted(set(hz_bounds.values())) + [hz_end]

    # ---- 講記與廣海明月：依「廣論段落」掛到段 ----
    def seg_of(off):
        for s in segs:
            a, b = seg_range[s["id"]]
            if a <= off < b:
                return s["id"]
        return None

    lectures = {s["id"]: {"jiangji": [], "ghmy": []} for s in segs}

    def attach(work, key, info):
        d = os.path.join(RAW, work)
        vols = sorted(int(f[:-5]) for f in os.listdir(d) if f[:-5].isdigit())
        unmapped = 0
        last = ["0"] if key == "ghmy" else None
        for vn in vols:
            v = load(work, str(vn))
            r, raw = range_info(v.get("front"))
            if not r:
                ids = tape_segments(v.get("front"))
                if ids:
                    add(work, key, info, vn, v, ids)
                    last = ids
                elif key == "ghmy" and last:
                    add(work, key, info, vn, v, last, inferred=True)
                else:
                    unmapped += 1
                continue
            p0, p1, q0, q1 = r
            if p0 > 74:
                continue
            # 依頁碼縮小搜尋範圍
            lo = next((e[2] for e in yw.ev if e[0] == "page" and e[1] == p0), 0)
            i = find_phrase(yw.full, q0, max(0, lo - 400)) if q0 else -1
            if i < 0:
                if key == "ghmy" and last:
                    add(work, key, info, vn, v, last, inferred=True)
                else:
                    unmapped += 1
                continue
            j = find_phrase(yw.full, q1, i) if q1 else i
            ids = []
            for s in segs:
                a, b = seg_range[s["id"]]
                if a <= (j if j >= 0 else i) and i < b:
                    ids.append(s["id"])
            if not ids:
                unmapped += 1
                continue
            add(work, key, info, vn, v, ids)
            last = ids
            if key == "jiangji":
                tape_map[v.get("title")] = ids
        report["unmapped"][work] = unmapped

    tape_map = {}

    def tape_segments(front):
        for f in front or []:
            if f.get("title") == "音檔":
                m = re.match(r"\s*(\d+)([AB])", f.get("value") or "")
                if m:
                    return tape_map.get(f"{int(m.group(1)):03d}{m.group(2)}")
        return None

    def add(work, key, info, vn, v, ids, inferred=False):
        media = (v.get("media") or [{}])[0]
        item = {"title": v.get("title"), "range": front_text(v.get("front")),
                "audio": media.get("src"), "html": clean_lecture(v["body"]),
                "source": source(work, vn, v, info)}
        if inferred:
            item["range"] = ("（未標廣論段落，依前一講次歸入本段）" + (item["range"] or "")).strip()
        for sid in ids:
            lectures[sid][key].append(item)

    if os.path.isdir(os.path.join(RAW, "B000027")):
        attach("B000027", "jiangji", load("B000027", "work"))
    if os.path.isdir(os.path.join(RAW, "B000035")):
        attach("B000035", "ghmy", load("B000035", "work"))

    os.makedirs(OUT, exist_ok=True)
    for s in segs:
        a, b = seg_range[s["id"]]
        d = {"id": s["id"], "title": s["title"], "startPage": page_at(yw, a) or 1, "endPage": page_at(yw, b - 1),
             "yuanwen": {"html": slice_html(yw, a, b), "source": {
                 "title": yw_info["title"], "work": "B000026", "volume": "1–3",
                 "version": yw_vols[0].get("version"), "timestamp": max(v.get("timestamp") for v in yw_vols),
                 "url": READER.format("B000026", 1)}}}
        if s["id"] in hz_bounds:
            ha = hz_bounds[s["id"]]
            hb = min((x for x in hz_points if x > ha), default=hz_end)
            d["hezhu"] = {"html": slice_html(hz, ha, hb), "source": {
                "title": hz_info["title"], "work": "B000029", "volume": "2–6",
                "version": hz_info.get("version"), "timestamp": max(v.get("timestamp") for v in hz_vols),
                "url": READER.format("B000029", 2)}}
        d.update(lectures[s["id"]])
        with open(os.path.join(OUT, f"{s['id']}.json"), "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False)
    with open(os.path.join(ROOT, "data", "lamrim", "build_report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=1)
    print(f"{len(segs)} 段；缺起句 {len(report['missing'])}；未對齊講次 {report['unmapped']}")


def clean_lecture(body):
    p = flatten([body])
    h = slice_html(p, 0, len(p.full))
    h = re.sub(r'<h2 class="title2">.*?</h2>', "", h)
    return h


if __name__ == "__main__":
    main()
