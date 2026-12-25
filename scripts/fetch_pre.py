"""盤前速覽（台灣時間 07:15，由 cron-job.org 觸發）：期貨夜盤、匯率、今日事件。

資料來源（皆為官方公開資料）：
  - 夜盤       期交所 futDataDown（交易時段＝盤後）。期交所把「前一晚 15:00～隔天 05:00」的夜盤記在隔天的交易日，
               所以今天早上查「今天」的日期就是昨晚的夜盤；漲跌是相對前一個交易日的結算價
  - 夜盤三大法人 期交所 futContractsDateAhDown（臺股期貨）、callsAndPutsDateAhDown（臺指選擇權）：盤後交易時段的
               自營商、投信、外資交易口數與金額（夜盤只有交易量，沒有未平倉）；同樣記在隔天的交易日
  - 股期夜盤   期交所 futDataDown（commodity_id=all，交易時段＝盤後）；目前只有少數股票期貨有夜盤，
               溢價＝夜盤收盤相對前一日現貨收盤價（當天除息者先扣現金股利）
  - 期現價差   data/sfut.json（前一交易日 17:00 股票期貨流程用期貨最後最佳買賣價對現貨收盤價、扣除成本後仍有價差的標的）
  - 匯率       期交所 dailyFXRateDown（每日外幣參考匯率，最近一個交易日）
  - 今日事件   data/events.json（除權息）、data/daytrade.json（處置、暫停先賣後買）、data/latest.json（選擇權結算日）
  - 國際市場   fetch_world（Yahoo Finance／Nasdaq.com，非官方介面）：美歐亞指數、美股期貨、債息匯率原物料、台積電 ADR 與相關美股
手動執行（休市日或夜盤還沒出）時，夜盤改用最近一個有資料的交易日並標明日期；排程執行則一定要當天的夜盤。
抓不到夜盤就丟 NotPublished，由排程決定要不要等；不用替代數字。
夜盤三大法人、股票期貨夜盤、國際市場抓取失敗時，舊資料連同日期放在 failed（網頁標示過期），本欄維持空白。輸出 data/pre.json。
"""
import json
import time
from datetime import timedelta
from pathlib import Path

import fetch_fut

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = DATA / "pre.json"
NIGHT = [("TX", "臺股期貨"), ("MTX", "小型臺指"), ("TE", "電子期貨"), ("TF", "金融期貨")]
FX = [("美元／新台幣", "USD/TWD"), ("美元／日幣", "USD/JPY"), ("美元／人民幣", "USD/CNY"), ("歐元／美元", "EUR/USD")]
FX_DAYS = 5


def night(d):
    """各契約近月的夜盤行情；近月＝當天有盤後成交的最近月份（不含週契約）"""
    out = []
    for code, name in NIGHT:
        rows = fetch_fut.day_rows("futDataDown", f"down_type=1&commodity_id={code}&commodity_id2=&{fetch_fut.rng(d)}", d, f"{code} 夜盤")
        rows = [r for r in rows if r["契約"] == code and r["交易時段"] == "盤後" and r["到期月份(週別)"].strip().isdigit()]
        if not rows:
            raise fetch_fut.NotPublished(f"期交所 {d} {code} 夜盤尚未公布")
        traded = [r for r in rows if fetch_fut.fnum(r["收盤價"]) is not None]
        if not traded:
            if code == "TX":   # 台指期夜盤不可能整晚沒成交，視為資料還沒齊
                raise fetch_fut.NotPublished(f"期交所 {d} {code} 夜盤尚未公布（各月份都沒有收盤價）")
            # 已公布、但整晚 0 口成交（例如金融期冷門）：照實標示無成交，不卡住整個盤前
            r = min(rows, key=lambda r: r["到期月份(週別)"])
            out.append({"code": code, "name": name, "month": r["到期月份(週別)"].strip(), "open": None, "high": None,
                        "low": None, "close": None, "change": None, "pct": None, "volume": 0, "no_trade": True})
            continue
        rows = traded
        r = min(rows, key=lambda r: r["到期月份(週別)"])
        close, chg = fetch_fut.fnum(r["收盤價"]), fetch_fut.fnum(r["漲跌價"])
        out.append({"code": code, "name": name, "month": r["到期月份(週別)"].strip(), "open": fetch_fut.fnum(r["開盤價"]),
                    "high": fetch_fut.fnum(r["最高價"]), "low": fetch_fut.fnum(r["最低價"]), "close": close, "change": chg,
                    "pct": round(chg / (close - chg) * 100, 2) if chg is not None and close - chg else None,
                    "volume": int(fetch_fut.fnum(r["成交量"]) or 0)})
    return out


