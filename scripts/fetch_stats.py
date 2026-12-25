#!/usr/bin/env python3
"""研究統計（data/stats.json）與長期存檔（data/archive/）。

網站原本只保留約 30～60 天，統計樣本太少；這裡開始累積長期存檔，樣本會隨時間變多。所有統計都附 n 與標準誤，
n < MIN_N 時網頁標「樣本不足」。全部是描述性統計，不是預測，也沒有做樣本外驗證。

存檔（只增不刪，CSV，提交到 repo）：
- data/archive/tx_daily.csv：台指期近月日盤開高低收、結算價、夜盤開高低收（期交所 futDataDown 區間查詢；第一次回補 BACKFILL_DAYS 天，
  之後每次補最近 10 天）。夜盤記在「交易日」：日期 D 的夜盤＝D 前一個交易日晚上開盤的那一盤（期交所的記法，同 fetch_pre.py）
- data/archive/daily.csv：每個交易日的加權指數收盤、台指 VIX、外資台指淨未平倉、綜合訊號短線／中期判讀與各項 bias
  （從 data/trend.json、data/history/ 回補，之後每天由 latest.json 寫入）
- data/archive/us_daily.csv：NQ 期貨（NQ=F）、費城半導體（^SOX）日收盤（Yahoo 圖表介面，公開但非官方，同 fetch_world.py）

統計：
- 綜合訊號命中率：短線判讀與各項 bias 對「下一個交易日台指期近月收盤漲跌」（換月那天不算）
- 跳空與回補：日盤開盤相對前一日日盤收盤、相對夜盤收盤的跳空；當天日盤高低有碰到前一日收盤＝回補
- 夜盤與美股連動：夜盤報酬（夜盤收÷前一日日盤收）對同一晚美股（NQ=F、^SOX）報酬的相關係數與 beta
- 外資台指期留倉成本（推估）：見 foreign_cost() 說明
只用標準函式庫。
"""
import csv
import json
import math
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from fetch_map import wilson  # 比例一律用同一個 Wilson 區間（地圖的 ±1σ 命中率也用它）

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
ARC = DATA / "archive"
OUT = DATA / "stats.json"
TW = timezone(timedelta(hours=8))

BACKFILL_DAYS = 400     # 台指期日 K 第一次回補的日曆天數（約 13 個月、270 個交易日）
MIN_N = 30              # 少於這個樣本數，網頁標「樣本不足」
GAP_BUCKETS = [(0, 50), (50, 150), (150, None)]   # 跳空點數分組
TX_COLS = ["date", "month", "day_open", "day_high", "day_low", "day_close", "day_settle",
           "night_month", "night_open", "night_high", "night_low", "night_close"]
DAILY_COLS = ["date", "index", "vix", "fi_oi", "short", "mid", "bias"]
US_COLS = ["date", "NQ", "SOX"]


# ---------- CSV 存檔 ----------
def read_csv(name):
    p = ARC / name
    if not p.exists():
        return {}
    with p.open(encoding="utf-8") as f:
        return {r["date"]: r for r in csv.DictReader(f)}


def write_csv(name, cols, rows):
    ARC.mkdir(parents=True, exist_ok=True)
    with (ARC / name).open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore")
        w.writeheader()
        for d in sorted(rows):
            w.writerow({k: ("" if rows[d].get(k) is None else rows[d].get(k)) for k in cols})


