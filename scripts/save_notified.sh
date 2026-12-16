#!/usr/bin/env bash
# 推送成功後提交 data/notified.json（各時段最後一次推送成功的日期），讓之後的時段知道要不要補發。
# 沒有變動就不提交；推到 main 不會觸發新的執行。
set -e
git add data/notified.json 2>/dev/null || exit 0
git diff --cached --quiet && exit 0
git commit -q -m "data: 記錄 Telegram 推送 $(TZ=Asia/Taipei date +%F)"
for i in 1 2 3; do
  git pull -q --rebase -X theirs origin main && git push -q && exit 0
  sleep $((i * 5))
done
echo "::warning title=推送紀錄未提交::data/notified.json 沒能推上 main，之後的補發判斷可能重複送出"
