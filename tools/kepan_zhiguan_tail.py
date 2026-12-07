"""止觀章科判樹的後半（ADR 0064）：毗缽舍那「遮破太狹」之後至全書結尾（P.452–560）。

依《菩提道次第引導科判》（月光藏 B000158 v1.0.1）【表六】轉錄到「立自宗・略攝修要」，其後依廣論原文提示：
  第二觀之差別／第三修觀之法／第四修觀成就之量／第三止觀雙運法 → Z6.2.2、Z6.2.3、Z6.2.4、Z6.3；
  章末「今當略說道之總義」「第二特學金剛乘法」、結頌、造論緣起與譯跋 → Z7–Z10（引導科判未列，科判名為擬定，節點加 note）。
起句（startPhrase）取自法尊原譯本文（月光藏 B000026 卷十九至二十四）；父節點的起句＝第一個子節點的起句。
可重複執行：以結構取代 data/lamrim/kepan.json 止觀篇章中原有的 outOfScope 節點。

用法：python tools/kepan_zhiguan_tail.py
"""
import json, os

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
KEPAN = os.path.join(ROOT, "data", "lamrim", "kepan.json")

# (標題, 起句或 None＝同第一個子節點, [子節點])；沒有子節點者為「段」
Z622 = ("明所破義遮破太狹", "第二破所破太狹", [])
Z6213 = [
    ("正明所破義", "菩提道次第廣論卷二十第三明自宗所破", []),
    ("於諸所破加不加此之理", "第二於餘所破加不加之理", []),
    ("釋於所破應不應加勝義簡別", "第三釋於所破應不應加勝義簡別", []),
]
Z6222 = [
    ("明應成自續之義", None, [
        ("破除他宗", None, [
            ("出計", "破所破時應成自續以誰而破分二", []),
            ("破執", "第二破執分四", [
                ("破第一家", None, []), ("破第二家", "破第二家觀真實時", []),
                ("破第三家", "破第三家說中觀師", []), ("破第四家", "破第四家此於名言", []),
            ]),
        ]),
        ("安立自宗", None, [
            ("正破自續", "第二安立自宗述應成派", [
                ("顯示所依有法不成立之宗過", None, [
                    ("出計", None, []),
                    ("破執", "第二破執分二", [("義不應理", None, []), ("喻不相同", "第二喻不相同", [])]),
                ]),
                ("此過顯示因亦不成", "第二由此過顯因亦不成", []),
            ]),
            ("自不同破之理", "第二自不同過", []),
        ]),
    ]),
    ("相續發起正見當隨誰行", "第二身生正見當隨誰行", []),
]
Z6223 = [
    ("決擇補特伽羅無我", None, [
        ("正決擇我無自性", None, [
            ("立喻", None, [
                ("顯車無性而為假有", "菩提道次第廣論卷二十二第三依此能破", []),
                ("於彼斷諍", "第二於彼斷諍諸實事師", []),
                ("由名差別皆得成立之理", "第三由名差別皆得成立", []),
                ("依此速得正見勝利", "第四依此速得正見勝利", []),
            ]),
            ("合義", "第二合義分二", [
                ("合無自性義", None, [
                    ("破我與蘊性一品", None, []), ("破我與蘊性異品", "第二破異品", []),
                    ("由此亦能破諸餘品", "第三由此亦能破諸餘品", []),
                    ("依彼顯現補特伽羅猶如幻化之理", "第四依彼能見補特伽羅猶如幻化", []),
                ]),
                ("由名差別成立之理而結合義", "第二合由名差別成就義", []),
            ]),
        ]),
        ("顯由此成我所亦無自性", "第二顯示由此亦破我所", []),
        ("此諸正理於餘例明之理", "第三此諸正理於餘例明", []),
    ]),
    ("決擇法無我", "菩提道次第廣論卷二十三第二決擇法無我", []),
    ("修習此見斷障之理", "第三修習此見斷障之理", []),
]
Z623 = [
    ("破他宗", None, [
        ("破第一宗", "第三修觀之法分二", []), ("破第二宗", "破第二宗者", []),
        ("破第三宗", "破第三宗者", []), ("破第四宗", "破第四宗者", []),
    ]),
    ("立自宗", "菩提道次第廣論卷二十四第二自宗", [
        ("雙修止觀之理", None, []), ("於彼斷諍", "第二斷諍若作是念", []), ("略攝修要", "第三略攝修要", []),
    ]),
]
NOTE = "科判名依廣論原文提示擬定（引導科判未列），待校對"
EXTRA = [  # 章末（Z6 之後的頂層節點）
    ("略說道之總義", "今當略說道之總義", []),
    ("特學金剛乘法", "第二特學金剛乘法", []),
    ("結頌", "能觀無央佛語目", []),
    ("造論緣起與譯跋", "總攝一切佛語扼要龍猛無著二師道軌", []),
]


