"""景氣指標（每月）：國發會景氣對策信號與領先／同時指標、台灣採購經理人指數（PMI／NMI）、經濟部外銷訂單。

來源都是政府資料開放平臺（data.gov.tw）登錄的官方檔案；國發會的下載網址每月可能換，所以每次先查資料集取得最新網址：
  - 6099 景氣指標及燈號（國發會，ZIP 內含「景氣指標與燈號.csv」）
  - 6100 臺灣採購經理人指數（國發會，CSV：Date, PMI, NMI）
  - 6845 外銷訂單（經濟部統計處，CSV：外銷訂單金額，百萬美元）
  - 6024 貨幣總計數（中央銀行，EF15M01 日平均數月資料：M1B、M2 原始值與年增率）
  - 6025 外匯存底（中央銀行，WebF3：每月底外匯存底，十億美元）
輸出 data/macro.json（近 MONTHS 個月）。
"""
import csv
import re
import io
import json
import urllib.parse
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "macro.json"
MONTHS = 36
LIGHTS = [(38, "紅"), (32, "黃紅"), (23, "綠"), (17, "黃藍"), (0, "藍")]   # 國發會對策信號分數區間


def dataset_url(get_json, ds):
    j = get_json(f"https://data.gov.tw/api/v2/rest/dataset/{ds}")
    dist = ((j or {}).get("result") or {}).get("distribution") or []
    if not dist or not dist[0].get("resourceDownloadUrl"):
        raise RuntimeError(f"政府資料開放平臺資料集 {ds} 沒有下載網址")
    return dist[0]["resourceDownloadUrl"]


def quote_url(u):
    """央行的檔案路徑有中文（…/經研處/EF15M01.csv），urllib 需要先編碼"""
    p = urllib.parse.urlsplit(u)
    return urllib.parse.urlunsplit(p._replace(path=urllib.parse.quote(urllib.parse.unquote(p.path))))


def rows(text):
    return list(csv.DictReader(io.StringIO(text.lstrip("﻿"))))


def fnum(s):
    try:
        return float(str(s).replace(",", "").strip())
    except ValueError:
        return None


def ym(s):
    s = str(s).strip()
    if len(s) == 5:           # 民國 11510
        return f"{int(s[:3]) + 1911}-{s[3:]}"
    return f"{s[:4]}-{s[4:6]}"


def signal(get_bytes, get_json):
    z = zipfile.ZipFile(io.BytesIO(get_bytes(dataset_url(get_json, 6099))))
    for i in z.infolist():
        name = i.filename if i.flag_bits & 0x800 else i.filename.encode("cp437").decode("big5", "replace")
        if name.split("/")[-1] == "景氣指標與燈號.csv":   # 不要選到 schema-景氣指標與燈號.csv
            data = rows(z.read(i).decode("utf-8-sig"))
            break
    else:
        raise RuntimeError("國發會景氣指標 ZIP 裡找不到「景氣指標與燈號.csv」")
    out = []
    for r in data:
        score = fnum(r.get("景氣對策信號綜合分數"))
        if score is None:
            continue
        out.append({"ym": ym(r["Date"]), "score": int(score), "light": (r.get("景氣對策信號") or "").strip(),
                    "lead": fnum(r.get("領先指標不含趨勢指數")), "coin": fnum(r.get("同時指標不含趨勢指數")),
                    "lag": fnum(r.get("落後指標不含趨勢指數"))})
    if len(out) < 24:
        raise RuntimeError(f"景氣對策信號只有 {len(out)} 個月")
    for r in out:
        if not r["light"]:
            r["light"] = next(n for lo, n in LIGHTS if r["score"] >= lo)
    return out[-MONTHS:]


def pmi(get_text, get_json):
    out = []
    for r in rows(get_text(dataset_url(get_json, 6100))):
        p = fnum(r.get("PMI"))
        if p is not None:
            out.append({"ym": ym(r["Date"]), "pmi": p, "nmi": fnum(r.get("NMI"))})
    if len(out) < 24:
        raise RuntimeError(f"PMI 只有 {len(out)} 個月")
    return out[-MONTHS:]


def orders(get_text):
    by = {}
    for r in rows(get_text("https://service.moea.gov.tw/EE520/opendata/b.csv")):
        if r.get("統計項目", "").strip() == "外銷訂單金額":
            v = fnum(r.get("統計值(美元)"))
            if v is not None:
                by[ym(r["資料期(民國年)"])] = v
    if len(by) < 36:
        raise RuntimeError(f"外銷訂單只有 {len(by)} 個月")
    out = []
    for k in sorted(by)[-MONTHS:]:
        y, m = k.split("-")
        prev = by.get(f"{int(y) - 1}-{m}")
        out.append({"ym": k, "usd": round(by[k] / 100, 1),   # 億美元
                    "yoy": round((by[k] / prev - 1) * 100, 2) if prev else None})
    return out


def money(get_text, get_json):
    """M1B、M2 日平均數年增率（%）與原始值（百萬元）；年增率由央行提供"""
    out = []
    for r in rows(get_text(quote_url(dataset_url(get_json, 6024)))):
        k = {re.sub(r"\s", "", c): v for c, v in r.items() if c}
        m1, m2 = fnum(k.get("貨幣總計數-Ｍ１Ｂ-年增率")), fnum(k.get("貨幣總計數-Ｍ２-年增率"))
        per = str(r.get("期間", "")).strip()
        if m1 is None or m2 is None or "M" not in per:
            continue
        y, m = per.split("M")
        out.append({"ym": f"{y}-{int(m):02d}", "m1b": m1, "m2": m2,
                    "m1b_v": fnum(k.get("貨幣總計數-Ｍ１Ｂ-原始值")), "m2_v": fnum(k.get("貨幣總計數-Ｍ２-原始值"))})
    if len(out) < 24:
        raise RuntimeError(f"貨幣總計數只有 {len(out)} 個月")
    return out[-MONTHS:]


def reserves(get_text, get_json):
    out = []
    for r in rows(get_text(quote_url(dataset_url(get_json, 6025)))):
        v, per = fnum(r.get("金額")), str(r.get("日期", "")).strip()
        if v is not None and "." in per:
            y, m = per.split(".")
            out.append({"ym": f"{y}-{int(m):02d}", "usd": v})   # 十億美元
    out.sort(key=lambda x: x["ym"])
    if len(out) < 24:
        raise RuntimeError(f"外匯存底只有 {len(out)} 個月")
    return out[-MONTHS:]


def update(get_text, get_bytes, get_json, warn):
    """三份各自獨立：某一份失敗就沿用上次的資料並警告"""
    old = json.loads(OUT.read_text()) if OUT.exists() else {}
    out = {}
    for key, fn, title in (("signal", lambda: signal(get_bytes, get_json), "景氣對策信號"),
                           ("pmi", lambda: pmi(get_text, get_json), "採購經理人指數"),
                           ("orders", lambda: orders(get_text), "外銷訂單"),
                           ("money", lambda: money(get_text, get_json), "貨幣總計數"),
                           ("fx", lambda: reserves(get_text, get_json), "外匯存底")):
        try:
            out[key] = fn()
        except Exception as e:  # noqa: BLE001
            if not old.get(key):
                raise RuntimeError(f"{title}：{e}") from e
            warn(f"{title}未更新（沿用上次）", e)
            out[key] = old[key]
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    return out
