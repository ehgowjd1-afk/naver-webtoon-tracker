@echo off
REM 네이버웹툰 트래커 - GitHub 예약 수집(collect.yml) 대타. 작업 스케줄러 '웹툰 자동수집 대타'가 매일 18:00에 부름(놓치면 PC 켜질 때).
REM 오늘 몫이 이미 올라와 있으면 바로 끝남. 안 올라와 있으면 이 PC에서 같은 수집(40분쯤)을 돌려 같은 커밋 이름으로 올림 -> 늦게 뜬 GitHub 실행은 스킵.
REM 기록: scripts\fallback_last_run.log
cd /d "%~dp0.."
set NODE_EXE=C:\Program Files\nodejs\node.exe
if not exist "%NODE_EXE%" set NODE_EXE=node
"%NODE_EXE%" scripts\collect_fallback.js >> scripts\fallback_last_run.log 2>&1