def stock_night(d):
    """股票期貨夜盤（目前只有少數標的有夜盤）：每個標的取夜盤成交量最多的商品與月份；
    商品清單用 17:00 股票期貨流程快取的 data/sfut/products.json，沒有就向期交所抓"""
    import fetch_sfut
    try:
        prods = {k: tuple(v) for k, v in json.loads(fetch_sfut.PRODUCTS.read_text(encoding="utf-8"))["products"].items()}
    except (OSError, ValueError, KeyError):
        from fetch_data import get_text
        prods = fetch_sfut.products(get_text, d)
    rows = fetch_fut.day_rows("futDataDown", f"down_type=1&commodity_id=all&commodity_id2=&{fetch_fut.rng(d)}", d, "全部期貨夜盤")
    by = {}
    for r in rows:
        k, m = r["契約"].strip(), r["到期月份(週別)"].strip()
        if r["交易時段"] != "盤後" or not k.endswith("F") or k[:-1] not in prods or not (m.isdigit() and len(m) == 6):
            continue
        code, name, sh = prods[k[:-1]]
        v = int(fetch_fut.fnum(r["成交量"]) or 0)
        b = by.setdefault(code, {"code": code, "name": name, "lots": 0.0, "best": None})
        b["lots"] += v * sh / 1000
        if fetch_fut.fnum(r["收盤價"]) is not None and (b["best"] is None or (v, sh) > b["best"][0]):
            b["best"] = ((v, sh), k, r)
    if not by:
        raise RuntimeError(f"期交所 {d} 全部期貨行情裡沒有任何股票期貨夜盤資料列")
    # 今天除息的標的：期交所的漲跌已對除息後參考價計算，溢價也改用「前一日收盤－現金股利」
    ex = {x["code"]: x["cash"] for x in (read("events.json") or {}).get("exright", []) if x["d"] == d.isoformat() and x.get("cash")}
    out = []
    for b in sorted(by.values(), key=lambda b: -b["lots"]):
        spot = tw_close(b["code"])
        if spot and b["code"] in ex:
            spot = round(spot - ex[b["code"]], 4)
        if b["best"] is None:
            out.append({"code": b["code"], "name": b["name"], "no_trade": True, "lots": 0, "spot": spot})
            continue
        (v, _), k, r = b["best"]
        close, chg = fetch_fut.fnum(r["收盤價"]), fetch_fut.fnum(r["漲跌價"])
        out.append({"code": b["code"], "name": b["name"], "fut": k, "month": r["到期月份(週別)"].strip(), "close": close, "change": chg,
                    "pct": round(chg / (close - chg) * 100, 2) if chg is not None and close - chg else None,
                    "high": fetch_fut.fnum(r["最高價"]), "low": fetch_fut.fnum(r["最低價"]), "volume": v, "lots": round(b["lots"]),
                    "spot": spot, "ex_cash": ex.get(b["code"]), "prem": round((close / spot - 1) * 100, 2) if spot else None})
    return out


INST_ORDER = [("外資及陸資", "外資"), ("投信", "投信"), ("自營商", "自營商")]


def night_inst(d):
    """夜盤三大法人：臺股期貨多空交易口數、臺指選擇權買賣權交易口數（金額由千元換成億元）"""
    amt = lambda v: round((fetch_fut.fnum(v) or 0) / 1e5, 2)  # noqa: E731
    lots = lambda v: int(fetch_fut.fnum(v) or 0)  # noqa: E731
    fr = fetch_fut.day_rows("futContractsDateAhDown", f"{fetch_fut.rng(d)}&commodityId=TXF", d, "臺股期貨夜盤三大法人")
    fr = {r["身份別"]: r for r in fr if r.get("商品名稱") == "臺股期貨"}
    time.sleep(3)
    orows = fetch_fut.day_rows("callsAndPutsDateAhDown", f"{fetch_fut.rng(d)}&commodityId=TXO", d, "臺指選擇權夜盤三大法人")
    orows = {(r["買賣權別"], r["身份別"]): r for r in orows if r.get("商品名稱") == "臺指選擇權"}
    fut, opt = [], []
    for key, label in INST_ORDER:
        r = fr.get(key)
        c, p = orows.get(("CALL", key)), orows.get(("PUT", key))
        if not r or not c or not p:
            raise RuntimeError(f"期交所 {d} 夜盤三大法人缺少「{key}」的{'期貨' if not r else '選擇權'}資料")
        fut.append({"name": label, "long": lots(r["多方交易口數"]), "short": lots(r["空方交易口數"]),
                    "net": lots(r["多空交易口數淨額"]), "net_amt": amt(r["多空交易契約金額淨額(千元)"])})
        opt.append({"name": label, **{f"{k}_{f}": v for k, x in (("call", c), ("put", p)) for f, v in (
            ("b", lots(x["買方交易口數"])), ("s", lots(x["賣方交易口數"])),
            ("net", lots(x["交易口數買賣淨額"])), ("amt", amt(x["交易契約金額買賣淨額(千元)"])))}})
    return {"fut": fut, "opt": opt}


