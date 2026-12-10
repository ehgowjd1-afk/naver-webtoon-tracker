/* GitHub 예약 수집(.github/workflows/collect.yml) 대타 — 저녁까지 오늘 몫이 안 올라왔으면 이 PC에서 같은 수집을 돌려 올림.
 * 배경: 2026-12 GitHub 예약(09:15)이 갈수록 늦게 뜸(12-04 09:59 → 12-08 19:51 → 12-09 20:10, 12-10은 23:20).
 *       수집 날짜는 KST(collect.js가 시작할 때 정함)라 자정 넘겨 뜨면 그날 칸이 빔.
 * 작업 스케줄러 '웹툰 자동수집 대타'가 매일 18:00에 scripts\run_fallback.bat으로 부름(놓치면 PC 켜질 때).
 * 순서: ① 09~23시(KST)에만 — 09시 전엔 UTC 날짜가 하루 늦어 워크플로 가드와 안 맞고, 23시 넘으면 자정 전에 못 끝남
 *       ② 원격에 'auto: 랭킹 자동수집 오늘' 커밋이 있으면 끝(워크플로 가드와 같은 확인)
 *       ③ GitHub 수집이 대기·실행 중이면 끝날 때까지 기다림(최대 약 100분) → 그사이 올라왔으면 끝
 *       ④ 대타 전용 작업 폴더(git worktree, ~/.naver-tracker-fallback)를 원격 최신본으로 맞추고 그 안에서
 *          collect.js → collect_origins.js --max=40 (워크플로와 같음)
 *       ⑤ 워크플로와 같은 파일만 merge_remote로 합쳐 같은 커밋 이름으로 원격 main에 올림
 *          → 늦게 뜨는 GitHub 실행은 가드가 보고 스킵
 *   전용 폴더를 쓰는 이유(2026-12-11 검토): 원래 폴더에서 돌리면 같이 도는 성인·로컬·폰 수집과 같은 파일을 서로 덮고,
 *   올리기에 실패한 커밋이 main에 남아 다음 날 다른 수집의 pull --rebase -X theirs가 다시 얹으며 새 데이터를 옛 값으로 덮음.
 *   전용 폴더는 GitHub 실행처럼 따로 받은 사본이라 둘 다 안 생김(실패한 커밋은 다음 실행 때 원격 최신본으로 덮여 사라짐).
 *   2차 검토(2026-12-11)로 더함: 대타는 한 번에 하나만(이미 돌면 바로 끝), 잠자기에서 깬 직후 인터넷이 붙을 때까지 기다림
 *   (원격을 못 받은 채 옛 사본 위에서 수집하면 올릴 때 다른 날 기록 칸을 지울 수 있음 → 끝내 못 받으면 수집 안 함),
 *   collect.js가 시작 10분 안에 실패하면 한 번 더, 대타 폴더에 남은 잠금 파일은 지우고 그래도 안 되면 폴더를 다시 만듦.
 *   node scripts/collect_fallback.js              실제 실행
 *   node scripts/collect_fallback.js --dry        확인만(시간 밖이어도 계속 확인, 기다리기·수집·커밋 안 함)
 *   node scripts/collect_fallback.js --dry --date=2026-12-11   (시험) 다른 날짜로 확인 — --date는 --dry와 함께만
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const WT = path.join(os.homedir(), ".naver-tracker-fallback");   // 대타 전용 작업 폴더(이 PC에만, git worktree)
const NODE = process.execPath;
const REPO = "ehgowjd1-afk/naver-webtoon-tracker";
const PREFIX = "auto: 랭킹 자동수집 ";   // collect.yml 가드(grep -Fxq)·커밋 이름과 같아야 함
const DRY = process.argv.includes("--dry");
const argDate = (process.argv.find((a) => a.startsWith("--date=")) || "").slice(7);

const kst = () => new Date(Date.now() + 9 * 3600e3);
const log = (...a) => console.log(kst().toISOString().slice(0, 19).replace("T", " "), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const first = (e) => String((e && (e.stderr || e.message)) || e).trim().split("\n")[0];
// 로그인 창이 떠서 멈추지 않게(작업 스케줄러에서 아무도 못 누름) + 네트워크 git은 10분 제한
const GENV = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" };
const gitIn = (dir) => (...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"], timeout: 10 * 60e3, env: GENV });
const git = gitIn(ROOT), wgit = gitIn(WT);

// 워크플로 '커밋 & 푸시'의 git add 목록을 그대로 읽음(둘이 어긋나지 않게). 못 읽으면 아래 목록(2026-12-10 기준).
const FALLBACK_PATHS = ["docs/data/weekday.json", "docs/data/series.json", "docs/data/promo.json", "docs/data/series_details.json", "docs/data/series_extra.json", "docs/data/revenue_history.json", "docs/data/ep_history.json", "docs/data/fav_history.json", "docs/data/lookup.json", "docs/data/details.json", "docs/data/history.json", "docs/data/episodes", "docs/data/episodes_index.json", "docs/data/ep_counts", "docs/data/cmt_history.json", "docs/data/app_genre", "docs/data/launch_weeks.json", "docs/data/origins.json"];
function workflowPaths(dir) {
  try {
    const yml = fs.readFileSync(path.join(dir, ".github", "workflows", "collect.yml"), "utf8");
    const line = yml.split(/\r?\n/).map((l) => l.trim()).find((l) => l.startsWith("git add docs/data/"));
    const list = line.slice("git add ".length).split(/\s+/).filter(Boolean);
    if (list.length >= 5 && list.every((p) => /^docs\/data\/[\w./-]+$/.test(p))) return list;
  } catch (e) { /* 아래로 */ }
  log("워크플로에서 파일 목록을 못 읽음 — 기본 목록 사용");
  return FALLBACK_PATHS;
}

