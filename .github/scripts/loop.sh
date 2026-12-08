#!/bin/bash
# 1분마다 확인 (GitHub 예약 실행이 몇 시간씩 안 와서). 할 게 있으면 ai.yml 을 한 번에 하나씩 부름.
#  - 디엠 · 피드 반응: 매분
#  - 먼저 연락 · 게시물 · 상태메시지 · 지금 · 노래: 예전처럼 20분에 한 번만 따져 봄 (자주 따지면 너무 자주 보내서)
#  - ai.yml 이 돌거나 기다리는 중이면 안 부름 (채팅 답장 실행을 밀어내지 않게)
END=$(( $(date +%s) + ${LOOP_MIN:-330} * 60 ))
SLOW=0
COT=0; [ -f data/chars.json ] && COT=1
echo "1분마다 확인 시작"
while [ "$(date +%s)" -lt $(( END - 75 )) ]; do
  git fetch -q --depth=1 origin main 2>/dev/null && git reset -q --hard FETCH_HEAD 2>/dev/null
  busy=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/ai.yml/runs?per_page=5" --jq '[.workflow_runs[] | select(.status != "completed")] | length' 2>/dev/null || echo 1)
  if [ "$busy" = "0" ]; then
    out=$(mktemp)
    python .github/scripts/ai.py tick --out "$out" >/dev/null 2>&1 || true
    now=$(date +%s); kinds="dm feed"
    [ $(( now - SLOW )) -ge 1200 ] && kinds="dm feed nudge post status now song"
    for k in $kinds; do
      if [ "$k" = nudge ]; then v=$(grep -m1 '^go=' "$out" | cut -d= -f2-); [ "$v" = 1 ] || v=''
        [ -n "$v" ] && [ $COT = 1 ] && v=$(grep -m1 '^char=' "$out" | cut -d= -f2-)
      else v=$(grep -m1 "^$k=" "$out" | cut -d= -f2-); [ "$v" = 0 ] && v=''; fi
      [ -z "$v" ] && continue
      if [ $COT = 1 ] && [ "$v" != 1 ]; then arg="$k:$v"; else arg="$k"; fi
      gh workflow run ai.yml --ref main -f k="$arg" >/dev/null 2>&1 && echo "$(date +%H:%M) $k"
      break
    done
    [ $(( now - SLOW )) -ge 1200 ] && SLOW=$now
    rm -f "$out"
  fi
  sleep 60
done
echo "이번 실행 끝"