def fx(d):
    rows = fetch_fut.get_csv("dailyFXRateDown", f"queryStartDate={d - timedelta(days=21):%Y/%m/%d}&queryEndDate={d:%Y/%m/%d}")
    rows = [fetch_fut.clean(r) for r in rows if fetch_fut.clean(r).get("日期")]
    rows.sort(key=lambda r: r["日期"])
    if len(rows) < 2:
        raise RuntimeError("期交所匯率資料不足")
    rows = rows[-(FX_DAYS + 1):]
    out = []
    for k, label in FX:
        vals = [fetch_fut.fnum(r[k]) for r in rows]
        out.append({"pair": label, "name": k, "dates": [r["日期"].replace("/", "-") for r in rows[1:]], "values": vals[1:],
                    "change": round(vals[-1] - vals[-2], 4) if None not in vals[-2:] else None})
    return out


def read(name):
    try:
        return json.loads((DATA / name).read_text())
    except (OSError, ValueError):
        return None


def events(d):
    t = d.isoformat()
    ev = read("events.json") or {}
    dt = read("daytrade.json") or {}
    latest = read("latest.json") or {}
    exr = [x for x in ev.get("exright", []) if t <= x["d"] <= (d + timedelta(days=7)).isoformat()]
    flags = {}
    if dt.get("next_day") == t:
        for r in dt.get("rows", []):
            for f in r["flags"]:
                if f in ("處置", "暫停先賣後買"):
                    flags.setdefault(f, []).append({"code": r["code"], "name": r["name"], "market": r["market"]})
    # 結算日：期交所資料的到期日是今天；或到期日已過、但期貨資料日之後一直沒有交易日（颱風、臨時休市），
    # 這時期交所會延到下一個交易日（今天）結算
    fut = latest.get("fut") or {}
    settle = []
    for s in (fut.get("opt") or {}).get("series", []):
        if s.get("exp") == t:
            settle.append(s["label"])
        elif s.get("exp") and fut.get("date", "") < s["exp"] < t:
            settle.append(f"{s['label']}（遇休市延後）")
    return {"exright": exr, "flags": flags, "flags_from": dt.get("date") if dt.get("next_day") == t else None,
            "settle": settle, "stock_date": latest.get("date")}


def tw_close(code):
    files = sorted((DATA / "quotes").glob("*.json"))
    return (json.loads(files[-1].read_text()).get(code) or [None])[0] if files else None


def session_start(nd):
    """夜盤記在 nd 交易日，實際是 nd 的前一個交易日晚上開盤；前一個交易日取自行情快取（data/quotes）"""
    days = sorted(f.stem for f in (DATA / "quotes").glob("*.json") if f.stem < f"{nd:%Y%m%d}")
    return f"{days[-1][:4]}-{days[-1][4:6]}-{days[-1][6:]}" if days else None


ARB_KEYS = ("code", "name", "arb", "arb_days", "gap", "cost", "edge", "close", "pct", "fpct", "bid", "ask", "fut", "ca")