// 원격 main에 오늘 자동수집 커밋이 있는지(워크플로 가드: git log -30 --pretty=%s | grep -Fxq).
// fetch가 잠깐 실패하면 마지막으로 받아 둔 origin/main으로 판단(모르면 수집하는 쪽 — 겹쳐 돌아도 merge_remote로 합쳐짐)
function doneToday(D) {
  try { git("fetch", "-q", "origin", "main"); } catch (e) { log("원격 받기 실패 — 마지막으로 받아 둔 기록으로 판단:", first(e)); }
  return git("log", "origin/main", "-60", "--pretty=%s").split(/\r?\n/).some((s) => s.trim() === PREFIX + D);
}

// GitHub 수집(collect.yml)이 대기·실행 중인지. gh가 없거나 실패하면 null(모름 → 기다리지 않음)
function ghActive() {
  try {
    const out = execFileSync("gh", ["run", "list", "-R", REPO, "--workflow", "collect.yml", "--limit", "5", "--json", "status"], { encoding: "utf8", timeout: 60e3, stdio: ["ignore", "pipe", "pipe"], env: GENV });
    return JSON.parse(out).some((r) => r.status !== "completed");
  } catch (e) { log("GitHub 실행 상태 확인 실패(gh) — 기다리지 않고 넘어감:", first(e)); return null; }
}

// 다른 대타가 이미 돌고 있는지(손으로 한 번 더 돌린 경우 등) — 같은 대타 폴더를 서로 되돌리지 않게. wait_phone.js와 같은 방식.
function otherInstance() {
  try {
    const out = execFileSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ForEach-Object { $_.ProcessId.ToString() + ' ' + $_.CommandLine }"], { encoding: "utf8", timeout: 60e3, stdio: ["ignore", "pipe", "pipe"] });
    return out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).some((l) => {
      const pid = Number(l.split(" ")[0]);
      return pid !== process.pid && /collect_fallback\.js/.test(l) && !/--dry/.test(l);
    });
  } catch (e) { log("다른 대타 확인 실패 — 넘어감:", first(e)); return false; }
}

// 인터넷이 붙을 때까지(잠자기에서 막 깨면 늦게 붙음): 원격 받기와 네이버 접속이 둘 다 될 때까지 20초 간격, 최대 10분
async function waitNetwork() {
  for (let i = 0; i < 30; i++) {
    let why = "";
    try { git("fetch", "-q", "origin", "main"); } catch (e) { why = "원격 받기 실패: " + first(e); }
    if (!why) { try { await fetch("https://comic.naver.com/", { method: "HEAD", signal: AbortSignal.timeout(20e3) }); } catch (e) { why = "네이버 접속 실패: " + first(e); } }
    if (!why) { if (i > 0) log("인터넷 됨"); return true; }
    if (i === 0) log("인터넷 기다림 —", why);
    await sleep(20e3);
  }
  return false;
}

