"""國際行情（市場 → 國際行情）：美債、匯率、能源、金屬的最新值、1／5／20 日變化、60 日位置 → data/global.json

資料來源：
  - 美債 2、10、30 年   美國財政部 Daily Treasury Par Yield Curve Rates（官方 XML，按月查詢；美東下午約 4 點公布當天）；利差＝同一天的 10 年－2 年
  - 美元／人民幣        期交所 dailyFXRateDown 每日外幣參考匯率（官方）。不用 Yahoo 的 CNY=X：2026-12-18～12-29 連續 7 個交易日都是同一個收盤，
                        期交所同期從 6.708 變到 6.674（來源沒更新卻看不出來）；離岸 CNH=X 只給最近 1 筆，算不出 60 日位置
  - 其餘匯率、美元指數、能源、金屬   Yahoo Finance 圖表介面（公開但非官方，同 fetch_world.py，使用者已同意）

原則：
  - 只用已收盤的日資料；數值、變化、百分位都由同一段序列算，日期一定是同一天
  - 「1／5／20 日」是各市場自己的第幾個交易日；各市場休市日不同，每一項標自己的日期
  - 抓不到的項目沿用上一版整組（連同它原本的日期），寫明原因；不用替代數字
"""
import json
import math
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import fetch_stats
import fetch_world

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "global.json"
TW = timezone(timedelta(hours=8))
NY = ZoneInfo("America/New_York")
UST = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value_month="
UST_MONTHS = 5        # 本月＋前 4 個月，至少 80 個交易日（60 日位置＋20 日變化只需要 60 筆）
FX_DAYS = 105         # 期交所匯率往回查的日曆天數（約 70 個交易日，遇春節連假也夠 60 筆）
WINDOW = 60           # 位置看幾個交易日
MIN_RANK = 20         # 少於這麼多筆不算百分位
CLOSE = (17, 0)       # 期貨、美元指數、外匯都以紐約 17:00 為一個交易日的結束
ROLL_HOUR = 18        # 期貨紐約 18:00 開下一個交易日的盤
STUCK = 4             # 連續這麼多個交易日收盤完全相同就標示（2026-06-29～12-30 實測 11 個代號最多連續 2 天，CNY=X 是 7 天；門檻是看過這段資料後訂的）
LAG_FAIL = 3          # 落後這麼多個交易日就讓流程失敗
BUDGET = 150          # Yahoo 整段最多花幾秒，超過的項目當作抓不到，不拖住其他資料的部署

# key, 分組, 名稱, 補充, 來源, 代號, 小數位, kind（yield＝殖利率、spread＝利差、fut／idx／fx＝價格）
ITEMS = [
    ("us2y", "債券", "美債 2 年殖利率", "", "ust", "BC_2YEAR", 2, "yield"),
    ("us10y", "債券", "美債 10 年殖利率", "", "ust", "BC_10YEAR", 2, "yield"),
    ("us30y", "債券", "美債 30 年殖利率", "", "ust", "BC_30YEAR", 2, "yield"),
    ("us10_2", "債券", "10 年減 2 年利差", "負值＝倒掛", "ust", "BC_10YEAR-BC_2YEAR", 0, "spread"),
    ("dxy", "匯率", "美元指數", "升＝美元強", "yahoo", "DX-Y.NYB", 2, "idx"),
    ("usdtwd", "匯率", "美元／新台幣", "升＝台幣貶", "yahoo", "TWD=X", 3, "fx"),
    ("usdjpy", "匯率", "美元／日圓", "升＝日圓貶", "yahoo", "JPY=X", 2, "fx"),
    ("usdcny", "匯率", "美元／人民幣", "升＝人民幣貶", "taifex", "美元／人民幣", 4, "fx"),
    ("eurusd", "匯率", "歐元／美元", "升＝歐元升", "yahoo", "EURUSD=X", 4, "fx"),
    ("usdkrw", "匯率", "美元／韓元", "升＝韓元貶", "yahoo", "KRW=X", 2, "fx"),
    ("wti", "能源", "WTI 原油", "美元／桶", "yahoo", "CL=F", 2, "fut"),
    ("brent", "能源", "布蘭特原油", "美元／桶", "yahoo", "BZ=F", 2, "fut"),
    ("natgas", "能源", "天然氣", "美元／百萬英熱單位", "yahoo", "NG=F", 3, "fut"),
    ("gold", "金屬", "黃金", "美元／盎司", "yahoo", "GC=F", 1, "fut"),
    ("silver", "金屬", "白銀", "美元／盎司", "yahoo", "SI=F", 3, "fut"),
    ("copper", "金屬", "銅", "美元／磅", "yahoo", "HG=F", 4, "fut"),
]
SRC_NAME = {"ust": "美國財政部", "taifex": "期交所參考匯率", "yahoo": "Yahoo"}


