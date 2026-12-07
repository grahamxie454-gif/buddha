"""從大慈恩月光藏（https://amec.amrtf.org）下載廣論相關著作的原始 JSON。

用法：python tools/fetch_amec.py [--delay 0.5]
輸出：data/amec/raw/{WORK}/work.json、toc.json、{VOLUME}.json
已下載且版本相同的卷會略過。只用 Python 標準函式庫。

資料依月光藏〈智慧財產權聲明〉（https://amec.amrtf.org/copyright）非營利使用，不改內容。
"""
import argparse, json, os, sys, time, urllib.request

CDN = "https://cdn.amec.amrtf.org"
# 目前需要的範圍；None 表示全部卷
WORKS = {
    "B000026": list(range(1, 25)),  # 廣論 卷一至卷二十四（道前基礎、三士道、止觀至全書結尾 P.560）
    "B000029": list(range(1, 13)) + [27, 28, 29, 30],  # 四家合註：道前基礎、下士道起、奢摩他
    "B000027": None,               # 廣論手抄稿（南普陀版）日常老和尚
    "B000028": None,               # 廣論手抄稿（鳳山寺版）日常老和尚重講，卷 0–72，到 P.202（ADR 0067）
    "B000035": None,               # 廣海明月
    "B000158": [1],                # 菩提道次第引導科判
    "B000083": None,               # 廣論・奢摩他（校訂本）
    "B000364": None,               # 廣論・毗缽舍那（校訂本）
    "B000036": None,               # 廣論止觀初探・奢摩他（真如老師）
    "B000211": None,               # 廣論止觀初探・毗缽舍那（真如老師）
    "B000007": None,               # 四家合註入門（哈爾瓦仁波切講記）
}
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "amec", "raw")

def get(url, tries=4):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "lamrim-study-site/1.0"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:
            if i == tries - 1:
                raise
            print(f"  重試 {url}: {e}", file=sys.stderr)
            time.sleep(2 ** i)

def save(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--delay", type=float, default=0.5)
    ap.add_argument("--works", nargs="*", default=list(WORKS))
    a = ap.parse_args()
    total = 0
    for work in a.works:
        d = os.path.join(ROOT, work)
        info = get(f"{CDN}/work/{work}"); save(os.path.join(d, "work.json"), info)
        save(os.path.join(d, "toc.json"), get(f"{CDN}/toc/{work}"))
        vols = WORKS.get(work) or info["volumeList"]
        print(f"{work} {info['title']}：{len(vols)} 卷")
        for v in vols:
            p = os.path.join(d, f"{v}.json")
            if os.path.exists(p):
                continue
            save(p, get(f"{CDN}/volume/{work}/{v}"))
            total += 1
            if total % 25 == 0:
                print(f"  已下載 {total} 卷")
            time.sleep(a.delay)
    print(f"完成，新下載 {total} 卷")

if __name__ == "__main__":
    main()