function fetchStrict(tries = 3) {   // 수집 기준이 될 원격 최신본 — 못 받으면 예외(옛 사본 위에서 수집하지 않음)
  for (let i = 0; ; i++) {
    try { git("fetch", "-q", "origin", "main"); return; }
    catch (e) { if (i + 1 >= tries) throw new Error("원격 받기 실패: " + first(e)); spawnSync(process.execPath, ["-e", "setTimeout(()=>{},20000)"]); }
  }
}
function clearLocks() {   // 지난번 실행이 끊기며 남긴 잠금 파일 — 대타 폴더는 대타 하나만 쓰므로 지워도 안전
  try {
    const gd = wgit("rev-parse", "--absolute-git-dir").trim();
    for (const f of ["index.lock", "HEAD.lock"]) { const q = path.join(gd, f); if (fs.existsSync(q)) { fs.rmSync(q, { force: true }); log("남은 잠금 파일 지움:", f); } }
  } catch (e) { /* 폴더가 깨졌으면 아래에서 다시 만듦 */ }
}
function rebuildWorktree() {
  if (path.basename(WT) !== ".naver-tracker-fallback") throw new Error("대타 폴더 경로가 이상함: " + WT);
  if (fs.existsSync(WT)) fs.rmSync(WT, { recursive: true, force: true });
  try { git("worktree", "prune"); } catch (e) { /* 없어도 됨 */ }
  git("worktree", "add", "-f", "-f", "-q", "--detach", WT, "origin/main");   // 원래 폴더가 main을 쓰고 있어 이름 없는(detached) 상태로, -f -f: 끊긴 add가 남긴 잠금 표시도 무시
  log("대타 폴더 만듦:", WT);
}
// 대타 전용 작업 폴더를 원격 최신본(origin/main)으로 맞춤. 지난번에 남은 커밋·수정·새 파일은 모두 버림(이 폴더는 대타만 씀).
function prepareWorktree() {
  fetchStrict();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      let ok = false;
      try { ok = fs.existsSync(WT) && wgit("rev-parse", "--is-inside-work-tree").trim() === "true"; } catch (e) { ok = false; }
      if (!ok || attempt === 1) rebuildWorktree();
      clearLocks();
      try { wgit("rebase", "--abort"); } catch (e) { /* 진행 중인 rebase 없으면 정상 */ }
      wgit("checkout", "-q", "-f", "--detach", "origin/main");
      wgit("clean", "-fdq", "--", "docs/data");
      return;
    } catch (e) {
      if (attempt === 1) throw e;
      log("대타 폴더 정리 실패 — 다시 만듦:", first(e));
    }
  }
}

