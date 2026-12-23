#!/usr/bin/env python3
"""Telegram 門檻提醒：讀 config/alerts.json 的門檻，檢查今天的資料，有觸發才推一則（21:00 融資班之後執行）。

只讀網站已產生的檔案（data/latest.json、data/map.json、data/trend.json），不另外連線抓資料。
資料日期不是今天的項目不檢查；同一天只推一次（記在 data/notified.json 的 "alerts"，由 save_notified.sh 提交）。
用法：python scripts/alerts.py [--dry-run]
"""
import json
import math
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from notify import DATA, SENT, SITE, esc, send, sent_log  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
TW = timezone(timedelta(hours=8))


def load(p):
    try:
        return json.loads(Path(p).read_text())
    except (OSError, ValueError):
        return None


def check(today, cfg, latest, mp, trend):
    """回傳觸發的項目（每項一行文字）"""
    t = today.isoformat()
    hits = []
    fut = (latest or {}).get("fut") or {}
    if cfg.get("fi_oi_change") is not None and fut.get("date") == t:
        fi = next((r for r in fut.get("inst", []) if r["name"] == "外資"), None)
        if fi and fi.get("fut_d") is not None and abs(fi["fut_d"]) >= cfg["fi_oi_change"]:
            hits.append(f"外資台指淨未平倉單日{'增加' if fi['fut_d'] > 0 else '減少'} {abs(fi['fut_d']):,} 口（門檻 {cfg['fi_oi_change']:,}），目前 {fi['fut']:+,} 口")
    b = (mp or {}).get("basis") or {}
    if cfg.get("basis_below") is not None and b.get("date") == t and b.get("basis") is not None and b["basis"] <= cfg["basis_below"]:
        hits.append(f"逆價差 {b['basis']:+.1f} 點（{b['near']['name']}－加權，門檻 {cfg['basis_below']}）")
    rows = [r for r in (trend or {}).get("rows", []) if r.get("index") and r.get("vix")]
    if len(rows) >= 2 and rows[-1]["date"] == t:
        a, c = rows[-2], rows[-1]
        if cfg.get("vix_jump") is not None and c["vix"] - a["vix"] >= cfg["vix_jump"]:
            hits.append(f"台指 VIX 單日 +{c['vix'] - a['vix']:.2f}（{a['vix']:.2f}→{c['vix']:.2f}，門檻 +{cfg['vix_jump']}）")
        if cfg.get("sigma_break") is not None:
            sig = a["vix"] / 100 / math.sqrt(252)
            ret = c["index"] / a["index"] - 1
            if abs(ret) > cfg["sigma_break"] * sig:
                hits.append(f"加權指數 {ret * 100:+.2f}%，超過前一天 VIX 換算的 ±{cfg['sigma_break']}σ（±{cfg['sigma_break'] * sig * 100:.2f}%）")
    return hits


def main():
    dry = "--dry-run" in sys.argv
    today = datetime.now(TW).date()
    cfg = load(ROOT / "config" / "alerts.json") or {}
    hits = check(today, cfg, load(DATA / "latest.json"), load(DATA / "map.json"), load(DATA / "trend.json"))
    if not hits:
        print("門檻提醒：今天沒有觸發")
        return
    text = "\n".join([f"<b>🔔 門檻提醒（{today.month}/{today.day}）</b>"] + [f"• {esc(h)}" for h in hits] +
                     [f'<a href="{SITE}#map">今日交易地圖</a>（門檻在 config/alerts.json）'])
    if dry:
        print(text)
        return
    log = sent_log()
    if log.get("alerts") == today.isoformat():
        print("門檻提醒今天已送出，略過")
        return
    token, chat = os.environ.get("TELEGRAM_BOT_TOKEN"), os.environ.get("TELEGRAM_CHAT_ID")
    if not token or not chat:
        print("::warning title=門檻提醒未送出::沒有設定 TELEGRAM_BOT_TOKEN／TELEGRAM_CHAT_ID")
        return
    try:
        send(token, chat, text)
    except Exception as e:  # noqa: BLE001
        print(f"::error title=門檻提醒未送出::{e}")
        return
    log["alerts"] = today.isoformat()
    SENT.write_text(json.dumps(log, ensure_ascii=False, sort_keys=True) + "\n")
    print("門檻提醒已送出：" + "；".join(hits))


if __name__ == "__main__":
    main()
