/* 네이버웹툰 앱 「랭킹」 화면(2026-12-10 앱 2.50.0 업데이트로 홈 요일 탭 줄에 생김) 중
 *   결제 많은(전체·여성·남성) · 상위 1%(전체·여성·남성) · 매주 보는(전체·여성·남성) · 관심 상승(연재·완결) 각 TOP 50을
 *   USB로 연결한 안드로이드 폰 화면에서 읽어 저장. 장르 인기·요일 인기·주간 인기는 이미 받는 것(앱 장르 주간·요일별 앱·앱 주간)과
 *   같아서 뺌(사용자 결정 2026-12-10).
 * 경로: 앱 홈 → 아래 '웹툰' → 요일 탭 줄 '랭킹'(home_tab_ranking) → '결제 많은' 바로가기(ranking_quick_link_cookie)
 *   → 랭킹 화면(WebtoonComposeActivity). 화면 요소는 앱이 붙인 이름(ranking_detail_tab_cookie 등)으로 찾음.
 * 항목 글자(접근성 설명) 예: "4위, 2위 상승, 작품명 화산귀환, 작가명 ARCHE, LICO / 비가"
 *   "3위, 작품명 친구 오빠랑, 작가명 녹음 / 긴설밍 / 주해나, 👀 이번 주 22.8만 명이 처음 봤어요, 만 18세 이상 감상 가능한 작품"
 *   목록 사이 '댓글 요약'·'○○님의 댓글' 칸은 읽지 않음(공개 저장소라 댓글 원문·아이디는 저장 안 함).
 * '본 작품 제외'가 켜져 있으면 끄고 읽은 뒤 원래대로 켬. 필터(성별·연재/완결)도 끝나면 원래 값으로 되돌림.
 * 저장: docs/data/app_rank.json = {date, updated, tabDates:{pay_all:날짜…}, tabTimes:{pay_all:"HH:MM"…}, heads:{pay_all:"전체 독자가 많이 결제한 TOP 50"…},
 *         cycles:{pay:"매일 업데이트"…}, tabs:{pay_all:[{r,t,a,id,th?,m,b[],n}]…}}  (m = 앱 표시 순위 변동, b = 진입·19금·신작, n = 칸 아래 한 줄 문구)
 *       docs/data/app_rank_history.json = {dates, series:{pay_all:{titleId:[순위…]}}, names} 최근 120일
 *       docs/data/app_rank/{날짜}.json = 그날 받은 목록만 app_rank.json 꼴 그대로({date, tabDates, tabTimes, heads, cycles, tabs}) — 사이트 '앱 랭킹' 달력,
 *         docs/data/app_rank/index.json = {dates:[…], latest} (2026-12-10~, 기록에는 순위만 남아 ▲▼·뱃지·한 줄 문구를 지난 날짜에도 그대로 보이려고)
 *   node scripts/collect_app_rank.js [--push] [--dry] [--force] [--tabs=pay,heavy,retention,favorite]
 */
const fs = require("fs");
const path = require("path");
const P = require("./lib/adb_phone.cjs");
const { adb, wait, log, dump, tap, swipe, dismissPopups } = P;

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "docs", "data");
const args = process.argv.slice(2);
const PUSH = args.includes("--push"), DRY = args.includes("--dry"), FORCE = args.includes("--force");
const ONLY = ((args.find((a) => a.startsWith("--tabs=")) || "").slice(7)).split(",").filter(Boolean);
const kst = () => new Date(Date.now() + 9 * 3600e3).toISOString();
const TODAY = kst().slice(0, 10);
const G3 = ["전체", "여성", "남성"];
// [저장 키, 화면 탭 이름(ranking_detail_tab_*), 탭 글자, 필터 값들]
const TABS = [["pay", "cookie", "결제 많은", G3], ["heavy", "user_grade", "상위 1%", G3], ["retention", "retention", "매주 보는", G3], ["favorite", "favorite", "관심 상승", ["연재", "완결"]]];
const SUBKEY = { "전체": "all", "여성": "f", "남성": "m", "연재": "ongoing", "완결": "done" };
const KEYS = TABS.flatMap(([k, , , fs_]) => fs_.map((f) => k + "_" + SUBKEY[f]));
// 앱 순위가 하루 중 언제 바뀌는지 아직 모름 → 오늘 09시 이후에 받은 게 있을 때만 '오늘 다 받음'으로 봄(새벽에 손으로 받아도 10시 정기 수집은 다시 읽음)
const FRESH_AFTER = "09:00";
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };

