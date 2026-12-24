#!/usr/bin/env python3
"""證交所休市日（data/archive/market_holidays.json 累積保存）。

證交所假日表 API（holidaySchedule）只給「一個年度」：2026-12 月底它已經改成回傳 2027 年（116 年）的表，
2026-12-25 行憲紀念日不在裡面，舊程式就把 12/25 當成交易日（當沖觀察的「下一個交易日」算成 12/25，週一盤前處置名單因此不列）。
這裡把每次抓到的休市日併進存檔（只增不刪），查詢時用「存檔＋這次抓到的」；查的日期所在年份兩邊都沒有，就發警告，不默默當成交易日。
只用標準函式庫。
"""
import json
import sys
from datetime import date
from pathlib import Path

URL = "https://www.twse.com.tw/rwd/zh/holidaySchedule/holidaySchedule?response=json"
FILE = Path(__file__).resolve().parent.parent / "data" / "archive" / "market_holidays.json"


def _load():
    try:
        v = json.loads(FILE.read_text(encoding="utf-8"))
        return v.get("off", {}), set(v.get("years", []))
    except (OSError, ValueError):
        return {}, set()


def off_days(get_json, need=None):
    """回傳休市日集合（YYYY-MM-DD）。need：要查的日期，所在年份沒有任何資料就警告。
    假日表抓不到時用存檔；存檔也沒有那一年就丟錯（呼叫端原本就會在抓不到時失敗）"""
    off, years = _load()
    fetched = None
    try:
        j = get_json(URL)
        if str(j.get("stat")).upper() != "OK" or not j.get("data"):
            raise RuntimeError("證交所假日表抓不到")
        fetched = {r[0]: r[1] for r in j["data"] if "開始交易" not in r[1] and "最後交易" not in r[1]}
        fy = {r[0][:4] for r in j["data"]}
        if fetched.items() - off.items() or fy - years:
            off.update(fetched)
            years |= fy
            FILE.parent.mkdir(parents=True, exist_ok=True)
            FILE.write_text(json.dumps({"years": sorted(years), "off": dict(sorted(off.items()))}, ensure_ascii=False, indent=1), encoding="utf-8")
    except Exception as e:  # noqa: BLE001
        if not off:
            raise
        print(f"WARN 證交所假日表這次抓不到，改用存檔：{e}", file=sys.stderr)
    if need is not None and str(need.year) not in years:
        msg = f"證交所假日表沒有 {need.year} 年的資料（API 只給一個年度），{need} 是否休市無法確認，暫時當成交易日"
        print(f"WARN {msg}", file=sys.stderr)
        print(f"::warning title=假日表缺年份::{msg}")
    return set(off)


def is_off(get_json, d: date):
    return d.isoformat() in off_days(get_json, d)
