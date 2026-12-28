@echo off
REM 성인 신작 보충 알림(작업 스케줄러 '웹툰 성인 신작 확인' 매일 16:00 전용 — run_adult_newcheck.vbs가 창 없이 부름)
REM 요일연재 성인작 중 오늘 무료/유료·시리즈 다운수를 못 받은 게 있으면 윈도우 알림 → 디버그 크롬 성인 인증되면 그것만 받아 올림(23시까지)
cd /d "%~dp0.."
set NODE_EXE=C:\Program Files\nodejs\node.exe
if not exist "%NODE_EXE%" set NODE_EXE=node
"%NODE_EXE%" scripts\adult_newcheck.js >> scripts\adult_newcheck.log 2>&1