(async () => {
  if (argDate && !DRY) { log("--date는 --dry와 함께만 쓸 수 있음 — 끝"); process.exitCode = 1; return; }
  const now = kst(), D = argDate || now.toISOString().slice(0, 10), h = now.getUTCHours();
  log(`대타 확인 · 오늘 ${D} · 지금 ${h}시(KST)${DRY ? " · 시험(--dry)" : ""}`);
  if (h < 9 || h >= 23) {
    if (!DRY) { log("09~23시(KST)에만 돎 — 끝"); return; }
    log("(시험) 시간 밖이지만 계속 확인");
  }
  if (!DRY && otherInstance()) { log("다른 대타가 이미 도는 중 — 끝"); return; }
  if (!(await waitNetwork())) { log("10분 기다려도 인터넷(원격·네이버)이 안 됨 — 수집 안 함(늦게 뜨는 GitHub 실행이 채움)"); process.exitCode = 1; return; }
  if (doneToday(D)) { log("오늘 자동수집이 이미 올라와 있음 — 끝"); return; }
  log("오늘 자동수집 커밋 없음");

  // GitHub 수집이 도는 중이면 끝날 때까지(3분 간격, 최대 34번 ≈ 100분)
  for (let i = 0; i < 34; i++) {
    if (!ghActive()) break;
    if (DRY) { log("(시험) GitHub 수집이 대기·실행 중 — 여기서 끝날 때까지 기다렸을 것"); break; }
    if (i === 0) log("GitHub 수집이 대기·실행 중 — 끝날 때까지 기다림");
    await sleep(3 * 60e3);
  }
  if (doneToday(D)) { log("GitHub 수집이 오늘 몫을 올림 — 끝"); return; }
  if (!DRY) {   // 기다리다 23시를 넘겼거나 자정을 넘겨 날짜가 바뀌었으면 포기(collect.js는 시작 시각 날짜로 저장함)
    const t = kst();
    if (t.toISOString().slice(0, 10) !== D || t.getUTCHours() >= 23) { log("기다리다 23시가 넘음 — 오늘은 포기"); return; }
  }

  if (DRY) {
    const paths = workflowPaths(ROOT);
    log(`(시험) 여기서 대타 폴더(${WT})를 원격 최신본으로 맞추고 수집을 시작했을 것 · 올릴 파일 ${paths.length}개: ${paths.map((p) => p.replace("docs/data/", "")).join(", ")}`);
    return;
  }

  let ok = false;
  for (let attempt = 1; attempt <= 2 && !ok; attempt++) {
    try { prepareWorktree(); } catch (e) { log("대타 폴더 준비 실패 — 끝:", first(e)); process.exitCode = 1; return; }
    log(`수집 시작(collect.js${attempt > 1 ? " · 두 번째" : ""}) · 폴더 ${WT} · 기준 ${wgit("rev-parse", "--short", "HEAD").trim()}`);
    const t0 = Date.now();
    const r = spawnSync(NODE, [path.join(WT, "scripts", "collect.js")], { cwd: WT, stdio: "inherit", timeout: 3 * 3600e3 });
    if (r.status === 0) { ok = true; break; }
    log("수집 실패 · 종료 코드", r.status, r.signal || "", r.error ? first(r.error) : "");
    if (attempt === 2 || Date.now() - t0 > 10 * 60e3) break;   // 한참 돌다 실패한 건 다시 돌려도 같을 가능성이 큼
    log("시작하자마자 실패 — 2분 뒤 한 번 더");
    await sleep(2 * 60e3);
    const t = kst();
    if (t.toISOString().slice(0, 10) !== D || t.getUTCHours() >= 23) { log("23시가 넘음 — 오늘은 포기"); break; }
    if (doneToday(D)) { log("그사이 GitHub 수집이 오늘 몫을 올림 — 끝"); return; }
  }
  if (!ok) { log("수집 실패 — 아무것도 안 올림(늦게 뜨는 GitHub 실행이 채움)"); process.exitCode = 1; return; }
  const paths = workflowPaths(WT);
  const o = spawnSync(NODE, [path.join(WT, "scripts", "collect_origins.js"), "--max=40"], { cwd: WT, stdio: "inherit", timeout: 3600e3 });
  if (o.status !== 0) log("원작 찾기 실패 — 넘어감");

  // 커밋 & 푸시(워크플로와 같은 순서: 원격과 합치기 → 같은 파일만 add → 같은 커밋 이름 → rebase -X theirs → push, 3번까지)
  try { wgit("fetch", "-q", "origin", "main"); } catch (e) { log("fetch 실패:", first(e)); }
  try { if (wgit("log", "origin/main", "-60", "--pretty=%s").split(/\r?\n/).some((s) => s.trim() === PREFIX + D)) log("수집 중에 GitHub이 오늘 몫을 올림 — 합쳐서 그대로 올림(같은 날짜, 새 값이 이김)"); } catch (e) { /* 넘어감 */ }
  const m = spawnSync(NODE, [path.join(WT, "scripts", "merge_remote.js"), "origin/main", ...paths], { cwd: WT, stdio: "inherit" });
  if (m.status !== 0) log("원격 합치기 실패 — 그대로 올림");
  try { wgit("add", "--", ...paths); } catch (e) { log("git add 실패:", first(e)); process.exitCode = 1; return; }
  if (spawnSync("git", ["-C", WT, "diff", "--cached", "--quiet"]).status === 0) { log("변경 없음 — 스킵"); return; }
  try { wgit("commit", "-q", "-m", PREFIX + D); } catch (e) { log("커밋 실패:", first(e)); process.exitCode = 1; return; }
  // 워크플로처럼 목록 밖에서 바뀐 파일은 버림(rebase가 막히지 않게) — 대타 폴더라 다른 수집 결과는 없음
  try { wgit("reset", "-q", "--hard", "HEAD"); wgit("clean", "-fdq", "--", "docs/data"); } catch (e) { log("정리 실패:", first(e)); }
  for (let i = 0; i < 3; i++) {
    try {
      if (i > 0) wgit("fetch", "-q", "origin", "main");
      wgit("rebase", "-q", "-X", "theirs", "origin/main");
      wgit("push", "-q", "origin", "HEAD:main");
      log(`푸시 완료 · ${PREFIX}${D} · ${wgit("rev-parse", "--short", "HEAD").trim()}`);
      return;
    } catch (e) {
      log("올리기 재시도", i + 1, first(e));
      try { wgit("rebase", "--abort"); } catch (_) { /* rebase 중이 아니면 정상 */ }
      await sleep(30e3);
    }
  }
  log("push 실패 — 아무것도 안 올라감(커밋은 대타 폴더에만 있고 다음 실행 때 버려짐, 늦게 뜨는 GitHub 실행이 채움)");
  process.exitCode = 1;
})().catch((e) => { log("오류:", (e && e.stack) || e); process.exitCode = 1; });