/* 앱 홈 → '웹툰' → '랭킹' 탭 → '결제 많은' 바로가기 → 랭킹 화면 */
function openRanking() {
  for (let k = 0; k < 3; k++) {
    adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", "'webtoonkr://default?version=1'", P.PKG);
    if (!P.waitFocus(/main\.MainActivity/)) { log("  앱 홈이 안 열림 — 다시"); P.back(); wait(1500); continue; }
    wait(2500);
    let nodes = dump(); if (dismissPopups(nodes)) nodes = dump();
    const web = nodes.find((n) => n.d === "웹툰" && n.b.length && n.b[1] > 1900);   // 아래 '웹툰' 탭
    if (web) { tap(web.b); wait(1500); nodes = dump(); }
    let tab = nodes.find((n) => n.rid === "home_tab_ranking" && n.b.length && n.b[2] > n.b[0]);
    if (!tab) {   // 요일 탭 줄이 오른쪽으로 밀려 있거나 목록이 내려가 있으면: 맨 위로 + 탭 줄을 왼쪽 끝으로
      P.toTop(); nodes = dump();
      const any = nodes.find((n) => /^home_tab_/.test(n.rid) && n.b.length);
      if (any) { const y = Math.round((any.b[1] + any.b[3]) / 2); swipe(150, y, 950, y, 300); swipe(150, y, 950, y, 300); wait(800); nodes = dump(); }
      tab = nodes.find((n) => n.rid === "home_tab_ranking" && n.b.length && n.b[2] > n.b[0]);
    }
    if (!tab) { log("  홈에서 '랭킹' 탭을 못 찾음"); continue; }
    tap(tab.b); wait(2500); nodes = dump();
    let ql = nodes.find((n) => n.rid === "ranking_quick_link_cookie" && n.b.length);
    if (!ql) { P.toTop(); nodes = dump(); ql = nodes.find((n) => n.rid === "ranking_quick_link_cookie" && n.b.length); }
    if (!ql) { log("  랭킹 탭에서 '결제 많은' 바로가기를 못 찾음"); continue; }
    tap(ql.b);
    if (P.waitFocus(/WebtoonComposeActivity/)) {
      wait(2500);
      if (dump().some((n) => /^ranking_detail_tab_/.test(n.rid))) return true;
    }
    log("  랭킹 화면이 안 열림 — 다시"); P.back(); wait(1500);
  }
  throw new Error("랭킹 화면 진입 실패");
}

/* 랭킹 화면 위 탭 고르기(가로로 밀려 안 보이면 좌우로 밀어 봄) */
function selectRankTab(tag) {
  const rid = "ranking_detail_tab_" + tag;
  for (let k = 0; k < 5; k++) {
    const nodes = dump();
    const t = nodes.find((n) => n.rid === rid && n.b.length && n.b[2] - n.b[0] > 40);
    if (t && t.sel) return true;
    if (t && t.b[0] >= 0 && t.b[2] <= 1080) { tap(t.b); wait(2500); const u = dump().find((n) => n.rid === rid); if (u && u.sel) return true; continue; }
    const any = nodes.find((n) => /^ranking_detail_tab_/.test(n.rid) && n.b.length);
    const y = any ? Math.round((any.b[1] + any.b[3]) / 2) : 263;
    if (tag === "favorite" || tag === "weekly" || k >= 3) swipe(950, y, 150, y, 300); else swipe(150, y, 950, y, 300);   // 오른쪽 탭은 왼쪽으로 밀어 꺼냄
    wait(800);
  }
  return false;
}