def arb_watch(nd, sn):
    """期現價差留意：17:00 股票期貨流程算好的 data/sfut.json（夜盤開盤前那個交易日的收盤）裡標示的標的。
    資料日期對不上（前一天 17:00 沒跑成）就不列，不拿更舊的資料充數。"""
    sf = read("sfut.json")
    want = session_start(nd)
    if not sf or not want or sf.get("date") != want:
        return {"date": sf.get("date") if sf else None, "want": want, "rows": None}
    night = {r["code"]: r for r in (sn or []) if not r.get("no_trade")}
    rows = []
    for r in sf["rows"]:
        if r.get("arb"):
            x = {k: r.get(k) for k in ARB_KEYS}
            if r["code"] in night:
                x["night_prem"] = night[r["code"]].get("prem")
            rows.append(x)
    rows.sort(key=lambda r: (-r["arb_days"], -r["edge"]))
    return {"date": sf["date"], "want": want, "rows": rows, "rule": sf.get("arb_rule")}


SECTION_NAME = {"night_inst": "夜盤三大法人", "stock_night": "股票期貨夜盤", "world": "國際市場"}


def stale_from(prev, key):
    """上一版 pre.json 裡這一段的資料與它的夜盤日期；上一版本身也是沿用的，就往回接（不會越接越新）"""
    if not prev:
        return None, None
    f = (prev.get("failed") or {}).get(key)
    if f:
        return f.get("prev"), f.get("prev_night")
    return prev.get(key), prev.get("night_date") if prev.get(key) is not None else None


def build(d, now, warn, fallback=False, may_wait=lambda: False, prev=None):
    """夜盤記在「下一個交易日」：今天早上查今天的日期＝昨晚的夜盤。
    fallback＝True（手動執行）：今天沒有時先往後找（休市日時最新一晚的夜盤記在下一個交易日），再往前找。
    夜盤三大法人、股票期貨夜盤、國際市場「抓取失敗」（例外）時，該欄位仍是 None（推播與其他程式不會把舊資料當今天的），
    上一版的資料連同日期與錯誤放在 failed[欄位]，網頁顯示為過期資料。尚未公布（NotPublished）不算失敗。"""
    import fetch_world
    failed = {}

    def fail(key, e):
        data, night = stale_from(prev, key)
        failed[key] = {"error": f"{type(e).__name__}: {e}"[:300], "at": now, "prev": data, "prev_night": night}

    cands = [d]
    if fallback:
        cands += [d + timedelta(days=k) for k in range(1, 8)] + [d - timedelta(days=k) for k in range(1, 11)]
    nd, nt = d, None
    for c in cands:
        if c.weekday() >= 5:
            continue
        try:
            nt, nd = night(c), c
            break
        except fetch_fut.NotPublished:
            if not fallback:
                raise
    if nt is None:
        raise fetch_fut.NotPublished(f"期交所 {d} 前後都沒有夜盤資料")
    # 夜盤三大法人：獨立處理，抓不到不影響夜盤行情與其他盤前資料
    try:
        ni = night_inst(nd)
    except fetch_fut.NotPublished as e:
        if may_wait():   # 排程還可以等：整個盤前 5 分鐘後重試
            raise
        warn("夜盤三大法人尚未公布", e)   # 網頁顯示尚未公布
        ni = None
    except Exception as e:  # noqa: BLE001
        msg = f"{type(e).__name__}: {e}"
        print(f"夜盤三大法人失敗：{msg}")
        print("::error title=夜盤三大法人未產生::" + msg[:500].replace("\n", " "))
        ni = None
        fail("night_inst", e)
    # 股票期貨夜盤：獨立處理，抓不到不影響其他盤前資料
    try:
        sn = stock_night(nd)
    except Exception as e:  # noqa: BLE001
        warn("股票期貨夜盤抓取失敗", e)
        sn = None
        fail("stock_night", e)
    try:
        aw = arb_watch(nd, sn)
        if aw["rows"] is None:
            warn("期現價差留意未列出", f"股票期貨資料是 {aw['date']}，不是夜盤前一個交易日 {aw['want']}")
    except Exception as e:  # noqa: BLE001
        warn("期現價差留意未列出", e)
        aw = None
    fxs = fx(d)
    try:
        world = fetch_world.build(warn, tw_close("2330"), fxs[0]["values"][-1])
    except Exception as e:  # noqa: BLE001
        warn("國際市場抓取失敗", e)
        world = None
        fail("world", e)
    out = {"date": d.isoformat(), "night_date": nd.isoformat(), "night_from": session_start(nd), "updated_at": now, "night": nt, "night_inst": ni, "stock_night": sn, "arb": aw, "fx": fxs,
           "events": events(d), "world": world}
    if failed:
        out["failed"] = failed
    return out


def write(v):
    OUT.write_text(json.dumps(v, ensure_ascii=False, separators=(",", ":")))