# ---------- 交易日 ----------
def last_done(now):
    """最近一個已收盤（紐約 17:00）的工作日"""
    ny = now.astimezone(NY)
    d = ny.date()
    return d if d.weekday() < 5 and (ny.hour, ny.minute) >= CLOSE else fetch_stats._prev_weekday(d)


def lag_days(last, done, is_off):
    """資料日之後、到 done 為止還有幾個交易日沒有資料"""
    n, d = 0, last + timedelta(days=1)
    while d <= done:
        n += d.weekday() < 5 and not is_off(d)
        d += timedelta(days=1)
    return n


def us_off(d):
    return not fetch_stats.us_trading_day(d)


def taifex_current(old, today):
    """期交所項目上一版都有日期，而且那天之後到 today（含）都不是台股交易日：不會有新資料"""
    ps = [old.get(i[0]) for i in ITEMS if i[4] == "taifex"]
    if not ps or any(not p or not p.get("date") or p.get("series") is None for p in ps):
        return False
    return all(lag_days(date.fromisoformat(p["date"]), today, tw_off) == 0 for p in ps)


def tw_off(d):
    import tw_holidays   # 只讀存檔；fetch_data.py 每次開始都會更新這份假日表
    return d.isoformat() in tw_holidays._load()[0]


# ---------- 各來源 → [(日期, 值)]，舊到新 ----------
def closed_bars(res, kind, now, dec):
    """Yahoo 日 K → ([(日期, 收盤)], 最後一根是否暫定)。日期用該市場時區；期貨 18:00 以後的時間戳算下一個交易日；
    比最近已收盤工作日晚的（還在交易中）整根丟掉。
    暫定：剛收盤、當地日期還沒換（台灣 07:15 那班），Yahoo 那根 K 可能已混進下一盤的價，之後的班次會換成定案值"""
    done = last_done(now)
    tz = ZoneInfo(res["meta"]["exchangeTimezoneName"])
    got = {}
    for t, c in zip(res.get("timestamp") or [], res["indicators"]["quote"][0].get("close") or []):
        if c is None or not math.isfinite(c):
            continue
        loc = datetime.fromtimestamp(t, tz)
        d = loc.date()
        if kind != "fx" and loc.hour >= ROLL_HOUR:
            d = fetch_stats._next_weekday(d)
        if d <= done:
            got[d.isoformat()] = round(c, dec)
    bad = [d for d in got if date.fromisoformat(d).weekday() >= 5]
    if bad:
        raise ValueError(f"日期換算出週末：{', '.join(sorted(bad)[:5])}（共 {len(bad)} 筆）")
    return sorted(got.items()), done.isoformat() in got and now.astimezone(tz).date() == done


def yahoo(sym, kind, dec, now):
    j = fetch_world.get(f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(sym)}?range=6mo&interval=1d", tries=2)
    res = ((j.get("chart") or {}).get("result") or [None])[0]
    if not res:
        raise RuntimeError(f"Yahoo {sym} 無資料：{(j.get('chart') or {}).get('error')}")
    s, prov = closed_bars(res, kind, now, dec)
    return s, prov, (res["meta"].get("shortName") if kind == "fut" else None)


class HttpError(RuntimeError):
    """get_text 最後一次是 HTTP 錯誤：保留狀態碼，呼叫端才分得出 404 和其他錯誤"""
    def __init__(self, msg, code):
        super().__init__(msg)
        self.code = code


def get_text(url, tries=3):
    last = None
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={**fetch_world.UA, "Accept": "application/xml"}), timeout=40) as r:
                return r.read().decode("utf-8")
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(2 * (i + 1))
    msg = f"{url}: {type(last).__name__}: {last}"
    if isinstance(last, urllib.error.HTTPError):
        raise HttpError(msg, last.code)
    raise RuntimeError(msg)