const filterNode = (nodes) => nodes.find((n) => (n.rid === "ranking_detail_gender_filter" || n.rid === "ranking_detail_sub_type_filter") && n.b.length);
function filterLabel(nodes) {   // 필터 칸(왼쪽 위 '여성 ⌄' / '연재 ⌄') 안의 글자
  const f = filterNode(nodes); if (!f) return "";
  const t = nodes.find((n) => n.cls === "TextView" && n.t && n.b.length && n.b[0] >= f.b[0] - 5 && n.b[2] <= f.b[2] + 5 && n.b[1] >= f.b[1] - 5 && n.b[3] <= f.b[3] + 5);
  return t ? t.t : "";
}
function setFilter(label) {   // 바텀시트(전체/여성/남성 또는 연재/완결)에서 고름
  let nodes = dump(); if (filterLabel(nodes) === label) return true;
  const f = filterNode(nodes); if (!f) return false;
  tap(f.b); wait(2500);
  const opt = dump().find((n) => n.cls === "TextView" && n.t === label && n.b.length && n.b[1] > 1400);
  if (!opt) { P.back(); wait(1000); return false; }
  tap(opt.b); wait(3000);
  return filterLabel(dump()) === label;
}
const excludeNode = (nodes) => nodes.find((n) => n.rid === "ranking_list_exclude_read" && n.b.length);
// '본 작품 제외'가 켜져 있으면(설명이 '…해제') 끔 → 껐으면 true(끝나고 다시 켬)
function excludeOff() {
  const e = excludeNode(dump()); if (!e || !/해제$/.test(e.d)) return false;
  tap(e.b); wait(2500);
  const e2 = excludeNode(dump()); if (e2 && /해제$/.test(e2.d)) throw new Error("'본 작품 제외'를 못 끔");
  return true;
}

/* 항목 설명 → {r, t, a, m, b, n} */
const ADULT = "만 18세 이상 감상 가능한 작품";
function parseItem(d) {
  const m0 = d.match(/^(\d+)위, (.*)$/); if (!m0) return null;
  const r = +m0[1]; let rest = m0[2], m = 0, mm; const b = [];
  if ((mm = rest.match(/^(\d+)위 (상승|하락), /))) { m = mm[2] === "상승" ? +mm[1] : -mm[1]; rest = rest.slice(mm[0].length); }
  else if ((mm = rest.match(/^NEW, /))) { b.push("진입"); rest = rest.slice(mm[0].length); }
  const tm = rest.match(/^작품명 (.+?), 작가명 (.*)$/); if (!tm) return null;
  let tail = tm[2], n = "";
  if (tail === ADULT || tail.endsWith(", " + ADULT)) { b.push("19금"); tail = tail === ADULT ? "" : tail.slice(0, -(ADULT.length + 2)); }
  const nm = tail.match(/, (\p{Extended_Pictographic}.*)$/u);   // 칸 아래 한 줄(👀 이번 주 N명이 처음 봤어요 · 🎯 10명 중 N명이 매주 보는 중 · 💚 N명이 찜 · 🎉 오픈 N주차 신작 …)
  if (nm) { n = nm[1]; tail = tail.slice(0, nm.index); }
  if (/오픈 \d+주차/.test(n)) b.push("신작");
  return { r, t: tm[1].trim(), a: tail.trim(), m, b, n };
}
// 지금 목록을 맨 위부터 끝(TOP N)까지 읽기. lastReached = TOP N 마지막 순위까지 읽었는지
let lastHead = "", lastCycle = "", lastEnd = "", lastReached = false;
function scrapeList() {
  for (let i = 0; i < 8; i++) swipe(540, 700, 540, 1900, 120);   // 맨 위로
  wait(1200);
  const got = new Map(); let stale = 0, topN = 50, i = 0; lastHead = ""; lastCycle = "";
  for (; i < 45 && stale < 3; i++) {
    const nodes = dump(); let added = 0;
    // 제목('여성 독자가 많이 결제한 TOP 50')·갱신 주기('매일 업데이트')는 목록 맨 위 제목 줄(ranking_detail_title) 안에서만 읽음
    // — 목록 사이 댓글 칸도 같은 TextView라, 범위를 안 정하면 남의 댓글 글자가 공개 파일에 들어갈 수 있음
    const tb = nodes.find((n) => n.rid === "ranking_detail_title" && n.b.length);
    const inTitle = (n) => tb && n.b.length && n.b[1] >= tb.b[1] - 5 && n.b[3] <= tb.b[3] + 5;
    if (!lastHead) { const h = nodes.find((n) => n.cls === "TextView" && inTitle(n) && /TOP \d+$/.test(n.t)); if (h) { lastHead = h.t; topN = +h.t.match(/TOP (\d+)$/)[1]; } }
    if (!lastCycle) { const c = nodes.find((n) => n.cls === "TextView" && inTitle(n) && /업데이트$/.test(n.t) && n.t.length < 20); if (c) lastCycle = c.t; }
    for (const n of nodes) {
      if (!/^\d+위, /.test(n.d)) continue;
      const it = parseItem(n.d); if (!it) { log("  ⚠ 못 읽은 칸:", n.d.slice(0, 80)); continue; }
      if (!got.has(it.r)) { got.set(it.r, it); added++; }
    }
    stale = added ? 0 : stale + 1;
    if (got.size >= topN && got.has(topN)) break;
    swipe(540, 1800, 540, 900, 900); wait(900);
  }
  lastReached = got.has(topN);
  lastEnd = lastReached ? `TOP ${topN}까지` : stale >= 3 ? "3번 밀어도 새 칸 없음" : `${i}번 밀고 멈춤`;
  return [...got.values()].sort((a, b) => a.r - b.r);
}

