"""從福智版《廣論》原文 PDF 的排版取出「每頁每行的起點」，輸出 data/lamrim/pagelines.json（ADR 0064）。

為什麼這樣做：PDF 內嵌字型沒有 ToUnicode，直接抽字是亂碼。但每一行（直排的一欄）的位置與字數是可靠的，
文字則與月光藏 B000026（法尊原譯）序列比對，就能知道每一行從原文的哪一個字開始。

流程：
  1. pdftotext -bbox-layout 取每頁每個文字區塊的座標（poppler；需另行安裝）。
  2. 用 decode_map.json（字型碼 → 字，由 PDF 與月光藏文字比對學得，約 1,300 個碼）把區塊文字還原。
  3. 依 x 座標把區塊歸成「行」（行距約 24.5pt；標點是另外的小區塊；底部孤立的單字記號略過）。
  4. 每頁的行與 B000026 全書漢字序（H）比對，得到每行起點 h；附起頭六字供 build_segments.py 驗證。

用法：python tools/pdf_pagelines/build_pagelines.py lamrim-yuanwen-tc.pdf
需要先有 data/amec/raw/B000026（tools/fetch_amec.py）。PDF 頁序 ＝ 書頁 + 21。
PDF 取自福智文化公開網站（《菩提道次第廣論》原文），不放進本專案；本專案只保存由它算出的行位置。
"""
import bisect, difflib, html, json, os, re, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import build_segments as B  # noqa: E402

PUN = "‧。，、「」『』：；？！（）﹙﹚《》〈〉"
PUN_RE = re.compile(r"[" + PUN + r"\s]")
OFFSET = 21


def han_stream():
    bodies = [B.load("B000026", str(v))["body"] for v in range(1, 25)]
    fl = B.flatten(bodies)
    pos = [i for i, c in enumerate(fl.full) if B.HAN.match(c)]
    H = "".join(fl.full[i] for i in pos)
    pages = []
    for e in fl.ev:
        if e[0] == "page":
            pages.append((e[1], bisect.bisect_left(pos, e[2])))
    return H, pages


def read_rows(pdf):
    M = json.load(open(os.path.join(HERE, "decode_map.json"), encoding="utf-8"))
    with tempfile.TemporaryDirectory() as td:
        out = os.path.join(td, "bbox.html")
        subprocess.run(["pdftotext", "-bbox-layout", pdf, out], check=True)
        s = open(out, encoding="utf-8").read()
    pages = re.findall(r'<page width="[\d.]+" height="[\d.]+">(.*?)</page>', s, re.S)

    def dec(t):
        t = html.unescape(t)
        return "".join(M.get(c, "?") if ord(c) > 127 else c for c in t)

    result = []
    for pg in pages:
        L = []
        for m in re.finditer(r'<line xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</line>', pg, re.S):
            x0, y0, x1, y1 = map(float, m.groups()[:4])
            words = re.findall(r"<word[^>]*>(.*?)</word>", m.group(5), re.S)
            L.append((x0, y0, x1, y1, dec("".join(words))))
        body = [l for l in L if (l[2] - l[0]) >= 12.5 and (l[3] - l[1]) >= 12 and 50 < (l[0] + l[2]) / 2 < 385
                and len(PUN_RE.sub("", l[4])) >= 1]
        body.sort(key=lambda l: -(l[0] + l[2]) / 2)
        rows = []
        for l in body:
            xc = (l[0] + l[2]) / 2
            if rows and abs(rows[-1]["x"] - xc) < 9:
                rows[-1]["parts"].append(l)
            else:
                rows.append({"x": xc, "parts": [l]})
        for r in rows:
            r["parts"].sort(key=lambda l: l[1])
            r["text"] = "".join(l[4] for l in r["parts"])
            r["y0"] = min(l[1] for l in r["parts"])
        # 版面底部孤立的一兩個記號（不是文字行）
        rows = [r for r in rows if not (len(PUN_RE.sub("", r["text"])) <= 2 and r["y0"] > 300)]
        result.append(rows)
    return result


def map_rows(rows, H, pages):
    pstart = [p[1] for p in pages]
    res, cursor = [], 0
    for rws in rows:
        if not rws:
            res.append(None)
            continue
        tp = "".join(PUN_RE.sub("", r["text"]) for r in rws)
        pos = None
        for k in range(0, max(1, len(tp) - 9), 5):
            w = tp[k:k + 9]
            if "?" in w or len(w) < 9:
                continue
            lo = max(0, cursor - 300)
            hi = cursor + 3000 if cursor else len(H)
            j = H.find(w, lo, hi)
            if j >= 0 and H.find(w, j + 1, hi) < 0:
                pos = j - k
                break
        if pos is None:
            res.append(None)
            continue
        win0 = max(0, pos - 60)
        win = H[win0:pos + len(tp) + 80]
        sm = difflib.SequenceMatcher(None, tp, win, autojunk=False)
        blocks = [b for b in sm.get_matching_blocks() if b.size >= 2]

        def mapidx(i):
            for b in blocks:
                if b.a <= i < b.a + b.size:
                    return win0 + b.b + (i - b.a)
            prev = [b for b in blocks if b.a + b.size <= i]
            nxt = [b for b in blocks if b.a > i]
            if prev and nxt:
                p, n = prev[-1], nxt[0]
                return win0 + p.b + p.size + int((i - (p.a + p.size)) * ((n.b - (p.b + p.size)) / max(1, (n.a - (p.a + p.size)))))
            if prev:
                p = prev[-1]
                return win0 + p.b + p.size + (i - (p.a + p.size))
            n = nxt[0]
            return win0 + n.b - (n.a - i)

        starts, acc = [], 0
        for r in rws:
            t = PUN_RE.sub("", r["text"])
            starts.append(mapidx(acc))
            acc += len(t)
        res.append(starts)
        cursor = starts[-1] + len(rws[-1]["text"])
    return res


def main():
    pdf = sys.argv[1]
    out = os.path.join(ROOT, "data", "lamrim", "pagelines.json")
    H, pages = han_stream()
    res = map_rows(read_rows(pdf), H, pages)
    pl = {}
    for book in range(2, 561):   # P.1 版面特殊（書名與頂端題字，共 9 行），沿用 ADR 0045 的估算
        st = res[book + OFFSET] if book + OFFSET < len(res) else None
        if st:
            pl[str(book)] = [[h, H[h:h + 6]] for h in st]
    doc = {"source": "福智版《廣論》原文 PDF（福智文化出版社公開網站）的排版位置，與月光藏法尊原譯對齊",
           "unit": "h = 全書漢字序（月光藏 B000026 卷一至卷二十四依序串接，只算漢字）；每頁依序為各行起點 [h, 起頭六字]（第 k 個為第 k 行）",
           "pages": pl}
    json.dump(doc, open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(len(pl), "頁；沒有行資料的頁：", [p for p in range(2, 561) if str(p) not in pl])


if __name__ == "__main__":
    main()