def ust_rows(xml):
    """財政部 XML → {日期: {欄位: 殖利率}}；沒有值的年期略過"""
    ns = {"a": "http://www.w3.org/2005/Atom", "d": "http://schemas.microsoft.com/ado/2007/08/dataservices",
          "m": "http://schemas.microsoft.com/ado/2007/08/dataservices/metadata"}
    out = {}
    for p in ET.fromstring(xml).iterfind("a:entry/a:content/m:properties", ns):
        d = p.findtext("d:NEW_DATE", None, ns)
        if not d:
            raise RuntimeError("財政部 XML 沒有 NEW_DATE 欄位（格式可能改了）")
        out[d[:10]] = {c: float(p.findtext("d:" + c, None, ns)) for c in ("BC_2YEAR", "BC_10YEAR", "BC_30YEAR") if p.findtext("d:" + c, None, ns)}
    return out


def ust_month_may_be_empty(now):
    """財政部當月的檔案可以還不存在（回 404）：本月還沒有「紐約今天以前」的美國交易日。
    2027-01-01 元旦整個一月都還沒有交易日，財政部一月檔案回 404，舊版整組中斷、連十二月也沒讀，每班都失敗。
    本月第一個交易日當天（例如台北 1/5 07:15＝紐約 1/4 18:15）也放行，財政部可能還沒公布；
    從隔天起一月檔案一定要有，404 照樣失敗"""
    ny = now.astimezone(NY).date()
    d = ny.replace(day=1)
    while d < ny:
        if not us_off(d) and d.weekday() < 5:
            return False
        d += timedelta(days=1)
    return True


def ust(now):
    m, rows = now.astimezone(NY).date().replace(day=1), {}
    for i in range(UST_MONTHS):
        try:
            rows.update(ust_rows(get_text(f"{UST}{m:%Y%m}")))
        except HttpError as e:
            # 只放行「當月」的 404；上個月以前的檔案、其他狀態碼、連線錯誤、格式改變都照樣丟出
            if not (i == 0 and e.code == 404 and ust_month_may_be_empty(now)):
                raise
        m = (m - timedelta(days=1)).replace(day=1)
        time.sleep(fetch_world.GAP)
    if not rows:
        raise RuntimeError("財政部最近幾個月都沒有殖利率資料")
    return rows


def ust_series(rows, sym):
    a, _, b = sym.partition("-")
    if b:   # 利差：兩個年期同一天都有才算，換成 bp
        return [(d, round((r[a] - r[b]) * 100)) for d, r in sorted(rows.items()) if a in r and b in r]
    return [(d, r[a]) for d, r in sorted(rows.items()) if a in r]


def taifex(now):
    import fetch_fut
    import fetch_trend
    end, out = now.astimezone(TW).date(), {}
    for a, b in fetch_trend.windows(end - timedelta(days=FX_DAYS), end):
        for r in fetch_trend.csv_rows("dailyFXRateDown", f"queryStartDate={a:%Y/%m/%d}&queryEndDate={b:%Y/%m/%d}"):
            if r.get("日期"):
                out[r["日期"].replace("/", "-")] = {k: fetch_fut.fnum(v) for k, v in r.items() if k != "日期"}
    if not out:
        raise RuntimeError("期交所匯率沒有資料")
    return out


# ---------- 統計 ----------
def stats(series, kind, dec):
    """series＝[(日期, 值)]（舊到新）。1／5／20 日變化：價格用 %，殖利率與利差用 bp。
    位置：近 60 筆（含最新）中小於等於最新值的比例，和首頁同一種算法；不到 MIN_RANK 筆不算"""
    vals = [v for _, v in series]
    v = vals[-1]

    def chg(k):
        if len(vals) <= k:
            return None
        o = vals[-1 - k]
        if kind == "spread":
            return round(v - o)
        if kind == "yield":
            return round((v - o) * 100)
        return round((v / o - 1) * 100, 2) if o else None
    w = vals[-WINDOW:]
    run = 1
    while run < len(vals) and vals[-1 - run] == v:
        run += 1
    return {"date": series[-1][0], "value": round(v, dec), "d1": chg(1), "d5": chg(5), "d20": chg(20), "n": len(w),
            "pct": int(100 * sum(x <= v for x in w) / len(w) + 0.5) if len(w) >= MIN_RANK else None,
            "lo": min(w), "hi": max(w), "same": run, "series": [[d, x] for d, x in series[-WINDOW:]]}


def roll_info(it, contract, prev):
    """連續近月換月：Yahoo 的合約名稱和上一版不同時記下換月日。換月前後不是同一張合約，跨過那天的變化含換月價差"""
    dates = [d for d, _ in it["series"]]
    roll = (prev or {}).get("roll")
    if prev and prev.get("contract") and contract and prev["contract"] != contract:
        roll = {"from": prev["contract"], "date": it["date"]}
    if not roll or roll["date"] < dates[0]:
        return None
    return {**roll, "ago": sum(d > roll["date"] for d in dates)}