// 날짜별 파일: 같은 날 다시 받으면(일부 탭만 등) 그 탭만 바꿔 씀
function saveDay(lists, times, heads, cycles) {
  const dir = path.join(OUT, "app_rank"); fs.mkdirSync(dir, { recursive: true });
  const fp = path.join(dir, TODAY + ".json");
  const d = readJSON(fp, { date: TODAY, tabDates: {}, tabTimes: {}, heads: {}, cycles: {}, tabs: {} });
  for (const k in lists) { d.tabs[k] = lists[k]; d.tabDates[k] = TODAY; d.tabTimes[k] = times[k]; if (heads[k]) d.heads[k] = heads[k]; }
  d.date = TODAY; d.cycles = { ...(d.cycles || {}), ...cycles }; d.updated = new Date().toISOString();
  fs.writeFileSync(fp, JSON.stringify(d));
  const ip = path.join(dir, "index.json"), idx = readJSON(ip, { dates: [] });
  if (!idx.dates.includes(TODAY)) idx.dates.push(TODAY);
  idx.dates.sort(); idx.latest = idx.dates[idx.dates.length - 1];
  fs.writeFileSync(ip, JSON.stringify(idx));
}

function updateHistory(lists) {
  const fp = path.join(OUT, "app_rank_history.json");
  const h = readJSON(fp, { dates: [], series: {}, names: {} });
  let di = h.dates.indexOf(TODAY);
  if (di < 0) { h.dates.push(TODAY); di = h.dates.length - 1; for (const k in h.series) for (const id in h.series[k]) h.series[k][id].push(null); }
  h.names = h.names || {};
  for (const [key, list] of Object.entries(lists)) {
    const S = h.series[key] || (h.series[key] = {});
    for (const id in S) S[id][di] = null;   // 오늘 다시 받은 목록은 오늘 칸을 새로 씀
    for (const x of list) { if (!x.id) continue; const a = S[x.id] || (S[x.id] = Array(h.dates.length).fill(null)); a[di] = x.r; h.names[x.id] = [x.t, x.a || "", x.th || ""]; }
  }
  const keep = 120; if (h.dates.length > keep) { const cut = h.dates.length - keep; h.dates = h.dates.slice(cut); for (const k in h.series) for (const id in h.series[k]) { h.series[k][id] = h.series[k][id].slice(cut); if (h.series[k][id].every((v) => v == null)) delete h.series[k][id]; } }
  fs.writeFileSync(fp, JSON.stringify(h));
}

