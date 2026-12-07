"""附錄「菩提道次第略論・止觀章」（福智版廣論 P.561–585）的科判 → data/lamrim/kepan.json 的 fulu 篇章。

原文：月光藏 B000067《菩提道次第略論》第 10 卷〈附錄：卷六 止觀章〉（法尊略譯）。
科判：原文裡 11 處 scripture-outline 標出「分幾、初／二」與各節標題；沒有標記的後續節（如「巳二此處所緣」）
以段首文字定位。段取最細一層（ADR 0071）。用法：python tools/kepan_fulu.py（需要 data/amec/raw/B000067）。
"""
import json, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_segments as bs

# (id, 標題, 起句（None＝篇章開頭）, 子節點 / True＝段)
TREE = [
    ("F1", "別於後二度修學法", None, [
        ("F1.1", "止觀自性", None, True),
        ("F1.2", "學止法", "丑二學止法分二", [
            ("F1.2.1", "修止法", "丑二學止法分二", [
                ("F1.2.1.1", "加行", "丑二學止法分二", True),
                ("F1.2.1.2", "正行", "卯二正行分二", [
                    ("F1.2.1.2.1", "明住心之所緣", "卯二正行分二", [
                        ("F1.2.1.2.1.1", "總明所緣", "卯二正行分二", True),
                        ("F1.2.1.2.1.2", "此處所緣", "巳二此處所緣三摩地王經云", True),
                    ]),
                    ("F1.2.1.2.2", "明如何修住心", "辰二明如何修住心辨中邊論云", True),
                ]),
            ]),
            ("F1.2.2", "修止量", "寅二修止量第九住心", True),
        ]),
        ("F1.3", "學觀法", "丑三學觀法分二", [
            ("F1.3.1", "總明觀資糧", "丑三學觀法分二", True),
            ("F1.3.2", "別明決擇見", "寅二別明決擇見分二", [
                ("F1.3.2.1", "明染汙無明", "寅二別明決擇見分二", True),
                ("F1.3.2.2", "尋求無我見", "卯二尋求無我見分二", [
                    ("F1.3.2.2.1", "決擇人無我", "卯二尋求無我見分二", True),
                    ("F1.3.2.2.2", "決擇法無我", "辰二決擇法無我分二", [
                        ("F1.3.2.2.2.1", "決擇有為法無自性", "辰二決擇法無我分二", [
                            ("F1.3.2.2.2.1.1", "決擇色法", "辰二決擇法無我分二", True),
                            ("F1.3.2.2.2.1.2", "決擇心法", "午二決擇心法如今日之識", True),
                            ("F1.3.2.2.2.1.3", "決擇不相應行", "午三決擇不相應行例如一年", True),
                        ]),
                        ("F1.3.2.2.2.2", "決擇無為法無自性", "巳二決擇無為法無自性如虛空界", True),
                    ]),
                ]),
            ]),
        ]),
        ("F1.4", "學雙運法", "丑四學雙運法若未先得止觀", True),
    ]),
    ("F2", "別於金剛乘修學之法", "辛二別於金剛乘修學之法者如是於諸顯密共道", True),
]


def build(items, level, base_full, cur):
    out = []
    for nid, title, phrase, rest in items:
        if phrase is None:
            off = 0
        else:
            off = bs.find_phrase(base_full, phrase, cur)
            assert off >= 0, f"{nid} 起句找不到：{phrase}"
        cur = max(cur, off)
        n = {"id": nid, "title": title, "level": level, "startOffset": off, "startPhrase": phrase}
        if rest is True:
            n["segment"] = True
        else:
            n["children"], cur = build(rest, level + 1, base_full, cur)
        out.append(n)
    return out, cur


def main():
    v = bs.load("B000067", "10")
    base = bs.flatten([v["body"]])
    tree, _ = build(TREE, 1, base.full, 0)
    sec = {"key": "fulu", "title": "附錄：略論止觀章（P.561–585）",
           "textBase": {"work": "B000067", "volumes": [10], "version": v.get("version"),
                        "note": "福智版廣論附錄《菩提道次第略論》止觀章（法尊略譯）；startOffset 為第 10 卷 body 純文字的字元位置；"
                                "原文無頁碼標記，startPage 由手抄稿（南普陀）標的廣論段落頁行內插（ADR 0071）。"},
           "tree": tree}
    K = json.load(open(bs.KEPAN, encoding="utf-8"))
    K["sections"] = [s for s in K["sections"] if s["key"] != "fulu"] + [sec]
    with open(bs.KEPAN, "w", encoding="utf-8") as f:
        json.dump(K, f, ensure_ascii=False, indent=1)
    n = sum(1 for x, _ in bs.walk(tree) if x.get("segment"))
    print(f"fulu：{n} 段")


if __name__ == "__main__":
    main()
