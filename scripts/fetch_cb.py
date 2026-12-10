"""可轉換公司債（國內轉換債）：新發行、轉換（餘額減少）、潛在稀釋。

來源：櫃買中心 OpenAPI bond_ISSBD5_data「轉(交)換債發行資料」（每日），每檔一列：發行總額、目前餘額、
最近餘額變動日與原因、發行時轉換價格、轉換期間、賣回權日期與價格。只留標的為上市櫃普通股的轉換債。
每天把各檔「目前餘額」快取在 data/cb/YYYYMMDD.json（保留 DAYS 天），用來算近 N 個交易日的餘額減少。

注意：轉換價格只有「發行時」的數字；之後除權息、增資會依公式調降，所以價內外程度與換股數都是估算。
輸出 data/cb.json。
"""
import json
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data" / "cb"
OUT = ROOT / "data" / "cb.json"
DAYS = 21
NEW_DAYS = 60          # 幾天內發行的算「新發行」
RECENT_DAYS = 30       # 最近餘額變動在幾天內


def fnum(s):
    try:
        return float(str(s).replace(",", "").strip())
    except ValueError:
        return None


def ymd(s):
    s = str(s or "").strip()
    return f"{s[:4]}-{s[4:6]}-{s[6:8]}" if len(s) == 8 and s.isdigit() else None


def reason(s):
    """最近餘額變動原因；「無變動」「N/A」之類視為沒有變動"""
    s = str(s or "").strip().rstrip("。")
    return "" if s.upper() in ("", "無", "無變動", "N/A", "NA", "不適用", "-") else s


def fetch(get_json):
    rows = get_json("https://www.tpex.org.tw/openapi/v1/bond_ISSBD5_data")
    if len(rows) < 200:
        raise RuntimeError(f"轉換債發行資料只有 {len(rows)} 筆")
    days = {r.get("Date") for r in rows}
    if len(days) != 1:
        raise RuntimeError(f"轉換債發行資料日期不一致：{sorted(days)[:3]}")
    return ymd(days.pop()), rows


def update(get_json, quotes, today):
    """quotes：{代號: {name, market, close, pct, volume, issued}}；issued＝已發行股數"""
    d, raw = fetch(get_json)
    if not d:
        raise RuntimeError("轉換債發行資料沒有日期")
    snap = {}
    rows = []
    for r in raw:
        cb, sc = str(r.get("BondCode", "")).strip(), str(r.get("IssuerCode", "")).strip()
        q = quotes.get(sc)
        if not cb or not q:
            continue   # 私募或標的不是上市櫃股票
        issue, out = fnum(r.get("IssueAmount")) or 0, fnum(r.get("OutstandingAmount")) or 0
        snap[cb] = out
        px = fnum(r.get("Conversion/ExchangePriceAtIssuance"))
        px = px if px and px > 0 else None
        issued = q.get("issued")
        rows.append({
            "cb": cb, "short": str(r.get("ShortName", "")).strip(), "code": sc, "name": q["name"], "market": q["market"],
            "close": q["close"], "pct": q["pct"], "volume": q["volume"],
            "issue_d": ymd(r.get("IssueDate")), "mature": ymd(r.get("MaturityDate")),
            "issue": round(issue / 1e8, 2), "out": round(out / 1e8, 2),
            "conv_px": px, "conv_from": ymd(r.get("Conversion/ExchangePeriodStartDate")),
            "conv_to": ymd(r.get("Conversion/ExchangePeriodEndDate")),
            "put_d": ymd(r.get("PutOptionDate")), "put_px": fnum(r.get("PutOptionPrice")) or None,
            "chg_d": ymd(r.get("OutstandingChangeDate")), "chg": reason(r.get("OutstandingChangeDescription")),
            "done_pct": round((1 - out / issue) * 100, 1) if issue else None,
            "prem": round((q["close"] / px - 1) * 100, 1) if px and q.get("close") else None,
            # 剩餘餘額全部轉換可換的股數占已發行股數（面額 100 元，換股數＝面額÷轉換價格）
            "dil": round(out / px / issued * 100, 2) if px and issued else None,
        })
    if len(rows) < 150:
        raise RuntimeError(f"標的為上市櫃股票的轉換債只有 {len(rows)} 檔")

    CACHE.mkdir(parents=True, exist_ok=True)
    (CACHE / f"{d.replace('-', '')}.json").write_text(json.dumps(snap, separators=(",", ":")))
    files = sorted(CACHE.glob("*.json"), reverse=True)
    for p in files[DAYS:]:
        p.unlink()
    files = files[:DAYS]
    hist = [json.loads(p.read_text()) for p in files]
    first = files[-1].stem
    t = today.isoformat()
    new_cut = (today - timedelta(days=NEW_DAYS)).isoformat()
    rec_cut = (today - timedelta(days=RECENT_DAYS)).isoformat()
    for r in rows:
        old = next((h[r["cb"]] for h in reversed(hist) if r["cb"] in h), None)   # 快取裡最早的一天
        r["d_out"] = round((snap[r["cb"]] - old) / 1e8, 2) if old is not None else None
        r["new"] = int(bool(r["issue_d"]) and r["issue_d"] >= new_cut)
        r["soon"] = int(bool(r["issue_d"]) and r["issue_d"] > t)
        r["recent"] = int(bool(r["chg_d"]) and r["chg_d"] >= rec_cut and r["chg"] not in ("發行", ""))
    rows.sort(key=lambda r: r["cb"])
    return_val = {"date": d, "since": f"{first[:4]}-{first[4:6]}-{first[6:]}", "hist_days": len(hist),
                  "new_days": NEW_DAYS, "recent_days": RECENT_DAYS, "rows": rows}
    OUT.write_text(json.dumps(return_val, ensure_ascii=False, separators=(",", ":")))
    return return_val