(async () => {
  const t0 = Date.now();
  log(`앱 랭킹(결제 많은·상위 1%·매주 보는·관심 상승, 폰) 수집 시작 ${TODAY}${DRY ? " [dry]" : ""}`);
  const prev = readJSON(path.join(OUT, "app_rank.json"), { tabs: {}, tabDates: {}, tabTimes: {} });
  if (!FORCE && !ONLY.length && KEYS.every((k) => (prev.tabDates || {})[k] === TODAY && ((prev.tabTimes || {})[k] || "") >= FRESH_AFTER)) { log(`오늘(${FRESH_AFTER} 이후) 다 받음 — 건너뜀`); return; }
  try { P.ensureReady(); } catch (e) { log("건너뜀:", e.message); return; }
  const todo = TABS.filter(([k]) => !ONLY.length || ONLY.includes(k));
  const lists = {}, heads = {}, cycles = {}, times = {};
  // 사용자가 쓰던 설정: 탭마다 처음 본 필터 값(다시 받기 때 바뀐 값으로 덮지 않음) · 바꾼 채 못 되돌린 탭 · '본 작품 제외'가 켜져 있던 탭
  const origFilter = {}, dirty = new Set(), excludeWasOn = new Set();
  const prevLen = (k) => ((prev.tabs || {})[k] || []).length;
  const restoreFilter = (tag, label) => {
    const o = origFilter[tag]; if (!o) { dirty.delete(tag); return; }
    if (filterLabel(dump()) === o) { dirty.delete(tag); return; }
    if (setFilter(o)) { dirty.delete(tag); log(`  [${label}] 필터 되돌림: ${o}`); } else log(`  ⚠ [${label}] 필터를 ${o}(으)로 못 되돌림`);
  };
  const runTab = ([key, tag, label, filters]) => {
    if (!selectRankTab(tag)) { log(`  [${label}] 탭을 못 찾음`); return; }
    if (!(tag in origFilter)) origFilter[tag] = filterLabel(dump());
    const ex = excludeNode(dump());
    if (ex && /해제$/.test(ex.d)) { excludeWasOn.add(tag); log(`  [${label}] '본 작품 제외' 꺼 둠(끝나면 다시 켬)`); excludeOff(); }   // 누르기 전에 기록 — 도중에 멈춰도 끝에서 다시 켬
    for (const f of filters) {
      const k = key + "_" + SUBKEY[f];
      if (lists[k]) continue;
      dirty.add(tag);
      if (!setFilter(f)) { log(`  [${label} · ${f}] 필터를 못 바꿈(지금: ${filterLabel(dump()) || "?"})`); continue; }
      let list = scrapeList(), reached = lastReached, head = lastHead, cyc = lastCycle;
      log(`  [${label} · ${f}] ${list.length}개(${lastEnd}) · ${head || "제목 못 읽음"} · 1~3위 ${list.slice(0, 3).map((x) => x.t).join(", ")}`);
      if (!reached) {   // TOP N 끝까지 못 읽었으면(스크롤이 중간에 막힘 등) 한 번 더 읽고 긴 쪽
        const again = scrapeList();
        log(`  [${label} · ${f}] 다시 읽음: ${again.length}개(${lastEnd})`);
        if (again.length > list.length || (lastReached && !reached)) { list = again; reached = lastReached; head = lastHead || head; cyc = lastCycle || cyc; }
      }
      const miss = list.length ? Array.from({ length: list[list.length - 1].r }, (_, i) => i + 1).filter((r) => !list.some((x) => x.r === r)) : [];
      if (miss.length) log(`  ⚠ [${label} · ${f}] 빠진 순위 ${miss.join(",")}`);
      // 필터가 실제로 안 바뀌었는데 바뀐 것처럼 보이면 같은 목록이 두 번 저장됨 → 같은 탭 다른 필터와 순서까지 똑같으면 버림
      const same = filters.map((g) => key + "_" + SUBKEY[g]).find((o) => o !== k && lists[o] && lists[o].length === list.length && lists[o].every((x, i) => x.t === list[i].t));
      if (same) { log(`  ⚠ [${label} · ${f}] ${same}와 똑같음 — 필터가 안 먹은 듯해 버림`); continue; }
      // 끝까지 못 읽은 짧은 목록은 저장 안 함(전에 받은 목록·날짜 유지 → 다음 실행이 다시 받음). 원래 짧은 목록이면 전에 받은 길이 이상일 때만
      if (list.length < 10 || (!reached && list.length < prevLen(k))) { log(`  ⚠ [${label} · ${f}] ${list.length}개(전에 ${prevLen(k)}개) — 끝까지 못 읽어 저장 안 함`); continue; }
      lists[k] = list; heads[k] = head; times[k] = kst().slice(11, 16); if (cyc) cycles[key] = cyc;
    }
    restoreFilter(tag, label);
  };
  try {
    openRanking();
    for (const t of todo) { try { runTab(t); } catch (e) { log(`  [${t[2]}] 실패: ${e.message}`); } }
    const again = todo.filter(([k, , , f]) => f.some((x) => !lists[k + "_" + SUBKEY[x]]));
    if (again.length) {   // 못 받은 목록은 랭킹 화면을 다시 열고 한 번 더
      log(`  다시 받기: ${again.map((t) => t[2]).join(", ")}`);
      try { adb("shell", "cmd", "statusbar", "collapse"); } catch (e) {}
      P.back(); wait(1500); openRanking();
      for (const t of again) { try { runTab(t); } catch (e) { log(`  [${t[2]}] 실패: ${e.message}`); } }
    }
  } catch (e) { log("실패:", e.message); }
  finally {
    // 도중에 멈춘 탭도 사용자 설정(필터·본 작품 제외)을 원래대로
    for (const [, tag, label] of TABS) {
      if (!dirty.has(tag) && !excludeWasOn.has(tag)) continue;
      try {
        if (!selectRankTab(tag)) continue;
        if (dirty.has(tag)) restoreFilter(tag, label);
        if (excludeWasOn.has(tag)) { const e = excludeNode(dump()); if (e && /적용$/.test(e.d)) { tap(e.b); wait(2000); log(`  [${label}] '본 작품 제외' 다시 켬`); } }
      } catch (e) {}
    }
    try { P.back(); wait(1000); } catch (e) {}
    P.finish();
  }
  const want = todo.flatMap(([k, , , f]) => f.map((x) => k + "_" + SUBKEY[x]));
  const missing = want.filter((k) => !lists[k]);
  if (missing.length) log(`  ⚠ 못 받은 목록 ${missing.length}개: ${missing.join(", ")} — 다시: node scripts/collect_app_rank.js --push --tabs=${[...new Set(missing.map((k) => k.split("_")[0]))].join(",")}`);
  if (!Object.keys(lists).length) { log("받은 목록 없음"); return; }

  const lookup = readJSON(path.join(OUT, "lookup.json"), { id: {}, name: {} });
  const uniq = new Map(); for (const l of Object.values(lists)) for (const x of l) if (!uniq.has(x.t)) uniq.set(x.t, { t: x.t });
  const filled = await P.fillIds([...uniq.values()], lookup);
  const byT = new Map(filled.map((x) => [x.t, x]));
  for (const l of Object.values(lists)) for (const x of l) { const f = byT.get(x.t); if (f && f.id) { x.id = f.id; if (f.th) x.th = f.th; } }
  log("결과", JSON.stringify(Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, v.length]))), `id없음 ${filled.filter((x) => !x.id).map((x) => x.t).join(", ") || 0}`, `${((Date.now() - t0) / 60000).toFixed(1)}분`);
  if (DRY) { for (const [k, v] of Object.entries(lists)) log(`  ${k}: ${v.slice(0, 5).map((x) => `${x.r}.${x.t}${x.m ? (x.m > 0 ? "▲" + x.m : "▼" + -x.m) : ""}${x.b.length ? "[" + x.b.join(",") + "]" : ""}${x.n ? " «" + x.n + "»" : ""}`).join(" | ")}`); return; }

  const out = { date: TODAY, updated: new Date().toISOString(), tabDates: { ...(prev.tabDates || {}) }, tabTimes: { ...(prev.tabTimes || {}) }, heads: { ...(prev.heads || {}) }, cycles: { ...(prev.cycles || {}), ...cycles }, tabs: { ...(prev.tabs || {}) } };
  for (const k in lists) { out.tabs[k] = lists[k]; out.tabDates[k] = TODAY; out.tabTimes[k] = times[k]; if (heads[k]) out.heads[k] = heads[k]; }
  fs.writeFileSync(path.join(OUT, "app_rank.json"), JSON.stringify(out));
  updateHistory(lists);
  saveDay(lists, times, heads, cycles);
  log(`저장: docs/data/app_rank.json + app_rank_history.json + app_rank/${TODAY}.json`);
  if (PUSH) P.pushPaths(ROOT, ["docs/data/app_rank.json", "docs/data/app_rank_history.json", "docs/data/app_rank"], `local: 앱 랭킹(결제 많은·상위 1%·매주 보는·관심 상승, 폰) ${TODAY}`);
})();
