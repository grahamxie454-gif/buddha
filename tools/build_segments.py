"""把月光藏原始 JSON（data/amec/raw）依科判切成段落資料（data/lamrim/segments/{id}.json）。

用法：python tools/build_segments.py
需要先執行 tools/fetch_amec.py。只用 Python 標準函式庫。
"""
import bisect, difflib, html, json, os, re, sys
from html.parser import HTMLParser

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
RAW = os.path.join(ROOT, "data", "amec", "raw")
OUT = os.path.join(ROOT, "data", "lamrim", "segments")
KEPAN = os.path.join(ROOT, "data", "lamrim", "kepan.json")
READER = "https://amec.amrtf.org/reader/{}/{}"
PAGELINES = os.path.join(ROOT, "data", "lamrim", "pagelines.json")
HAN = re.compile(r"[\u4e00-\u9fff\u3400-\u4dbf\U00020000-\U0002ffff]")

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
        self.lns = []         # 福智版每一行的起點 [(全文位置, 頁, 行)]（ADR 0064）；slice_html 輸出成 span.lm
        self.lns_pos = []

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
        if "seek-to" in cls and (a.get("data-time") or "").isdigit():
            self.ev.append(("tc", int(a["data-time"]), self.n))   # 講記音檔時間點（秒）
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


_GL = {}


def han_positions(full):
    return [i for i, c in enumerate(full) if HAN.match(c)]


def global_rows():
    """福智版 PDF 每一行的起點（ADR 0064）：[(全書漢字序, 頁, 行)]。

    data/lamrim/pagelines.json 由 tools/build_pagelines.py 從福智版《廣論》PDF 的排版產生；
    h 是月光藏 B000026 卷一至卷二十四串接後只算漢字的序號，每筆附起頭六字以便驗證，
    位置偏了就在 ±40 內找回，找不到的捨棄（該行改由原本的估算）。
    """
    if "rows" in _GL:
        return _GL
    if not os.path.exists(PAGELINES):
        _GL.update(rows=[], hv={}, H="", stat={})
        return _GL
    hv, parts = {}, []
    for v in range(1, 25):
        if not os.path.exists(os.path.join(RAW, "B000026", f"{v}.json")):
            break
        f = flatten([load("B000026", str(v))["body"]])
        hs = "".join(c for c in f.full if HAN.match(c))
        hv[v] = len(hs)
        parts.append(hs)
    H = "".join(parts)
    d = json.load(open(PAGELINES, encoding="utf-8"))
    rows, stat = [], {"ok": 0, "moved": 0, "dropped": 0}
    for pg, lst in d["pages"].items():
        for k, (h, key) in enumerate(lst, 1):
            if H[h:h + len(key)] == key:
                stat["ok"] += 1
            else:
                alt = next((h + dx for dx in sorted(range(-40, 41), key=abs) if H[h + dx:h + dx + len(key)] == key), None)
                if alt is None:
                    stat["dropped"] += 1
                    continue
                h = alt
                stat["moved"] += 1
            rows.append((h, int(pg), k))
    rows.sort()
    _GL.update(rows=rows, hv=hv, H=H, stat=stat)
    return _GL


def attach_lines(p, vols):
    """把福智版行起點掛到 p（由 B000026 的連續卷 vols 攤平而成）上，位置為 p.full 的字元位置。"""
    g = global_rows()
    if not g["rows"] or any(v not in g["hv"] for v in vols):
        return
    gofs = sum(g["hv"][v] for v in range(1, vols[0]))
    hp = han_positions(p.full)
    p.lns = [(hp[h - gofs], pg, ln) for h, pg, ln in g["rows"] if gofs <= h < gofs + len(hp)]
    p.lns_pos = [x[0] for x in p.lns]


def map_lines(src, aligner, dst):
    """把 src 上的行起點經序列比對搬到 dst（校訂本）；對不到者略過，同一位置只留最後一個。"""
    out = {}
    for pos, pg, ln in src.lns:
        x = aligner.map(pos)
        if x is not None:
            out[x] = (x, pg, ln)
    dst.lns = [out[k] for k in sorted(out)]
    dst.lns_pos = [x[0] for x in dst.lns]


