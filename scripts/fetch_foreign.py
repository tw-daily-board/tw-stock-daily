"""外資持股比率：上市（證交所 MI_QFIIS）＋上櫃（櫃買 insti/qfii），每天的全市場持股比率表。

每天快取一份 data/foreign/YYYYMMDD.json：{代號: [持股比率%, 尚可投資比率%, 法令投資上限%]}，保留最近 DAYS 個交易日；
缺的日子每次最多回補 MAX_BACKFILL 天（第一次執行或中斷後慢慢補齊）。
輸出 data/foreign.json：每檔普通股的目前持股比率、1／5／20 日變化（百分點）、連續增減天數、是否創區間新高／新低。
"""
import json
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data" / "foreign"
OUT = ROOT / "data" / "foreign.json"
DAYS = 60
MAX_BACKFILL = 25
MIN_HIST = 20          # 至少有幾天資料才判斷「創新高／新低」


class NotPublished(Exception):
    pass


def pnum(s):
    try:
        return float(str(s).replace(",", "").replace("%", "").strip())
    except ValueError:
        return None


def col(fields, *keys):
    for i, f in enumerate(fields):
        if all(k in f for k in keys):
            return i
    raise RuntimeError(f"欄位找不到「{'＋'.join(keys)}」（欄位可能改版）：{fields}")


def parse_table(fields, data, keys):
    """keys：代號、持股比率、尚可投資比率、上限 欄位的關鍵字"""
    ic, ip, ia, il = (col(fields, *k) for k in keys)
    out = {}
    for r in data:
        c = str(r[ic]).strip()
        p = pnum(r[ip])
        if c and p is not None:
            out[c] = [p, pnum(r[ia]), pnum(r[il])]
    return out


def fetch_day(get_json, d, gap):
    j = get_json(f"https://www.twse.com.tw/rwd/zh/fund/MI_QFIIS?date={d:%Y%m%d}&selectType=ALLBUT0999&response=json")
    if j.get("stat") != "OK" or not j.get("data"):
        raise NotPublished(f"證交所 {d} 外資持股比率（MI_QFIIS）尚未公布：{j.get('stat')}")
    twse = parse_table(j["fields"], j["data"],
                       (("證券代號",), ("全體外資", "持股比率"), ("尚可投資比率",), ("共用法令投資上限",)))
    time.sleep(gap)
    t = get_json(f"https://www.tpex.org.tw/www/zh-tw/insti/qfii?type=Daily&date={d:%Y/%m/%d}&response=json")
    tb = (t.get("tables") or [{}])[0]
    if not tb.get("data"):
        raise NotPublished(f"櫃買 {d} 僑外資持股比例尚未公布")
    roc = f"{d.year - 1911}/{d:%m/%d}"
    if tb.get("date") != roc:
        raise RuntimeError(f"櫃買外資持股日期不符：要 {roc}，回傳 {tb.get('date')}")
    tpex = parse_table(tb["fields"], tb["data"], (("代號",), ("持股比率",), ("尚可投資比率",), ("投資上限",)))
    if len(twse) < 900 or len(tpex) < 700:
        raise RuntimeError(f"外資持股筆數異常：上市 {len(twse)}、上櫃 {len(tpex)}")
    return {**twse, **tpex}


def update_cache(get_json, dates, gap, warn):
    """dates：交易日（新→舊）。證交所外資持股統計通常隔一個交易日才公布：今天還沒有就用前一個交易日，
    連前一個交易日都沒有才丟 NotPublished；更早的日子補不到只警告"""
    CACHE.mkdir(parents=True, exist_ok=True)
    keep = dates[:DAYS]
    todo = [d for d in keep if not (CACHE / f"{d:%Y%m%d}.json").exists()]
    for i, d in enumerate(todo[:MAX_BACKFILL]):
        if i:
            time.sleep(gap)
        try:
            day = fetch_day(get_json, d, gap)
        except NotPublished:
            if d in keep[:2]:
                continue   # 最近兩個交易日還沒公布屬正常，下次排程再補
            warn("外資持股歷史未補齊", f"{d} 查無資料")
            continue
        (CACHE / f"{d:%Y%m%d}.json").write_text(json.dumps(day, separators=(",", ":")))
    names = {f"{d:%Y%m%d}.json" for d in keep}
    for p in CACHE.glob("*.json"):
        if p.name not in names:
            p.unlink()
    hist = [(d, json.loads(p.read_text())) for d in keep if (p := CACHE / f"{d:%Y%m%d}.json").exists()]
    if not hist or hist[0][0] not in keep[:2]:
        raise NotPublished(f"{keep[1]} 外資持股比率還沒公布（最新只有 {hist[0][0] if hist else '無'}）")
    return hist


def build(hist, quotes, is_common_stock):
    d0, today = hist[0]
    rows = []
    for c, (p, avail, limit) in today.items():
        q = quotes.get(c)
        if not q or not is_common_stock(c):
            continue
        series = [h.get(c, [None])[0] for _, h in hist]

        def chg(n):
            return round(p - series[n], 2) if len(series) > n and series[n] is not None else None
        streak = 0
        for a, b in zip(series, series[1:]):
            if a is None or b is None or a == b:
                break
            s = 1 if a > b else -1
            if streak and (streak > 0) != (s > 0):
                break
            streak += s
        past = [v for v in series[1:] if v is not None]
        hi = lo = 0
        if len(past) >= MIN_HIST:
            hi = int(p > max(past))
            lo = int(p < min(past))
        rows.append({"code": c, "name": q["name"], "market": q["market"], "close": q["close"], "pct": q["pct"],
                     "volume": q["volume"], "fh": p, "d1": chg(1), "d5": chg(5), "d20": chg(20),
                     "streak": streak, "hi": hi, "lo": lo, "avail": avail, "limit": limit})
    rows.sort(key=lambda r: -r["fh"])
    return {"date": d0.isoformat(), "days": len(hist), "first": hist[-1][0].isoformat(), "min_hist": MIN_HIST, "rows": rows}


def update(get_json, dates, quotes, is_common_stock, gap, warn):
    hist = update_cache(get_json, dates, gap, warn)
    out = build(hist, quotes, is_common_stock)
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    return out