def build(spec, nid, level, out_notes=False, inherit=None):
    title, phrase, kids = spec
    phrase = phrase or inherit
    node = {"id": nid, "title": title, "level": level}
    if kids:
        node["children"] = []
        for i, k in enumerate(kids, 1):
            c = build(k, f"{nid}.{i}", level + 1, out_notes, phrase if i == 1 else None)
            phrase = phrase or c["startPhrase"]
            node["children"].append(c)
    else:
        node["segment"] = True
    assert phrase, nid
    node["startPhrase"] = phrase
    if out_notes:
        node["note"] = NOTE
    return node


def walk(ns):
    for n in ns:
        yield n
        yield from walk(n.get("children", []))


def main():
    K = json.load(open(KEPAN, encoding="utf-8"))
    sec = next(s for s in K["sections"] if s["key"] == "zhiguan")
    nodes = {n["id"]: n for n in walk(sec["tree"])}

    def replace(old_id, new):
        """用 new 取代樹中 id＝old_id 的節點。"""
        for n in walk(sec["tree"]):
            kids = n.get("children", [])
            for i, k in enumerate(kids):
                if k["id"] == old_id:
                    kids[i] = new
                    return
        raise KeyError(old_id)

    # 引導科判目錄（福智版）把「顯所設難皆非能破，分四」的標題算在 P.427：第一個子節點與父節點同起句
    nodes["Z6.2.1.3.2.1.2.1.2.2.1"]["startPhrase"] = nodes["Z6.2.1.3.2.1.2.1.2.2"]["startPhrase"]
    p = "Z6.2.1.3.2.1"
    for old in (f"{p}.2.2",):
        replace(old, build(Z622, old, 8))
    replace(f"{p}.3", build(("自派辨識所破", None, Z6213), f"{p}.3", 7))
    q = "Z6.2.1.3.2"
    replace(f"{q}.2", build(("破所破時應成自續以誰而破", None, Z6222), f"{q}.2", 6))
    replace(f"{q}.3", build(("依其作用於相續中生見之法", None, Z6223), f"{q}.3", 6))
    replace("Z6.2.2", build(("毗缽舍那所有差別", "第二觀之差別", []), "Z6.2.2", 3))
    replace("Z6.2.3", build(("修習毗缽舍那之法", None, Z623), "Z6.2.3", 3))
    replace("Z6.2.4", build(("由修習故毗缽舍那成就之量", "第四修觀成就之量", []), "Z6.2.4", 3))
    replace("Z6.3", build(("彼二雙運之法", "第三止觀雙運法", []), "Z6.3", 2))
    tree = [n for n in sec["tree"] if not n["id"].startswith(("Z7", "Z8", "Z9", "Z10")) or False]
    sec["tree"] = [n for n in tree if n["id"] not in ("Z7", "Z8", "Z9", "Z10")]
    for i, spec in enumerate(EXTRA, 7):
        sec["tree"].append(build(spec, f"Z{i}", 1, out_notes=True))
    sec["title"] = "止觀（奢摩他・毗缽舍那）"
    sec["textBase"] = {
        "works": [["B000083", [2, 3, 4]], ["B000364", [2, 3, 4]], ["B000026", [19, 20, 21, 22, 23, 24]]],
        "note": "startOffset 為兩部校訂本 body 純文字串接後的字元位置；校訂本只到卷十九 P.452 第 3 行，之後（P.452–560）改接法尊原譯卷十九至二十四（ADR 0064）。",
    }
    json.dump(K, open(KEPAN, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    segs = [n for n in walk(sec["tree"]) if n.get("segment")]
    print("止觀節點", sum(1 for _ in walk(sec["tree"])), "段", len(segs))


if __name__ == "__main__":
    main()