def append_tail(base, tail, cut):
    """把 tail（法尊原譯攤平）從全文位置 cut 起接到 base 後面：事件、文字、頁碼錨點、行起點一併接上。"""
    shift = len(base.full) - cut
    stack, started = [], False
    for e in tail.ev:
        k = e[0]
        if not started:
            if k == "open":
                stack.append(e)
                continue
            if k == "close":
                if stack:
                    stack.pop()
                continue
            if k == "void":
                continue
            if k == "text":
                if e[2] + len(e[1]) <= cut:
                    continue
            elif e[2] < cut:        # page / tc
                continue
            started = True
            base.ev.extend(stack)
        if k == "text":
            lo = max(0, cut - e[2])
            base.ev.append(("text", e[1][lo:], e[2] + lo + shift))
        elif k in ("page", "tc"):
            base.ev.append((k, e[1], e[2] + shift))
        else:
            base.ev.append(e)
    old = len(base.full)
    base.full += tail.full[cut:]
    base.root_map.extend(range(old, len(base.full)))
    base.root = "".join(base.full[i] for i in base.root_map)
    return old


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
        elif kind == "tc":
            if a <= e[2] < b and started:
                out.append(f"\x00{e[1]}\x00")   # 暫以記號代替，避免空標籤清除把它刪掉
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
            lo, hi = max(0, a - off), min(len(s), b - off)
            cut = lo
            if p.lns:
                i0 = bisect.bisect_left(p.lns_pos, off + lo)
                while i0 < len(p.lns) and p.lns[i0][0] < off + hi:
                    pos, pg, ln = p.lns[i0]
                    out.append(html.escape(s[cut:pos - off], quote=False))
                    out.append(f"\x01{pg},{ln}\x01")   # 同 tc：暫以記號代替，避免空標籤清除
                    cut = pos - off
                    i0 += 1
            out.append(html.escape(s[cut:hi], quote=False))
    out.extend(f"</{t}>" for _, t, _ in reversed(stack)) if started else None
    h = "".join(out)
    h = re.sub(r"<(\w+)(?: [^>]*)?>\s*</\1>", "", h)  # 去除空標籤
    h = re.sub(r"\x00(\d+)\x00", r'<span class="tc" data-t="\1"></span>', h)
    h = re.sub(r"\x01(\d+),(\d+)\x01", r'<span class="lm" data-p="\1" data-l="\2"></span>', h)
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
            parts = re.split(r"…+|⋯+|\.{3,}", quote)
            return (int(m.group(1)), int(m.group(2) or m.group(1)), parts[0].strip(), parts[-1].strip(" 。")), v
    return None, None


def front_text(front):
    return "；".join(f"{f['title']}：{f['value']}" for f in front or [] if f.get("title") in ("廣論段落", "手抄頁/行", "音檔", "科判"))