def build(now, prev, warn):
    """回傳 (輸出, 要讓流程失敗的訊息)"""
    old = {x["k"]: x for x in (prev or {}).get("items", [])}
    at, done = now.astimezone(TW).isoformat(timespec="seconds"), last_done(now)
    raw, items, errs = {}, [], []
    # 期交所參考匯率只在台股交易日公布：上一版的日期之後（到今天為止）沒有台股交易日，就不會有新資料，不連線、沿用上一版。
    # 2027-01-01 元旦 07:15 休市班去抓，期交所回 403，整班失敗並發通知，其實上一版 12/31 已是最新
    tw_keep = taifex_current(old, now.astimezone(TW).date())
    for src, fn in (("ust", ust), ("taifex", taifex)):
        if src == "taifex" and tw_keep:
            continue
        try:
            raw[src] = fn(now)
        except Exception as e:  # noqa: BLE001
            raw[src] = e
    t0 = time.monotonic()
    for k, g, name, note, src, sym, dec, kind in ITEMS:
        it = {"k": k, "g": g, "name": name, "note": note, "src": SRC_NAME[src], "sym": sym if src == "yahoo" else "", "dec": dec, "kind": kind}
        p = old.get(k)
        if src == "taifex" and tw_keep:
            it = {kk: v for kk, v in p.items() if kk not in ("err", "err_at")}   # 已是最新的一天：照舊，不算失敗
            it["lag"] = 0
            items.append((src, it))
            continue
        try:
            prov, contract = False, None
            if src == "yahoo":
                if time.monotonic() - t0 > BUDGET:
                    raise RuntimeError(f"Yahoo 已花超過 {BUDGET} 秒，這次不再抓")
                time.sleep(fetch_world.GAP)
                series, prov, contract = yahoo(sym, kind, dec, now)
            elif isinstance(raw[src], Exception):
                raise raw[src]
            elif src == "ust":
                series = ust_series(raw[src], sym)
            else:
                series = [(d, r[sym]) for d, r in sorted(raw[src].items()) if r.get(sym) is not None]
            if len(series) < 2:
                raise RuntimeError(f"{SRC_NAME[src]} {sym} 日資料不足（{len(series)} 筆）")
            if p and p.get("date") and series[-1][0] < p["date"]:
                raise RuntimeError(f"來源只給到 {series[-1][0]}，比已有的 {p['date']} 還舊")
            it.update(stats(series, kind, dec), prov=prov)
            if contract:
                it.update(contract=contract, roll=roll_info(it, contract, p))
            if src == "yahoo" and it["same"] >= STUCK:
                warn(f"國際行情 {name} 可能沒更新", RuntimeError(f"{sym} 連續 {it['same']} 個交易日收盤都是 {it['value']}"))
        except Exception as e:  # noqa: BLE001
            msg = f"{type(e).__name__}: {e}"[:300]
            it = {**(p or it), "err": msg, "err_at": at}   # 整組沿用上一版：數值、日期、百分位仍是同一天
            warn(f"國際行情 {name} 未更新", e)
        if it.get("date"):
            it["lag"] = lag_days(date.fromisoformat(it["date"]), done, tw_off if src == "taifex" else us_off)
        items.append((src, it))
    for src, label in SRC_NAME.items():
        xs = [it for s, it in items if s == src]
        if all(it.get("err") for it in xs):
            errs.append(f"{label}全部抓不到：{xs[0]['err']}")
        late = [f"{it['name']} {it['date']}" for it in xs if it.get("lag", 0) >= LAG_FAIL]
        if late:
            errs.append(f"{label}落後 {LAG_FAIL} 個交易日以上：{'、'.join(late)}")
    return {"updated_at": at, "window": WINDOW, "stuck": STUCK, "items": [it for _, it in items]}, errs


def update(warn, now=None):
    """fetch_data.py 每班呼叫；回傳要讓流程失敗的訊息清單（單項失敗只警告，整個來源失敗或落後太久才失敗）"""
    try:
        prev = json.loads(OUT.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        prev = None
    out, errs = build(now or datetime.now(timezone.utc), prev, warn)
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return errs


if __name__ == "__main__":
    for e in update(lambda t, e: print("WARN", t, e, file=sys.stderr)):
        print("ERROR", e)
