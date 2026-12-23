#!/usr/bin/env python3
"""看門狗：檢查 data/status.json（每次 daily-update 結束都會寫）是不是太久沒更新。

cron-job.org 每天 07:15、15:15、17:00、21:00 觸發（休市日也會觸發，只是很快結束），兩班之間最長約 10～11 小時
（21:00 那班最晚約 22:00 結束 → 隔天 07:15 那班）。超過 MAX_HOURS（預設 12）就失敗，由 watchdog.yml 推 Telegram。
這是唯一能抓到「cron-job.org 完全沒觸發」（例如權杖 2027-10-26 到期）的檢查：那時 daily-update 根本不會執行，也就不會寄失敗信。
只讀檔案、不連線。
"""
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
TW = timezone(timedelta(hours=8))


def check(now=None, max_hours=None):
    now = now or datetime.now(TW)
    max_hours = max_hours or float(os.environ.get("MAX_HOURS", "12"))
    try:
        st = json.loads((DATA / "status.json").read_text())
        at = datetime.fromisoformat(st["at"])
    except (OSError, ValueError, KeyError) as e:
        return f"data/status.json 讀不到（{type(e).__name__}），無法確認自動更新有沒有在跑"
    hours = (now - at).total_seconds() / 3600
    if hours > max_hours:
        return (f"最後一次自動更新在 {at:%m/%d %H:%M}（台北時間），已經 {hours:.1f} 小時沒有執行（門檻 {max_hours:g} 小時）。"
                "請檢查 cron-job.org 的 4 個排程與 GitHub 權杖（2027-10-26 到期）。")
    print(f"OK 最後一次自動更新 {at:%m/%d %H:%M}，{hours:.1f} 小時前（門檻 {max_hours:g} 小時）")
    return None


if __name__ == "__main__":
    err = check()
    if err:
        (DATA / "watchdog.txt").write_text(err)
        print("::error title=自動更新可能停了::" + err)
        sys.exit(1)