SECTIONS = {
    "daoqian": {
        "base": [("B000026", [1, 2, 3])], "end": "第二正取心要分三",
        "fazun": None,
        "hezhu": ("B000029", [2, 3, 4, 5, 6]),
        "lectures": [("B000027", "jiangji"), ("B000028", "fengshan"), ("B000035", "ghmy")],
    },
    # 三士道（ADR 0044）：講記只用手抄稿（廣海明月目前只出到皈敬頌至道前基礎的 P.15）；
    # 合註月光藏只出到下士道。near_page：整段引文對不到時（標點、異體字或頁行寫法不一），
    # 改以起句或末句在所標頁碼附近比對。
    "xiashi": {
        "base": [("B000026", [3, 4, 5])], "end": None,
        "fazun": None,
        "hezhu": ("B000029", [7, 8, 9, 10, 11, 12]),
        "lectures": [("B000027", "jiangji"), ("B000028", "fengshan")], "near_page": True,
    },
    "zhongshi": {
        "base": [("B000026", [6, 7])], "end": None,
        "fazun": None, "hezhu": None,
        "lectures": [("B000027", "jiangji"), ("B000028", "fengshan")], "near_page": True,
    },
    "shangshi": {
        "base": [("B000026", [8, 9, 10, 11, 12, 13])], "end": None,
        "fazun": None, "hezhu": None,
        "lectures": [("B000027", "jiangji")], "near_page": True,
    },
    # 附錄：福智版廣論 P.561–585 是《菩提道次第略論》止觀章（法尊略譯，月光藏 B000067 卷 10；ADR 0071）。
    # 原文沒有頁碼標記：pagemin 只收南普陀手抄稿中標頁 ≥561 的講次；pagecal 以這些講次的頁行定點內插頁碼。
    "fulu": {
        "base": [("B000067", [10])], "end": None,
        "fazun": None, "hezhu": None,
        "lectures": [("B000027", "jiangji")], "pagemin": 561, "pagecal": True,
    },
    "zhiguan": {
        "base": [("B000083", [2, 3, 4]), ("B000364", [2, 3, 4])], "end": "出版後記",
        # 校訂本只到卷十九 P.452 第 3 行：之後（P.452–560）接法尊原譯（ADR 0064），從 tail 的起句處接上
        "tail": (("B000026", list(range(19, 25))), "第二破所破太狹"),
        "fazun": ("B000026", list(range(14, 25))),
        "hezhu": ("B000029", [27, 28, 29, 30]),
        "lectures": [("B000027", "jiangji"), ("B000036", "zhenru"), ("B000211", "zhenru")],
    },
}
SERIAL = {"ghmy", "zhenru", "fengshan"}   # 依講次順序連續的系列：未標段落者依前一講歸段
# 站主指定的歸段（內容一開口就進入下一個科判，但講次前面沒有標段落，依前一講次會放錯）：(作品, 卷) → 科判節點
PLACE_OVERRIDE = {
    ("B000027", 0): "0",   # 南普陀 卷0「前言」（出版說明，只有文字、沒有音檔）：放在第一段開頭（Graham 2026-12-07）
    ("B000027", 1): "0",   # 南普陀 001A「菩提道次第廣論簡介～宗喀巴大師簡介」：沒有原文可對，放在全書開頭第一段，可讀可播
    ("B000027", 2): "0",   # 南普陀 001B「宗喀巴大師簡介」：同上
    ("B000027", 303): "F1.4",   # 南普陀 152A：標「P581-LL7 ~ P581-LL」（頁行寫法不全）、前半是附錄止觀章的雙運，之後接讀廣論 P342–343
    ("B000211", 50): "Z6.2.1.3.2.1.2.1.1",   # 止觀初探 0050：從「説其所欲」開始，不是「必須善明所破之因相」
    ("B000211", 88): "Z6.2.1.3.2.1.2.1.2.1.3",   # 止觀初探 0088（425頁倒數第6行）：只在「諸中觀師如何答彼」；起句「明顯句論」太短，誤配到前面兩段
}


def vols_of(spec):
    out = []
    for work, vols in spec:
        out += [(work, v, load(work, str(v))) for v in vols]
    return out


def src_info(vols, label):
    work = vols[0][0]
    info = load(work, "work")
    ws = sorted(set(w for w, _, _ in vols))
    return {"title": "、".join(load(w, "work")["title"] for w in ws), "work": "、".join(ws),
            "volume": label, "version": "、".join(str(load(w, "work").get("version")) for w in ws),
            "timestamp": max(v.get("timestamp") or "" for _, _, v in vols),
            "url": READER.format(work, vols[0][1])}


class Aligner:
    """以序列比對把來源文字位置對應到目標文字位置。"""

    def __init__(self, src_text, dst_text, dst_map=None):
        self.sa, self.ak = squeeze(src_text)
        self.sb, self.bk = squeeze(dst_text)
        self.dst_map = dst_map
        self.blocks = difflib.SequenceMatcher(None, self.sa, self.sb, autojunk=False).get_matching_blocks()

    def map(self, off):
        import bisect
        ia = bisect.bisect_left(self.ak, off)
        ib = None
        for bl in self.blocks:
            if bl.size and bl.a <= ia < bl.a + bl.size:
                ib = bl.b + (ia - bl.a)
                break
            if bl.a > ia:
                ib = bl.b
                break
        if ib is None or ib >= len(self.bk):
            return None
        r = self.bk[ib]
        if self.dst_map is None:
            return r
        return self.dst_map[r - 1] + 1 if r > 0 else 0


def quote_ranges(front):
    """front 中各「…段落」：傳回 [(kind, p0, q0, q1)]；kind = 'jiaoding'（校訂本）或 'fazun'（福智版廣論）。"""
    out = []
    for f in front or []:
        t, v = f.get("title") or "", f.get("value") or ""
        if ("段落" not in t and t != "廣論") or "手抄" in t or "入門" in t:   # B000028 卷 31 欄名只寫「廣論」
            continue
        m = re.match(r"\s*P(\d+)-?L+\d+(?:\s*~\s*P(\d+)-?L+\d+)?\s*(.*)", v)   # B000028 卷 60 寫成「P173LL3」（缺 -）
        if not m:
            continue
        parts = re.split(r"…+|⋯+|\.{3,}", m.group(3))
        kind = "jiaoding" if "校訂本" in t else "fazun"
        out.append((kind, int(m.group(1)), parts[0].strip(), parts[-1].strip(" 。，")))
    return out