def fl(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


# ---------- 台指期日 K（日盤＋夜盤） ----------
def tx_rows(csv_rows, start, end):
    """{日期: {...}}；近月＝該日該時段成交量最大的月契約（週契約、價差單不算）"""
    import fetch_fut
    import fetch_trend
    best = {}
    for s, e in fetch_trend.windows(start, end):
        time.sleep(1)
        for r in csv_rows("futDataDown", f"down_type=1&commodity_id=TX&commodity_id2=&queryStartDate={s:%Y/%m/%d}&queryEndDate={e:%Y/%m/%d}"):
            m = r.get("到期月份(週別)", "")
            if r.get("契約") != "TX" or not m.isdigit() or len(m) != 6:
                continue
            d, sess = r["交易日期"].replace("/", "-"), "day" if r.get("交易時段") == "一般" else "night"
            vol = fetch_fut.fnum(r.get("成交量")) or 0
            k = (d, sess)
            if k in best and best[k][0] >= vol:
                continue
            best[k] = (vol, m, {x: fetch_fut.fnum(r.get(c)) for x, c in
                                (("open", "開盤價"), ("high", "最高價"), ("low", "最低價"), ("close", "收盤價"), ("settle", "結算價"))})
    out = {}
    for (d, sess), (_, m, q) in best.items():
        o = out.setdefault(d, {"date": d})
        if sess == "day":
            o.update({"month": m, "day_open": q["open"], "day_high": q["high"], "day_low": q["low"], "day_close": q["close"], "day_settle": q["settle"]})
        else:
            o.update({"night_month": m, "night_open": q["open"], "night_high": q["high"], "night_low": q["low"], "night_close": q["close"]})
    return out


def update_tx(csv_rows, today, warn):
    rows = read_csv("tx_daily.csv")
    start = today - timedelta(days=BACKFILL_DAYS if len(rows) < 100 else 10)
    try:
        for d, o in tx_rows(csv_rows, start, today).items():
            rows[d] = {**rows.get(d, {}), **{k: v for k, v in o.items() if v is not None}}
        write_csv("tx_daily.csv", TX_COLS, rows)
    except Exception as e:  # noqa: BLE001
        warn("台指期日 K 存檔未更新", e)


# ---------- 每日存檔（指數、VIX、外資台指、綜合訊號） ----------
def signal_row(sig):
    items = [i for i in (sig or {}).get("items", []) if i.get("scored")]
    return {"short": ((sig or {}).get("terms") or {}).get("short", {}).get("verdict"),
            "mid": ((sig or {}).get("terms") or {}).get("mid", {}).get("verdict"),
            "bias": json.dumps({f"{i['term']}:{i['name']}": i["bias"] for i in items}, ensure_ascii=False, separators=(",", ":"))}


def update_daily(latest, warn):
    rows = read_csv("daily.csv")
    try:
        trend = json.loads((DATA / "trend.json").read_text())
        for r in trend.get("rows", []):
            o = rows.setdefault(r["date"], {"date": r["date"]})
            for k in ("index", "vix", "fi_oi"):
                if r.get(k) is not None and not o.get(k):
                    o[k] = r[k]
    except (OSError, ValueError) as e:
        warn("趨勢資料讀不到（每日存檔只用歷史檔）", e)
    for p in sorted((DATA / "history").glob("*.json")):
        try:
            h = json.loads(p.read_text())
        except ValueError:
            continue
        if h.get("signals") and h["signals"].get("date") == h["date"]:
            o = rows.setdefault(h["date"], {"date": h["date"]})
            if not o.get("short"):
                o.update(signal_row(h["signals"]))
    # 今天：綜合訊號的股票資料日期要和 latest.json 一致才寫（沿用舊資料時不寫）
    if latest and latest.get("signals") and latest["signals"].get("date") == latest.get("date"):
        o = rows.setdefault(latest["date"], {"date": latest["date"]})
        o.update(signal_row(latest["signals"]))
    write_csv("daily.csv", DAILY_COLS, rows)


# ---------- 美股交易日 ----------
NY_TZ = "America/New_York"
# 美股（紐約證交所）規則休市日之外的臨時休市（國葬等）。費城半導體指數只在這些日子以外交易；NQ 期貨休市日也常有一根縮短的 K 棒，
# 不能拿 NQ 有沒有資料判斷美股有沒有開。
NYSE_SPECIAL_CLOSED = {"2025-01-09": "卡特國葬"}
# 各欄：(收盤 時, 分)、(下一個交易日開盤 時, 分 或 None)。NQ 期貨 17:00 收盤、17:00～18:00 休市、18:00 開下一個交易日的盤；
# 費半指數 16:00 收盤（留 15 分鐘讓 Yahoo 寫入正式收盤）
US_CLOSE = {"NQ": ((17, 0), (18, 0)), "SOX": ((16, 15), None)}


def _easter(y):
    a, b, c = y % 19, y // 100, y % 100
    d, e, f = b // 4, b % 4, (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    return date(y, (h + l - 7 * m + 114) // 31, (h + l - 7 * m + 114) % 31 + 1)


def nyse_holidays(y):
    """紐約證交所規則休市日：元旦（週六不補、週日補週一）、金恩、總統、耶穌受難日、陣亡將士、六月節（2022 起）、獨立、勞動、感恩、聖誕；
    週六放假提前到週五、週日延到週一"""
    def nth(m, wd, n):
        d = date(y, m, 1)
        return d + timedelta((wd - d.weekday()) % 7 + 7 * (n - 1))

    def last(m, wd):
        d = (date(y, m + 1, 1) if m < 12 else date(y + 1, 1, 1)) - timedelta(1)
        return d - timedelta((d.weekday() - wd) % 7)

    def obs(d):
        return d - timedelta(1) if d.weekday() == 5 else d + timedelta(1) if d.weekday() == 6 else d
    h = {nth(1, 0, 3), nth(2, 0, 3), _easter(y) - timedelta(2), last(5, 0), obs(date(y, 7, 4)), nth(9, 0, 1), nth(11, 3, 4), obs(date(y, 12, 25))}
    nd = date(y, 1, 1)
    if nd.weekday() != 5:
        h.add(obs(nd))
    if y >= 2022:
        h.add(obs(date(y, 6, 19)))
    return {d.isoformat() for d in h} | {d for d in NYSE_SPECIAL_CLOSED if d.startswith(str(y))}


def us_trading_day(d):
    return d.weekday() < 5 and d.isoformat() not in nyse_holidays(d.year)


def _next_weekday(d):
    d += timedelta(days=1)
    while d.weekday() >= 5:
        d += timedelta(days=1)
    return d


def _prev_weekday(d):
    d -= timedelta(days=1)
    while d.weekday() >= 5:
        d -= timedelta(days=1)
    return d


def completed_bars(res, col, now=None):
    """Yahoo 日 K → {日期: 收盤}，只留已收盤的。
    - 日期歸屬：期貨（NQ）紐約 18:00（下一個交易日開盤）以後的時間戳算「下一個工作日」（週五 18:00 以後、週六日不會有，
      週日晚上開盤的即時 K 記到週一）；18:00 以前、包含 17:00:00 收盤那一刻，都算當天。費半一律算當天。
    - 已收盤：最後一個已收盤的交易日＝今天（平日且已過收盤時間）或前一個工作日；比它晚的（還在交易中、或還沒開始）整根丟掉，
      避免把盤中價當收盤價存進存檔。美股休市日 Yahoo 不會有那天的 K，不影響判斷。
    回傳 (已收盤, 丟掉的日期清單)"""
    from datetime import datetime as _dt
    from zoneinfo import ZoneInfo
    tz = ZoneInfo(NY_TZ)
    (ch, cm), roll = US_CLOSE[col]
    now = (now or _dt.now(tz)).astimezone(tz)
    today = now.date()
    done = today if today.weekday() < 5 and (now.hour, now.minute) >= (ch, cm) else _prev_weekday(today)

    def session(t):
        if roll and (t.hour, t.minute) >= roll:
            return _next_weekday(t.date())
        return t.date()
    got, dropped = {}, []
    for t, c in zip(res.get("timestamp") or [], res["indicators"]["quote"][0].get("close") or []):
        if c is None:
            continue
        d = session(_dt.fromtimestamp(t, tz))
        if d > done:
            dropped.append(d.isoformat())
            continue
        got[d.isoformat()] = round(c, 2)
    return got, dropped


def weekend_dates(rows, col):
    """存檔裡某欄有值、日期卻是週六日的列（美股沒有週末交易日；出現就是日期換算錯了）"""
    return sorted(d for d, r in rows.items() if r.get(col) and date.fromisoformat(d).weekday() >= 5)


def update_us(warn, errors):
    """每次以 Yahoo 回傳的整段（2 年）重寫該欄：抓到的範圍內，存檔有、這次沒有的日期一律清掉（含上次存進來、這次判定還在交易中的那天），
    避免舊的錯誤日期和新的正確日期並存。出現週末日期就不寫這一欄，並列入 errors（讓排程失敗）。"""
    import fetch_world
    rows = read_csv("us_daily.csv")
    changed = False
    for col, sym in (("NQ", "NQ=F"), ("SOX", "^SOX")):
        try:
            j = fetch_world.get(f"https://query1.finance.yahoo.com/v8/finance/chart/{sym.replace('^', '%5E').replace('=', '%3D')}?range=2y&interval=1d")
            res = j["chart"]["result"][0]
            got, dropped = completed_bars(res, col)
            if dropped:
                print(f"美股日收盤（{sym}）還在交易中、不存：{', '.join(dropped)}", file=sys.stderr)
            if not got:
                raise RuntimeError("沒有收盤資料")
            bad = weekend_dates({d: {col: v} for d, v in got.items()}, col)
            if bad:
                raise ValueError(f"日期換算出週末：{', '.join(bad[:5])}（共 {len(bad)} 筆），這一欄不寫入")
            first = min(got)
            for d, r in rows.items():   # 抓到的範圍內這次沒有的日期、任何週末日期（舊版換算錯位留下的）都清掉
                if (d >= first and d not in got) or date.fromisoformat(d).weekday() >= 5:
                    r[col] = ""
            for d, v in got.items():
                rows.setdefault(d, {"date": d})[col] = v
            changed = True
        except ValueError as e:
            errors.append(f"美股日收盤（{sym}）{e}")
            warn(f"美股日收盤存檔未更新（{sym}）", e)
        except Exception as e:  # noqa: BLE001
            warn(f"美股日收盤存檔未更新（{sym}）", e)
    if changed:
        rows = {d: r for d, r in rows.items() if any(r.get(c) not in (None, "") for c in US_COLS[1:])}
        write_csv("us_daily.csv", US_COLS, rows)


# ---------- 統計工具 ----------
MIN_SE_N = 5  # n 少於這個數，標準誤本身就不可靠，不顯示，頁面改標「樣本太少」


def mean_se(xs):
    n = len(xs)
    if n == 0:
        return None
    m = sum(xs) / n
    se = math.sqrt(sum((x - m) ** 2 for x in xs) / (n - 1) / n) if n >= MIN_SE_N else None
    return {"n": n, "mean": round(m, 3), "se": se if se is None else round(se, 3), "enough": n >= MIN_N}


def ratio_ci(k, n):
    """比例＋Wilson 95% 信賴區間（百分比）。n=0 回 None；0/n、n/n 也有合理的區間。"""
    if not n:
        return None
    lo, hi = wilson(k, n)
    return {"n": n, "k": k, "pct": round(k / n * 100, 1), "lo": lo, "hi": hi, "enough": n >= MIN_N}


def tx_series():
    """[(date, row)]：日盤收盤齊全的交易日，依日期排序"""
    rows = read_csv("tx_daily.csv")
    return [(d, r) for d, r in sorted(rows.items()) if fl(r.get("day_close"))]


def next_returns(tx):
    """{日期 D: D→下一個交易日的近月日盤收盤漲跌 %}；兩天近月不同（換月）就不算"""
    out = {}
    for (d0, a), (d1, b) in zip(tx, tx[1:]):
        if a.get("month") and a.get("month") == b.get("month"):
            out[d0] = (fl(b["day_close"]) / fl(a["day_close"]) - 1) * 100
    return out


# ---------- 統計 ----------
def signal_stats(tx):
    ret = next_returns(tx)
    daily = read_csv("daily.csv")
    by_v, by_item = {}, {}
    for d, r in daily.items():
        if d not in ret:
            continue
        if r.get("short"):
            by_v.setdefault(r["short"], []).append(ret[d])
        for k, b in json.loads(r.get("bias") or "{}").items():
            if b:
                by_item.setdefault(k, {1: [], -1: []})[1 if b > 0 else -1].append(ret[d])
    verdicts = [{"verdict": v, **mean_se(xs), "up": ratio_ci(sum(x > 0 for x in xs), len(xs))} for v, xs in sorted(by_v.items(), key=lambda kv: -len(kv[1]))]
    items = []
    for k, g in by_item.items():
        hits = sum(x > 0 for x in g[1]) + sum(x < 0 for x in g[-1])
        n = len(g[1]) + len(g[-1])
        items.append({"term": k.split(":")[0], "name": k.split(":", 1)[1], "bull": mean_se(g[1]), "bear": mean_se(g[-1]), "hit": ratio_ci(hits, n)})
    items.sort(key=lambda x: (x["term"] != "short", -(x["hit"] or {}).get("n", 0)))
    dates = sorted(d for d in daily if d in ret and daily[d].get("short"))
    return {"verdicts": verdicts, "items": items, "from": dates[0] if dates else None, "to": dates[-1] if dates else None,
            "baseline": mean_se(list(ret.values()))}


def gap_stats(tx):
    out = []
    for (d0, a), (d1, b) in zip(tx, tx[1:]):
        o, hi, lo, pc = fl(b.get("day_open")), fl(b.get("day_high")), fl(b.get("day_low")), fl(a.get("day_close"))
        if None in (o, hi, lo, pc) or a.get("month") != b.get("month"):
            continue
        nc = fl(b.get("night_close")) if b.get("night_month") == b.get("month") else None
        out.append({"date": d1, "gap": o - pc, "gap_night": None if nc is None else o - nc, "filled": lo <= pc <= hi})
    buckets = []
    for lo_, hi_ in GAP_BUCKETS:
        g = [x for x in out if abs(x["gap"]) >= lo_ and (hi_ is None or abs(x["gap"]) < hi_)]
        up, dn = [x for x in g if x["gap"] > 0], [x for x in g if x["gap"] < 0]
        buckets.append({"lo": lo_, "hi": hi_, "all": ratio_ci(sum(x["filled"] for x in g), len(g)),
                        "up": ratio_ci(sum(x["filled"] for x in up), len(up)), "down": ratio_ci(sum(x["filled"] for x in dn), len(dn))})
    gn = [abs(x["gap_night"]) for x in out if x["gap_night"] is not None]
    return {"n": len(out), "from": out[0]["date"] if out else None, "to": out[-1]["date"] if out else None, "buckets": buckets,
            "abs_gap": mean_se([abs(x["gap"]) for x in out]), "abs_gap_night": mean_se(gn), "recent": out[-10:]}


def corr(xs, ys):
    n = len(xs)
    if n < MIN_SE_N:
        return None
    mx, my = sum(xs) / n, sum(ys) / n
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    sxx, syy = sum((x - mx) ** 2 for x in xs), sum((y - my) ** 2 for y in ys)
    if not sxx or not syy:
        return None
    r = sxy / math.sqrt(sxx * syy)
    beta = sxy / sxx
    resid = [y - my - beta * (x - mx) for x, y in zip(xs, ys)]
    se_b = math.sqrt(sum(e * e for e in resid) / (n - 2) / sxx)
    return {"n": n, "r": round(r, 3), "r_se": round(math.sqrt((1 - r * r) / (n - 2)), 3), "beta": round(beta, 3), "beta_se": round(se_b, 3),
            "enough": n >= MIN_N}


def night_us_stats(tx):
    """夜盤 D（D 前一個交易日 d0 晚上開盤、D 早上收盤）對應「同一晚」的美股：紐約日期 d0 的收盤對前一個美股交易日收盤的報酬
    （台北 15:00～05:00＝紐約 d0 凌晨～收盤後）。
    - d0 美股休市（紐約證交所休市日）：那一晚沒有美股報酬，跳過，記為 us_closed
    - d0 或前一個美股交易日該欄沒有收盤：跳過、不往前找別天，記為 missing（列出日期）
    舊版用「存檔裡 D 之前、兩欄都有收盤的最近兩天」：某欄缺一天會往前配到更早的美股日（2026-12-23 那對就配到 12/18→12/21），
    台股連假時也會配到連假期間的美股日。
    存檔出現週末日期（日期換算錯）就不算，回傳 error，網頁顯示原因。"""
    us = read_csv("us_daily.csv")
    bad = {c: weekend_dates(us, c) for c in ("NQ", "SOX")}
    if any(bad.values()):
        return {"error": "美股存檔有週末日期（" + "、".join(f"{c} {len(v)} 筆" for c, v in bad.items() if v) + "），日期換算有誤，暫不計算"}
    out = {"days_from": min(us) if us else None, "days_to": max(us) if us else None}

    def prev_us(d):
        d -= timedelta(days=1)
        while not us_trading_day(d):
            d -= timedelta(days=1)
        return d
    for col in ("NQ", "SOX"):
        xs, ys, closed, missing = [], [], 0, []
        for (d0, a), (d1, b) in zip(tx, tx[1:]):
            nc, pc = fl(b.get("night_close")), fl(a.get("day_close"))
            if nc is None or pc is None or b.get("night_month") != a.get("month"):
                continue
            u1 = date.fromisoformat(d0)
            if us and u1.isoformat() < min(us):
                continue
            if not us_trading_day(u1):
                closed += 1
                continue
            u0 = prev_us(u1)
            c1, c0 = fl((us.get(u1.isoformat()) or {}).get(col)), fl((us.get(u0.isoformat()) or {}).get(col))
            if not c1 or not c0:
                missing.append(u1.isoformat() if not c1 else u0.isoformat())
                continue
            xs.append((c1 / c0 - 1) * 100)
            ys.append((nc / pc - 1) * 100)
        r = corr(xs, ys)
        if r is not None:
            r.update({"us_closed": closed, "missing": len(missing), "missing_dates": missing[-10:]})
        out[col] = r
    return out


def foreign_cost(tx):
    """外資台指期淨留倉成本（推估）：
    - 起點：存檔第一天，假設當天的淨部位全部以當天結算價建立（這是最大的假設）
    - 之後每天淨部位往同方向增加：新增口數以當天結算價加權平均進成本；減少：成本不變（視為平倉，不影響剩下部位的成本）
    - 淨部位翻向（多翻空、空翻多）：成本重設為當天結算價
    - 換月不調整（外資會轉倉，價差約百點，會讓成本有誤差）
    另外算一條「晚 20 個交易日起算」的成本，兩條差很多代表起點影響大、數字不穩。"""
    daily = read_csv("daily.csv")
    px = {d: fl(r.get("day_settle")) or fl(r.get("day_close")) for d, r in tx}
    seq = [(d, int(float(r["fi_oi"])), px[d]) for d, r in sorted(daily.items()) if r.get("fi_oi") and px.get(d)]
    if len(seq) < 2:
        return None

    def run(s):
        oi0, cost, out = s[0][1], s[0][2], []
        out.append({"date": s[0][0], "oi": oi0, "cost": round(cost), "px": s[0][2]})
        for d, oi, p in s[1:]:
            if oi == 0:
                cost = p
            elif oi0 == 0 or (oi > 0) != (oi0 > 0):
                cost = p
            elif abs(oi) > abs(oi0):
                cost = (cost * abs(oi0) + p * (abs(oi) - abs(oi0))) / abs(oi)
            oi0 = oi
            out.append({"date": d, "oi": oi, "cost": round(cost), "px": p})
        return out
    main = run(seq)
    alt = run(seq[20:]) if len(seq) > 40 else None
    last = main[-1]
    side = 1 if last["oi"] > 0 else -1 if last["oi"] < 0 else 0
    return {"series": main[-60:], "from": seq[0][0], "n": len(seq), "last": last,
            "pnl_pts": round((last["px"] - last["cost"]) * side), "alt_last": alt and alt[-1], "alt_from": alt and seq[20][0]}


def build():
    tx = tx_series()
    return {"generated_at": datetime.now(TW).isoformat(timespec="seconds"), "min_n": MIN_N,
            "tx_days": len(tx), "tx_from": tx[0][0] if tx else None, "tx_to": tx[-1][0] if tx else None,
            "signals": signal_stats(tx), "gaps": gap_stats(tx), "night_us": night_us_stats(tx), "foreign_cost": foreign_cost(tx)}


def update(warn, csv_rows=None, latest=None, today=None, fetch=True):
    """fetch_data.py 呼叫：fetch=True 才連線更新台指期日 K 與美股；每日存檔與統計只用本機檔案。
    一般失敗只警告；資料本身錯了（美股日期出現週末）回傳錯誤訊息清單，由 fetch_data.py 讓排程失敗"""
    today = today or datetime.now(TW).date()
    errors = []
    if fetch and csv_rows:
        update_tx(csv_rows, today, warn)
        update_us(warn, errors)
    try:
        update_daily(latest, warn)
    except Exception as e:  # noqa: BLE001
        warn("每日存檔未更新", e)
    try:
        st = build()
        if (st.get("night_us") or {}).get("error"):
            errors.append("研究統計：" + st["night_us"]["error"])
        OUT.write_text(json.dumps(st, ensure_ascii=False, separators=(",", ":")))
    except Exception as e:  # noqa: BLE001
        warn("研究統計未更新", e)
    return errors


if __name__ == "__main__":
    print(json.dumps(build(), ensure_ascii=False, indent=1)[:3000])
