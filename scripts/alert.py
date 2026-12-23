#!/usr/bin/env python3
"""失敗通知：把失敗原因推到 Telegram（GitHub 寄的失敗信不寫原因，原因只在 Actions 頁的 Annotations）。

用法：
  python scripts/alert.py daily      daily-update 失敗時：讀 data/status.json 的錯誤訊息
  python scripts/alert.py watchdog   看門狗失敗時：讀 check_fresh.py 寫的 data/watchdog.txt
環境變數：TELEGRAM_BOT_TOKEN、TELEGRAM_CHAT_ID（GitHub Secrets）、RUN_URL（這次執行的網址）、SLOT（這次負責的工作）
金鑰沒設就只印警告、不讓流程再失敗一次。只用標準函式庫。
"""
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from notify import DATA, SITE, esc, send  # noqa: E402

SLOT_NAME = {"pre": "07:15 盤前", "fut": "15:15 期貨", "stock": "17:00 股票", "margin": "21:00 融資"}


def message(kind):
    run = os.environ.get("RUN_URL", "")
    if kind == "watchdog":
        try:
            why = (DATA / "watchdog.txt").read_text().strip()
        except OSError:
            why = "看門狗失敗，原因沒寫出來"
        head = "⚠️ 看板自動更新可能停了"
    else:
        slot = os.environ.get("SLOT", "")
        try:
            st = json.loads((DATA / "status.json").read_text())
            why = st.get("error") if st.get("ok") is False else None
        except (OSError, ValueError):
            why = None
        why = why or "資料抓取以外的步驟失敗（例如提交或部署），請看執行頁"
        head = f"❌ 看板更新失敗（{SLOT_NAME.get(slot, slot or '手動執行')}）"
    lines = [f"<b>{esc(head)}</b>", esc(why[:600])]
    if run:
        lines.append(f'<a href="{esc(run)}">執行紀錄</a>・<a href="{SITE}">看板</a>')
    return "\n".join(lines)


def main():
    kind = sys.argv[1] if len(sys.argv) > 1 else "daily"
    text = message(kind)
    if "--dry-run" in sys.argv:
        print(text)
        return
    token, chat = os.environ.get("TELEGRAM_BOT_TOKEN"), os.environ.get("TELEGRAM_CHAT_ID")
    if not token or not chat:
        print("::warning title=失敗通知未送出::沒有設定 TELEGRAM_BOT_TOKEN／TELEGRAM_CHAT_ID")
        return
    try:
        send(token, chat, text)
        print("失敗通知已送出")
    except Exception as e:  # noqa: BLE001
        print(f"::error title=失敗通知未送出::{e}")


if __name__ == "__main__":
    main()