def find_quote(text, q0, q1, start=0):
    i = find_phrase(text, q0, start) if q0 else -1
    while i >= 0:
        j = find_phrase(text, q1, i) if q1 else i
        if j >= 0 and j - i < 6000:
            return i, j
        i = find_phrase(text, q0, i + 1)
    return None


def find_near(text, q0, q1, lo):
    """只用起句（或末句）的前後八個字，限所標頁碼附近。"""
    q0 = re.sub(r"^[~～\s]*P\d+-?L+\d*\s*", "", q0)
    for part in (squeeze(q0)[0][:8], squeeze(q1)[0][-8:]):
        if len(part) < 4:
            continue
        i = find_phrase(text, part, max(0, lo - 400))
        if 0 <= i < lo + 2500:
            return i, i
    return None


def build_section(key, sec, nodes, report):
    cfg = SECTIONS[key]
    base_vols = vols_of(cfg["base"])
    base = flatten([v["body"] for _, _, v in base_vols])
    tail_off = None
    if cfg.get("tail"):
        tail_vols = vols_of([cfg["tail"][0]])
        tail = flatten([v["body"] for _, _, v in tail_vols])
        tcut = tail.full.find(cfg["tail"][1])
        assert tcut >= 0, "tail 起句找不到"
        tail_off = append_tail(base, tail, tcut)
    if cfg["base"][0][0] == "B000026":   # 福智版每行起點（ADR 0064）：只有以法尊原譯為本的篇章直接掛
        attach_lines(base, cfg["base"][0][1])
    segs = [n for n in nodes if n.get("segment")]
    # 只有第一部有頁碼標記（毗缽舍那校訂本無頁碼）
    anchored_end = len(flatten([v["body"] for w, _, v in base_vols if w == cfg["base"][0][0]]).full)
    # 起點
    starts, cur = {}, 0
    for n in nodes:
        if n.get("outOfScope"):
            continue
        if n.get("startPhrase") is None:
            starts[n["id"]] = 0
            continue
        i = find_phrase(base.full, n["startPhrase"], cur)
        if i < 0:
            report["missing"].append((key, n["id"], n["startPhrase"]))
            i = cur
        # 把「第二、」「三、」等序號一併劃入本段
        m = re.search(r"(第?[一二三四五六七八九十]+、)$", base.full[max(0, i - 5):i])
        if m and i - len(m.group(1)) >= cur:
            i -= len(m.group(1))
        starts[n["id"]] = cur = i
    end_all = find_phrase(base.full, cfg["end"]) if cfg["end"] else len(base.full)
    bounds = sorted(set(starts[s["id"]] for s in segs)) + [end_all]
    seg_range = {s["id"]: (starts[s["id"]], min(x for x in bounds if x > starts[s["id"]])) for s in segs}

    def seg_ids(a, b):
        return [s["id"] for s in segs if seg_range[s["id"]][0] <= b and a < seg_range[s["id"]][1]]

    # 法尊原譯（校訂本篇章才有）
    fz = fz_vols = fz_al = None
    if cfg["fazun"]:
        fz_vols = vols_of([cfg["fazun"]])
        fz = flatten([v["body"] for _, _, v in fz_vols])
        fz_al = Aligner(base.full, fz.full)       # 校訂本 → 法尊
        fz_back = Aligner(fz.full, base.full)     # 法尊 → 校訂本
        attach_lines(fz, cfg["fazun"][1])
        map_lines(fz, fz_back, base)              # 校訂本的行起點由法尊對應過來（有差異處為近似）
        fz.lns, fz.lns_pos = [], []               # 法尊層本身不標行（頁碼 〔P.n〕 已在）
    # 合註
    hz_vols = hz = None
    hz_cut = {}
    if cfg["hezhu"]:
        hz_vols = vols_of([cfg["hezhu"]])
        hz = flatten([v["body"] for _, _, v in hz_vols])
        hz_al = Aligner(base.full, hz.root, hz.root_map)
        for s in segs:
            x = hz_al.map(seg_range[s["id"]][0])
            if x is not None:
                hz_cut[s["id"]] = x
        hz_end = hz_al.map(end_all) if end_all < len(base.full) else None
        hz_end = hz_end or len(hz.full)
        # 合註只涵蓋部分範圍：對不到者（比對落在合註結尾）不顯示
        hz_last_root = len(hz.root)

    # 講記
    lect = {s["id"]: {} for s in segs}
    jiangji_tapes = {}
    jiangji_vn = {}

    def add(lkey, work, vn, v, ids, inferred=False, continuation=False):
        # 優先用 mp3（止觀初探第一個媒體是 YouTube，但同一講也附 mp3，時間點相同；ADR 0065）
        medias = v.get("media") or [{}]
        media = next((m for m in medias if m.get("mediaType") == "audio/mpeg"), medias[0])
        item = {"title": v.get("title"), "range": front_text(v.get("front")),
                "audio": media.get("src"), "duration": media.get("duration"),
                "html": clean_lecture(v["body"]),
                "source": source(work, vn, v, load(work, "work"))}
        if inferred:
            item["range"] = ("（未標段落，依前一講次歸入本段）" + (item["range"] or "")).strip()
        if continuation:
            item["range"] = ("（接續上一面：開頭是前一講最後一段講解的後半）" + (item["range"] or "")).strip()
        for sid in ids:
            lect[sid].setdefault(lkey, []).append(item)

    base_sq = squeeze(base.full)
    for work, lkey in cfg["lectures"]:
        d = os.path.join(RAW, work)
        vols = sorted(int(f[:-5]) for f in os.listdir(d) if f[:-5].isdigit())
        # 鳳山寺版橫跨三個篇章：只有第一個篇章（道前基礎）以第一段承接卷首的前言，其他篇章不預設
        last = [segs[0]["id"]] if lkey in SERIAL and (lkey != "fengshan" or key == "daoqian") else None
        unm = 0
        prev_end = 0   # 附錄（pagemin）：上一講對到的原文位置，起句對不到的講次從這裡接到末句
        for vn in vols:
            v = load(work, str(vn))
            ids, outside, foreign = [], False, False
            for kind, p0, q0, q1 in quote_ranges(v.get("front")):
                if cfg.get("pagemin") and p0 < cfg["pagemin"]:   # 附錄只收標頁 ≥561 的講次（與廣論相同的句子很多，不可誤配）
                    continue
                if kind == "jiaoding" or (kind == "fazun" and fz is None):
                    text, guide = base, base
                else:
                    text, guide = fz, fz
                if text is None:
                    continue
                pages = {e[1] for e in guide.ev if e[0] == "page"}
                if pages and p0 not in pages:      # 講的是別篇章的頁碼：不比對，避免短引文誤配
                    foreign = True
                    continue
                lo = next((e[2] for e in guide.ev if e[0] == "page" and e[1] == p0), 0)
                if cfg.get("pagemin"):
                    lo = prev_end   # 附錄篇幅短、頁碼無標記：從上一講對到的位置往後找，避免對到前面相同的詞句
                hit = find_quote(text.full, q0, q1, max(0, lo - 400)) or (find_quote(text.full, q0, q1, 0) if lo else None)
                if not hit and cfg.get("pagemin"):
                    # 講次自己的科判序號與原文不同（如南普陀 143B 的「卯三正行」）：改用末句位置
                    k = find_phrase(text.full, q1)
                    if k >= 0:
                        hit = (min(prev_end, k), k)
                if not hit and pages and cfg.get("near_page"):
                    hit = find_near(text.full, q0, q1, lo)
                if not hit:
                    continue
                i, j = hit
                if cfg.get("pagemin"):
                    prev_end = j
                if text is fz:
                    i, j = fz_back.map(i), fz_back.map(j)
                    if i is None or j is None:
                        continue
                ids = seg_ids(i, j)
                if ids:
                    break
                outside = True
            if not ids and not outside and work == "B000027" and not NO_QUOTE_PLACE.search(front_text(v.get("front")) or ""):
                # 沒有頁行範圍（或範圍對不到）：用引文位置歸段（ADR 0049）
                placed = place_by_quotes(base_sq[0], base_sq[1], clean_lecture(v["body"]))
                if placed:
                    ids = seg_ids(*placed)
                    if ids:
                        report.setdefault("placed_by_quotes", []).append((key, v.get("title"), ids))
            if (work, vn) in PLACE_OVERRIDE and PLACE_OVERRIDE[(work, vn)] in lect:
                ids = [PLACE_OVERRIDE[(work, vn)]]
                outside = False
            if ids:
                add(lkey, work, vn, v, ids)
                last = ids
                if work == "B000027":
                    jiangji_tapes[v.get("title")] = ids
                    jiangji_vn[vn] = ids
            elif outside:
                last = None
                unm += 1
            elif lkey in SERIAL and last and work != "B000027" and not foreign:   # 頁碼在別的篇章：不依前一講歸段
                add(lkey, work, vn, v, last, inferred=True)
            else:
                unm += 1
        report["unmapped"][f"{key}:{work}"] = unm
        if work == "B000027" and not cfg.get("pagemin"):
            add_continuations(work, lkey, vols, jiangji_vn, add, lect)

    # 校訂本篇章：把福智版頁碼寫回科判節點（目錄顯示用）
    if fz is not None:
        for n in nodes:
            if n["id"] in starts:
                x = fz_al.map(starts[n["id"]])
                if x is not None:
                    n["startPage"] = page_at(fz, x)

    # 卷首標題在第一個頁碼標記之前：該段起頁取本篇章第一個頁碼
    if cfg.get("near_page"):
        first_page = next(e[1] for e in base.ev if e[0] == "page")
    else:
        first_page = None

    # 附錄：原文沒有頁碼標記，以講次標的「廣論段落」頁碼（起句在原文的位置）內插
    pg_at = None
    if cfg.get("pagecal"):
        pts = [(0, cfg["pagemin"])]
        for vn in range(0, 400):
            fn = os.path.join(RAW, "B000027", f"{vn}.json")
            if not os.path.exists(fn):
                continue
            for kind, p0, q0, q1 in quote_ranges(load("B000027", str(vn)).get("front")):
                if p0 >= cfg["pagemin"] and q0:
                    i = find_phrase(base.full, q0)
                    if i >= 0:
                        pts.append((i, p0))
        pts.append((len(base.full), 586))   # 最後一頁是 P.585：內插到 586 再取整數部分
        pts.sort()
        mono, hi = [], cfg["pagemin"]
        for x, pgn in pts:   # 頁碼只增不減
            hi = max(hi, pgn)
            mono.append((x, hi))

        def pg_at(off):
            lo_x, lo_p = mono[0]
            for x, pgn in mono:
                if x <= off:
                    lo_x, lo_p = x, pgn
                else:
                    nx, np_ = x, pgn
                    return min(585, int(lo_p + (np_ - lo_p) * (off - lo_x) / max(1, nx - lo_x)))
            return min(585, lo_p)
        for n in nodes:
            if n["id"] in starts:
                n["startPage"] = pg_at(starts[n["id"]])

    os.makedirs(OUT, exist_ok=True)
    base_src = src_info(base_vols, "、".join(str(v) for _, v, _ in base_vols))
    tail_src = src_info(tail_vols, "、".join(str(v) for _, v, _ in tail_vols)) if tail_off is not None else None
    for s in segs:
        a, b = seg_range[s["id"]]
        in_tail = tail_off is not None and a >= tail_off
        d = {"id": s["id"], "section": key, "title": s["title"],
             "startPage": pg_at(a) if pg_at else page_at(base, a) or first_page,
             "endPage": pg_at(b - 1) if pg_at else page_at(base, b - 1),
             "yuanwen": {"html": slice_html(base, a, b), "source": tail_src if in_tail else base_src}}
        if fz is not None:
            fa, fb = fz_al.map(a), fz_al.map(b) if b < len(base.full) else len(fz.full)
            if fa is not None and fb is not None and fb > fa:
                # 接在後面的法尊原譯段落（P.452 起）原文就是法尊原譯，不再重複放一層
                if not in_tail:
                    d["fazun"] = {"html": slice_html(fz, fa, fb), "startPage": page_at(fz, fa),
                                  "source": src_info(fz_vols, f"{fz_vols[0][1]}–{fz_vols[-1][1]}")}
                # 頁碼一律用福智版《廣論》頁碼；校訂本頁碼另存
                if a < anchored_end:
                    d["yuanwen"]["startPage"], d["yuanwen"]["endPage"] = d["startPage"], d["endPage"]
                d["startPage"], d["endPage"] = page_at(fz, fa), page_at(fz, fb - 1)
        if s["id"] in hz_cut:
            ha = hz_cut[s["id"]]
            nxt = [x for x in hz_cut.values() if x > ha] + [hz_end]
            hb = min(nxt)
            if ha < hb and hz.root_map and ha <= hz.root_map[-1]:
                d["hezhu"] = {"html": slice_html(hz, ha, hb),
                              "source": src_info(hz_vols, f"{hz_vols[0][1]}–{hz_vols[-1][1]}")}
        d.update(lect[s["id"]])
        with open(os.path.join(OUT, f"{s['id']}.json"), "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False)
    return len(segs)


def main():
    K = json.load(open(KEPAN, encoding="utf-8"))
    report = {"missing": [], "unmapped": {}}
    total = 0
    for sec in K["sections"]:
        nodes = [n for n, _ in walk(sec["tree"])]
        total += build_section(sec["key"], sec, nodes, report)
    with open(KEPAN, "w", encoding="utf-8") as f:
        json.dump(K, f, ensure_ascii=False, indent=1)
    with open(os.path.join(ROOT, "data", "lamrim", "build_report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=1)
    print(f"{total} 段；缺起句 {len(report['missing'])}；未對齊講次 {report['unmapped']}")


NO_QUOTE_PLACE = re.compile(r"略論|金剛乘|附[一二]|簡介")


def quote_positions(bs, html):
    """一講的引文（blockquote）在原文（已去標點的 bs）裡各自唯一出現的位置。"""
    pos = []
    for q in re.findall(r"<blockquote.*?</blockquote>", html, re.S):
        text = re.sub(r"<[^>]+>", "", q)
        for frag in re.split(r"…+|⋯+", text):
            ns, _ = squeeze(frag)
            if len(ns) < 5:
                continue
            i = bs.find(ns)
            if i >= 0 and bs.find(ns, i + 1) < 0:
                pos.append(i)
            break
    return pos


def place_by_quotes(bs, bk, html):
    """沒有「廣論段落」頁行範圍的講次：用它引用的原文位置決定歸在哪幾段。傳回 (起, 迄) 原文位置或 None。"""
    pos = sorted(quote_positions(bs, html))
    if len(pos) < 3:
        return None
    med = pos[len(pos) // 2]
    pos = [x for x in pos if abs(x - med) < 20000]   # 去掉誤配到很遠處的
    if len(pos) < 3:
        return None
    return bk[pos[0]], bk[pos[-1]]


def head_has_text(html):
    """這一講在第一段引文（blockquote）之前有沒有講解文字：有的話，那是上一講最後一個單位的延續。"""
    i = html.find("<blockquote")
    head = html if i < 0 else html[:i]
    head = re.sub(r"<[^>]+>", "", head)
    return re.search(r"[\u4e00-\u9fff]", head) is not None


def add_continuations(work, lkey, vols, jiangji_vn, add, lect):
    """日常老和尚講記以「讀誦一段原文到下一次讀誦前」為單位（ADR 0049）：
    單位可能跨到下一面錄音帶。段落最後一講的下一講若開頭有講解（在第一段引文之前），
    就把它也歸入本段，讓播放與標亮能完整接續。"""
    vset = set(vols)
    per_seg = {}
    for vn, ids in jiangji_vn.items():
        for sid in ids:
            per_seg.setdefault(sid, set()).add(vn)
    for sid, vns in per_seg.items():
        for vn in sorted(vns):
            nxt = vn + 1
            # 下一講沒有任何引文（整講都是前一個單位的延續）時，再往後接
            while nxt not in vns and nxt in vset:
                v = load(work, str(nxt))
                html = clean_lecture(v["body"])
                if not head_has_text(html):
                    break
                add(lkey, work, nxt, v, [sid], continuation=True)
                if "<blockquote" in html:
                    break
                nxt += 1
        items = lect[sid].get(lkey)
        if items:
            items.sort(key=lambda it: (it["title"] != "前言", it["title"] or ""))   # 卷0「前言」排最前


def clean_lecture(body):
    p = flatten([body])
    h = slice_html(p, 0, len(p.full))
    h = re.sub(r'<h2 class="title2">.*?</h2>', "", h)
    return h


if __name__ == "__main__":
    main()
    from fix_jinchu_boundaries import repair
    changes = repair(os.path.join(ROOT, "data", "lamrim"))
    print(f"已將 {len(changes)} 段今初前的科判引導段移入本段")
