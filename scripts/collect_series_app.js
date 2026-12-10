/* 네이버 시리즈 앱(com.nhn.android.nbooks, 코믹스) 화면을 USB 폰으로 읽기 — 사이트 '시리즈 › 앱' 순위 · '앱 배너·이벤트'.
 *  - 랭킹: 일간·주간·월간 × 전체·순정·BL·드라마·소년·무협, 각 100위. 앱 랭킹은 웹(series.naver.com)·모바일웹과 순위가 다름
 *    (2026-11-12 일간: 앱 재혼 황후·화산귀환·울어 봐 빌어도 좋고… / 웹 화산귀환·별을 품은 소드마스터·일렉시드…) → 폰으로만 얻음.
 *  - 연령별랭킹: 10~50대 × 여성·남성 10개, 각 100위(하루 1번 갱신 — 앱 표시).
 *  - 웹소설(NOVEL 쪽, 2026-12-10~): 랭킹 일간·주간·월간 × 전체·로맨스·로판·판타지·현판·무협 + 연령별랭킹 10개, 각 100위.
 *    (앱 웹소설 랭킹엔 '실시간'도 있지만 웹툰과 맞춰 일간·주간·월간만. 앱에 미스터리·라이트노벨·BL 칩은 없음)
 *    웹툰과 같은 제목(화산귀환 등)이 있어 상품번호·표지가 섞이지 않게 파일을 따로 씀: series_app_novel.json · series_app_novel_history.json(꼴은 웹툰과 같음),
 *    웹에서 표지를 못 구한 작품 표지는 tn_*.jpg
 *  - 홈 배너(추천 탭 맨 위 슬라이드, 보통 15개)·이벤트 탭 목록: 앱에서만 나옴 → 화면을 잘라 이미지로 저장(처음 본 것만), 날마다 노출 여부를 쌓아 기간을 봄.
 * 저장: docs/data/series_app.json = {date, updated, listDates{기간_장르:날짜}, rank{DAILY|WEEKLY|MONTHLY:{전체장르|순정|BL|드라마|소년|무협:[{r,t,m,b[],dl?,id?,th?}]}}, age{'10대 여성'…'50대 남성':[같은 꼴]},
 *         strips{기간_장르|AGE_연령:랭킹 위 띠 문구}, names{정규화 제목:{id,th}}}
 *       docs/data/series_app_history.json = {dates[], series{기간_장르|AGE_연령:{정규화 제목:[순위…]}}, names{정규화 제목:제목}} (최근 60일)
 *       docs/data/series_app_promo.json = {date, banners{이름:{img,det,info,days[]}}, events{키:{t,sub,left,img,det,info,days[]}}, today{bdate,banners[],edate,events[]}}
 *         info = 눌렀을 때 이벤트 화면 글자 {secs:[{h:구역 제목, works:[{t,b[]}]}], kv:{기간,미션,혜택,주의 사항,참고 사항…}}, det = 그 화면 첫 캡처(bd_/ed_)
 *       docs/data/series_app/ — b_*.jpg 홈 배너 · bd_*.jpg 배너 눌렀을 때 첫 화면 · e_*.jpg 이벤트 칸 · ed_*.jpg 이벤트 눌렀을 때 첫 화면 · th_*.jpg 웹에서 표지를 못 구한 작품(성인 등) 표지
 * node scripts/collect_series_app.js [--push] [--only=rank,age,banner,event,nrank,nage] [--force] [--dry]
 */
const fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto");
const { execFileSync } = require("child_process");
const P = require("./lib/adb_phone.cjs");
const { adb, wait, dump, tap, swipe, log } = P;

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "docs", "data");
const IMG = path.join(OUT, "series_app");
const SPKG = "com.nhn.android.nbooks";
const args = process.argv.slice(2);
const PUSH = args.includes("--push"), FORCE = args.includes("--force"), DRY = args.includes("--dry");
const ONLY = ((args.find((a) => a.startsWith("--only=")) || "").split("=")[1] || "rank,age,banner,event,nrank,nage").split(",");
const TODAY = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const PERIODS = [["DAILY", "일간"], ["WEEKLY", "주간"], ["MONTHLY", "월간"]];
const GENRES = [["전체장르", "전체"], ["순정", "순정"], ["BL", "BL"], ["드라마", "드라마"], ["소년", "소년"], ["무협", "무협"]];
const NGENRES = [["전체장르", "전체"], ["로맨스", "로맨스"], ["로판", "로판"], ["판타지", "판타지"], ["현판", "현판"], ["무협", "무협"]];   // 웹소설 칩(키는 웹 series.json novel 장르 이름과 같게)
const AGES = ["10대 여성", "20대 여성", "30대 여성", "40대 여성", "50대 여성", "10대 남성", "20대 남성", "30대 남성", "40대 남성", "50대 남성"];
const TOPN = 100;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36";
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
const norm = (s) => String(s || "").replace(/\s+/g, "").toLowerCase();
const hash = (s) => crypto.createHash("sha1").update(s).digest("hex").slice(0, 10);
const F_RANK = path.join(OUT, "series_app.json"), F_HIST = path.join(OUT, "series_app_history.json"), F_PROMO = path.join(OUT, "series_app_promo.json");
const F_NRANK = path.join(OUT, "series_app_novel.json"), F_NHIST = path.join(OUT, "series_app_novel_history.json");

/* 화면 캡처 → 칸 잘라 JPEG(lib/crop.ps1). 잘라낸 파일은 docs/data/series_app/ */
const SHOT = path.join(os.tmpdir(), "series_app_shot.png"), JOBS = path.join(os.tmpdir(), "series_app_jobs.json");
function shot() { fs.writeFileSync(SHOT, execFileSync(P.ADB, ["exec-out", "screencap", "-p"], { maxBuffer: 64 * 1024 * 1024, timeout: 30000 })); }
function crop(jobs) {   // [{x,y,w,h,s,f}] — 마지막 shot()에서 자름
  if (!jobs.length || DRY) return;
  fs.mkdirSync(IMG, { recursive: true });
  fs.writeFileSync(JOBS, JSON.stringify(jobs.map((j) => ({ x: j.x, y: j.y, w: j.w, h: j.h, s: j.s, out: path.join(IMG, j.f) }))));
  execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname, "lib", "crop.ps1"), "-In", SHOT, "-Jobs", JOBS], { stdio: "inherit", timeout: 60000 });
}
const has = (f) => fs.existsSync(path.join(IMG, f));

/* 앱 이동 */
function openApp(side = "COMIX") {   // side: COMIX(웹툰) | NOVEL(웹소설) — 위 왼쪽 글자 탭
  adb("shell", "am", "force-stop", SPKG); wait(1000);   // 늘 홈 첫 화면에서 시작(전에 열어 둔 이벤트 화면 등에서 이어지지 않게)
  adb("shell", "monkey", "-p", SPKG, "-c", "android.intent.category.LAUNCHER", "1");
  if (!P.waitFocus(/nbooks\/.*MainActivity/, 20000)) throw new Error("시리즈 앱이 안 열림");
  wait(3500);
  // 첫 화면 안내: 알림 받기 → '다음에 할게요', 이벤트 팝업 → '닫기'('이 이벤트 다시 보지 않기'는 안 누름)
  for (let k = 0; k < 4; k++) {
    const nodes = dump();
    const later = nodes.find((n) => n.t === "다음에 할게요" && n.b.length);
    if (later) { tap(later.b); wait(1500); continue; }
    if (P.dismissPopups(nodes)) continue;
    const want = nodes.find((n) => (side === "NOVEL" ? /노블 탭/ : /코믹스 탭/).test(n.d) && n.b.length);
    if (want && !/^선택됨/.test(want.d)) { tap(want.b); wait(2500); continue; }   // 다른 쪽이 열려 있으면 원하는 쪽으로
    break;
  }
  const sel = dump().find((n) => (side === "NOVEL" ? /노블 탭/ : /코믹스 탭/).test(n.d) && n.b.length);
  if (!sel || !/^선택됨/.test(sel.d)) throw new Error(`${side === "NOVEL" ? "NOVEL" : "COMIX"} 쪽으로 못 바꿈`);
}
function bottomTab(name) {   // 아래 탭: 홈·무료박스·이벤트·검색·보관함
  const n = dump().find((x) => x.d === name && x.cls === "FrameLayout" && x.b.length && x.b[1] > 1900);
  if (!n) throw new Error(`아래 '${name}' 탭을 못 찾음`);
  tap(n.b); wait(2500);
}
function topTab(name) {      // 위 탭: 추천·랭킹·신작·단행본·연령별랭킹
  const n = dump().find((x) => x.d === name && x.cls === "LinearLayout" && x.b.length && x.b[1] < 400);
  if (!n) throw new Error(`위 '${name}' 탭을 못 찾음`);
  tap(n.b); wait(2500);
}
function tapText(t, where) {
  const n = dump().find((x) => x.t === t && x.b.length && where(x));
  if (!n) return false;
  tap(n.b); wait(2500); return true;
}
const flingTop = (n = 14) => { for (let i = 0; i < n; i++) swipe(540, 600, 540, 1800, 100); wait(1500); };

/* ── 홈 배너 ─────────────────────────────────────────── */
// 슬라이드 가운데 칸 View [43,353,1037,1115] desc = 배너 이름(운영용 이름: '정기_11/12 타임딜', '웹_요일_보스의노골적취향_드라마방영[스토리펀치,JA]' 등)
// 옆 칸 '총 배너 15개 중 7번째 배너 표시 중'. 슬라이드는 5.4초마다 저절로 넘어가고, 손으로 밀면 그때부터 다시 5.3초(2026-11-12 잼)
// → 밀고 0.7초 뒤 캡처, 그다음 화면 읽기(읽기 2.7초)까지 다음 자동 넘김 전에 끝나므로 캡처와 읽은 이름이 같은 배너
// 이벤트 내용(눌렀을 때 화면)을 아직 안 읽은 배너는 두 번째 바퀴에서 그 배너가 올 때까지 밀고, 읽은 직후(다음 자동 넘김 전) 눌러 readDetail
function readBanners(prev) {
  bottomTab("홈"); topTab("추천"); flingTop(6);
  const isCen = (n) => n.cls === "View" && n.b.length && n.b[0] >= 20 && n.b[0] <= 80 && n.b[2] - n.b[0] > 800 && n.b[1] > 250 && n.b[1] < 500 && n.d && !/^(총|전체) 배너/.test(n.d);
  const ind = (nodes) => { const x = nodes.find((n) => /^(?:총|전체) 배너 \d+개 중 \d+번째/.test(n.d)); return x ? x.d.match(/^(?:총|전체) 배너 (\d+)개 중 (\d+)번째/).slice(1).map(Number) : null; };   // 2026-12-10부터 '전체 배너 15개 중 …'
  const I0 = ind(dump()); if (!I0) throw new Error("홈 배너 슬라이드를 못 찾음");
  const total = I0[0], got = new Map();
  for (let k = 0; k < total * 3 && got.size < total; k++) {
    swipe(900, 730, 160, 730, 250); wait(700); shot();
    const nodes = dump(), I = ind(nodes), cen = nodes.find(isCen);
    if (!I || !cen || got.has(I[1])) continue;
    const f = "b_" + hash(cen.d) + ".jpg";
    if (!has(f)) crop([{ x: cen.b[0], y: cen.b[1], w: cen.b[2] - cen.b[0], h: cen.b[3] - cen.b[1], s: 0.5, f }]);
    got.set(I[1], { name: cen.d, img: f });
  }
  log(`  홈 배너 ${got.size}/${total}개`);
  let nd = 0;
  for (const target of [...got.keys()].sort((a, b) => a - b)) {
    const b = got.get(target), p = (prev || {})[b.name];
    if (p && p.info && !FORCE) { b.det = p.det || ""; b.info = p.info; continue; }
    for (let k = 0; k < total + 3; k++) {
      swipe(900, 730, 160, 730, 250); wait(700);
      const nodes = dump(), I = ind(nodes), cen = nodes.find(isCen);
      if (!I || !cen || I[1] !== target) continue;
      if (cen.d !== b.name) break;   // 그사이 배너 순서가 바뀜 — 다음 날 다시
      tap(cen.b); wait(4000);
      const f = "bd_" + hash(b.name) + ".jpg", info = readDetail(f);
      if (info) { b.info = info; b.det = has(f) ? f : ""; nd++; }
      backToMain();
      break;
    }
  }
  if (nd) log(`  홈 배너 이벤트 내용 ${nd}개 새로 읽음`);
  return [...got.entries()].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}
function backToMain() { P.back(); wait(2000); for (let k = 0; k < 2 && !/nbooks\/.*MainActivity/.test(P.focus()); k++) { P.back(); wait(2000); } }

/* ── 이벤트 화면(배너·이벤트 칸을 눌렀을 때 EventDetailActivity) ─────────── */
// 첫 화면 캡처(f) + 바닥 안내('사업자 정보')까지 내려가며 글자 읽기:
//  작품 칸 Button desc '제목, [신작,] [새 회차 업데이트,] [매일10시무료 적용,] COMIX' → 구역 제목(바로 위 왼쪽 한 줄 글자) 아래로 묶음
//  '꼭 확인해주세요' 아래 같은 줄 두 칸 = 기간·미션·혜택·주의 사항·참고 사항
// (2026-11-13: 이벤트 페이지는 2~3화면 길이, 단일 작품 소개 칸은 TextView로만 나와 묶음에서 빠질 수 있음 — 캡처에는 보임)
const KV = /^(기간|미션|혜택|주의 ?사항|참고 ?사항|유의 ?사항|대상|참여 ?방법|지급 ?일정)$/;
function parseWork(d) {
  const parts = d.split(", ").filter((x) => !/^(COMIX|NOVEL|EBOOK|E-BOOK)$/.test(x));
  const k = parts.findIndex((p, i) => i > 0 && FLAG.test(p));
  const t = (k < 0 ? parts : parts.slice(0, k)).join(", ");
  return t ? { t, b: flagsOf(k < 0 ? [] : parts.slice(k)).b } : null;
}
function readDetail(f) {
  if (/nbooks\/.*MainActivity/.test(P.focus())) return null;   // 안 열림
  if (f && !has(f)) { shot(); crop([{ x: 0, y: 216, w: 1080, h: 1810, s: 0.4, f }]); }
  const secs = [], kv = {}, seen = new Set(); let head = "";
  for (let s = 0; s < 8; s++) {
    const nodes = dump().filter((n) => n.b.length && n.b[1] > 200 && (n.t || n.d)).sort((a, b) => a.b[1] - b.b[1] || a.b[0] - b.b[0]);
    let footer = false;
    for (const n of nodes) {
      const v = (n.t || n.d).trim();
      if (/사업자 정보|©NAVER WEBTOON/.test(v)) { footer = true; break; }
      if (n.cls === "Button" && /, (COMIX|NOVEL|EBOOK)$/.test(n.d)) {
        const w = parseWork(n.d); if (!w || seen.has("w:" + w.t)) continue;
        seen.add("w:" + w.t);
        let sec = secs[secs.length - 1]; if (!sec || sec.h !== head) secs.push(sec = { h: head, works: [] });
        sec.works.push(w); continue;
      }
      if (n.cls !== "TextView" || !n.t) continue;
      if (KV.test(v)) {   // 같은 줄 오른쪽 칸이 값
        const val = nodes.find((m) => m !== n && m.cls === "TextView" && m.t && Math.abs(m.b[1] - n.b[1]) < 15 && m.b[0] >= n.b[2] - 5);
        const key = v.replace(/\s+/g, " ");
        if (val && !kv[key]) { kv[key] = val.t.trim(); seen.add("v:" + val.t.trim()); }
        continue;
      }
      if (v === "꼭 확인해주세요" || seen.has("v:" + v)) continue;
      if (n.b[0] < 90 && v.length <= 40) head = v;   // 왼쪽에서 시작하는 짧은 한 줄 = 구역 제목 후보(작품이 뒤따를 때만 남음)
    }
    if (footer) break;
    swipe(540, 1800, 540, 600, 600); wait(1200);
  }
  return { secs: secs.filter((x) => x.works.length), kv };
}

/* ── 이벤트 탭 ───────────────────────────────────────── */
// 칸 = 가로 전체 Button(높이 ~336), 안의 TextView: 제목 · 부제 · (저작권 줄) · 남은 기간('7일 남음'·'오늘 마감')
// 처음 본 이벤트는 칸 이미지, 내용을 아직 안 읽은 이벤트는 눌러서 첫 화면(ed_)·글자(readDetail)
function readEvents(prev) {
  bottomTab("이벤트");
  tapText("전체", (n) => n.b[1] > 200 && n.b[1] < 360);
  flingTop(8);
  const got = new Map(); let stale = 0;
  const LEFT = /(남음|마감|상시|종료|D-\d+)$/;
  for (let i = 0; i < 50 && stale < 3; i++) {
    let nodes = dump();
    const cards = nodes.filter((n) => n.cls === "Button" && n.b.length && n.b[0] === 0 && n.b[2] >= 1000 && n.b[3] - n.b[1] > 150 && n.b[1] >= 380);
    const before = got.size, jobs = [], fresh = [];
    for (const c of cards) {
      const tv = nodes.filter((n) => n.cls === "TextView" && n.t && n.b.length && n.b[1] >= c.b[1] && n.b[3] <= c.b[3] + 2).sort((a, b) => a.b[1] - b.b[1]);
      if (!tv.length) continue;
      const left = (tv.find((n) => LEFT.test(n.t)) || {}).t || "";
      const rest = tv.filter((n) => !LEFT.test(n.t) && !/©|ⓒ|\(c\)|copyright/i.test(n.t));
      const t = (rest[0] || {}).t || "", sub = (rest[1] || {}).t || "";
      if (!t) continue;
      const key = t + " | " + sub;
      const full = c.b[3] <= 2028 && c.b[1] >= 400;
      if (!got.has(key)) { const p = (prev || {})[key]; got.set(key, { key, t, sub, left, img: "", det: (p && p.det) || "", info: !FORCE && p && p.info ? p.info : null, tried: false }); }
      const e = got.get(key);
      if (!e.img && full) {
        e.img = "e_" + hash(key) + ".jpg";
        if (!has(e.img)) jobs.push({ x: 42, y: c.b[1], w: 996, h: Math.max(100, c.b[3] - c.b[1] - 22), s: 0.5, f: e.img });
      }
      if (!e.info && !e.tried && full) fresh.push([e, c]);
    }
    if (jobs.length) { shot(); crop(jobs); }
    // 내용 안 읽은 이벤트: 눌러서 첫 화면·글자 → 뒤로(목록 위치는 그대로)
    for (const [e, c] of fresh) {
      e.tried = true;
      const f = "ed_" + hash(e.key) + ".jpg";
      tap([c.b[0], c.b[1], c.b[2], c.b[1] + 200]); wait(4000);
      const info = readDetail(f);
      if (info) e.info = info;
      if (has(f)) e.det = f;
      backToMain();
    }
    if (got.size === before) stale++; else stale = 0;
    swipe(540, 1750, 540, 750, 600); wait(1200);
  }
  for (const e of got.values()) { if (!e.det && has("ed_" + hash(e.key) + ".jpg")) e.det = "ed_" + hash(e.key) + ".jpg"; if (!e.img && has("e_" + hash(e.key) + ".jpg")) e.img = "e_" + hash(e.key) + ".jpg"; delete e.tried; }
  log(`  이벤트 ${got.size}개 · 내용 읽음 ${[...got.values()].filter((e) => e.info).length}개`);
  return [...got.values()];
}

/* ── 랭킹 ───────────────────────────────────────────── */
// 칸 = Button desc '제목, [19세 이상 열람가,] [새 회차 업데이트,] [매일10시무료 적용,] N위, [N단계 상승|하락 | 신규 진입,] [N화 무료 | 다운로드 수 N만건 | 광고보고무료]'
// 제목에 쉼표가 들어간 작품(울어 봐, 빌어도 좋고)이 있어 처음 나오는 표시 칸 앞까지를 제목으로
const FLAG = /^(신작|19세 이상 열람가|만 \d+세 이상 열람가|새 회차 업데이트|.+ 적용|\d+위|\d+단계 (상승|하락)|신규 진입|다운로드 수 .+건|\d+[화권] 무료|광고보고 ?무료|.*무료)$/;
function parseCard(d) {
  const parts = d.split(", ");
  const k = parts.findIndex((p, i) => i > 0 && FLAG.test(p));
  if (k < 0) return null;
  const fl = parts.slice(k), rk = fl.find((x) => /^\d+위$/.test(x));
  if (!rk) return null;
  const f = flagsOf(fl), row = { r: parseInt(rk, 10), t: parts.slice(0, k).join(", "), m: f.m, b: f.b };
  if (f.dl) row.dl = f.dl;
  return row;
}
// 표시 칸 → {m(순위 변동), b[](뱃지), dl(다운로드 수)} — 랭킹 칸·이벤트 화면 작품 칸 공통
function flagsOf(fl) {
  const row = { m: 0, b: [] };
  for (const x of fl) {
    let m;
    if ((m = x.match(/^(\d+)단계 (상승|하락)$/))) row.m = m[2] === "상승" ? +m[1] : -m[1];
    else if (x === "신규 진입") row.b.push("신규");
    else if (x === "신작") row.b.push("신작");
    else if (x === "새 회차 업데이트") row.b.push("UP");
    else if (x === "19세 이상 열람가") row.b.push("19금");
    else if (/^만 \d+세 이상 열람가$/.test(x)) row.b.push(x.replace(/^만 (\d+)세.*/, "$1세"));
    else if ((m = x.match(/^다운로드 수 (.+)건$/))) row.dl = m[1];
    else if ((m = x.match(/^(.+) 적용$/))) row.b.push(m[1]);   // 매일10시무료 등
    else if (/무료/.test(x)) row.b.push(x.replace(/^광고보고 무료$/, "광고보고무료"));   // 앱에 두 가지 표기가 섞여 나옴
  }
  return row;
}
function scrapeRank(needTh, pfx = "th_") {   // pfx: 표지 파일 앞글자(웹툰 th_ · 웹소설 tn_)
  const got = new Map(); let stale = 0, strip = "";
  const done = () => { for (let r = 1; r <= TOPN; r++) if (!got.has(r)) return false; return true; };
  for (let i = 0; i < 60 && stale < 3 && !done(); i++) {
    const nodes = dump(), before = got.size, jobs = [];
    if (!i) strip = nodes.filter((n) => n.cls === "TextView" && n.t && n.b.length && n.b[1] > 450 && n.b[3] < 620 && n.b[0] > 150).map((n) => n.t).join(" · ");
    for (const c of nodes) {
      if (c.cls !== "Button" || !c.b.length || !/, \d+위(, |$)/.test(c.d)) continue;
      const row = parseCard(c.d);
      if (!row || row.r > TOPN) continue;
      if (!got.has(row.r)) got.set(row.r, row);
      // 웹에서 표지를 못 구한 작품: 표지가 화면에 다 보이면 잘라 둠(아래 떠 있는 기간 띠·위 장르 칩에 안 가릴 때)
      const k = norm(row.t), w = c.b[2] - c.b[0], h = Math.round(w * 1.4465);
      if (needTh.has(k) && c.b[1] >= 440 && c.b[1] + h <= 1870) { const f = pfx + hash(k) + ".jpg"; jobs.push({ x: c.b[0], y: c.b[1], w, h, s: 0.5, f }); needTh.delete(k); }
    }
    if (jobs.length) { shot(); crop(jobs); }
    if (got.size === before) stale++; else stale = 0;
    swipe(540, 1750, 540, 750, 600); wait(900);
  }
  return { list: [...got.values()].sort((a, b) => a.r - b.r), strip };
}
// 목록 하나 읽기: 고르고(select) 맨 위로 → 앞 목록과 머리 6칸이 같으면(아직 안 바뀜) 한 번 더 고름 → 100위까지
// st = {lastHead, th: 표지 자를 작품(웹 이름표에 표지 없는 것)}
function thState(prev, idx, pfx = "th_") {
  const needTh = new Set(); const want = (t) => { const k = norm(t); if (!(idx[k] && idx[k].th) && !has(pfx + hash(k) + ".jpg")) needTh.add(k); };
  for (const p in prev.rank || {}) for (const g in prev.rank[p]) for (const x of prev.rank[p][g]) want(x.t);
  for (const a in prev.age || {}) for (const x of prev.age[a]) want(x.t);
  // 처음 보는 작품도 표지 후보
  return { lastHead: "", pfx, th: { has: (k) => needTh.has(k) || (!(idx[k] && idx[k].th) && !has(pfx + hash(k) + ".jpg")), delete: (k) => needTh.delete(k) } };
}
function readList(name, select, st) {
  select(); flingTop();
  const head = () => dump().filter((n) => n.cls === "Button" && /, \d+위(, |$)/.test(n.d)).slice(0, 6).map((n) => n.d).join("|");
  let h = head();
  if (h && h === st.lastHead) { wait(2500); h = head(); if (h === st.lastHead) { select(); flingTop(); h = head(); } }
  if (h && h === st.lastHead) { log(`  [${name}] 앞 목록과 같음 — 바뀌지 않은 듯해서 건너뜀`); return null; }
  st.lastHead = h;
  const r = scrapeRank(st.th, st.pfx);
  if (r.list.length < 10) { log(`  [${name}] ${r.list.length}개 — 버림`); return null; }
  const miss = []; for (let k = 1; k <= Math.min(TOPN, r.list[r.list.length - 1].r); k++) if (!r.list.some((x) => x.r === k)) miss.push(k);
  log(`  [${name}] ${r.list.length}개${miss.length ? " · 빠진 순위 " + miss.join(",") : ""} · 1~3위 ${r.list.slice(0, 3).map((x) => x.t).join(", ")}`);
  return r;
}
function readRanking(st, genres = GENRES, tag = "") {   // tag: 로그 앞말(웹소설 '소설 ')
  bottomTab("홈"); topTab("랭킹");
  const rank = {}, strips = {}, dates = {};
  for (const [pk, pl] of PERIODS) {
    rank[pk] = {};
    for (const [gk, gl] of genres) {
      try {
        const r = readList(`${tag}${pl} · ${gl}`, () => { tapText(gl, (n) => n.b[1] > 330 && n.b[1] < 470); tapText(pl, (n) => n.b[1] > 1800); }, st);   // 장르 칩(위에 붙음) · 기간 띠(아래 떠 있음)
        if (r) { rank[pk][gk] = r.list; strips[pk + "_" + gk] = r.strip; dates[pk + "_" + gk] = TODAY; }
      } catch (e) { log(`  [${tag}${pl} · ${gl}] 실패: ${e.message}`); }
    }
  }
  return { rank, strips, dates };
}
// 연령별랭킹 탭: 칩 '10대 여성'…'50대 남성'(기간 띠 없음, 하루 1번 갱신). 칩 줄을 가로로 밀면 위 탭 페이지가 넘어가 버림
// → 원하는 칩이 안 보이면 보이는 끝 칩을 눌러 줄을 넘김(누른 칩이 가운데로 옴)
function selectAge(label) {
  const want = AGES.indexOf(label), sp = (t) => t.replace(/ /g, " ");   // 칩 글자의 띄어쓰기는 줄바꿈 없는 공백(U+00A0)
  for (let k = 0; k < 6; k++) {
    const cs = dump().filter((n) => n.cls === "TextView" && AGES.includes(sp(n.t)) && n.b.length && n.b[1] > 340 && n.b[1] < 450 && n.b[2] > n.b[0]).map((n) => ({ ...n, t: sp(n.t) }));
    const hit = cs.find((c) => c.t === label);
    if (hit) { tap(hit.b); wait(2500); return; }   // 화면 끝에 몇 픽셀만 걸친 칩도 그 부분을 누르면 골라짐
    const wide = cs.filter((c) => c.b[2] - c.b[0] > 60); if (!wide.length) break;
    tap((want > Math.max(...wide.map((c) => AGES.indexOf(c.t))) ? wide[wide.length - 1] : wide[0]).b); wait(2000);
  }
  throw new Error(`'${label}' 칩을 못 찾음`);
}
function readAge(st, tag = "") {
  bottomTab("홈"); topTab("연령별랭킹");
  const age = {}, strips = {}, dates = {};
  for (const label of [AGES[1], AGES[0], ...AGES.slice(2)]) {   // 열면 20대 여성이 골라져 있음 → 10대 여성은 둘째로(못 골랐으면 앞 목록과 같아 걸러짐)
    try {
      const r = readList(tag + "연령 " + label, () => selectAge(label), st);
      if (r) { age[label] = r.list; strips["AGE_" + label] = r.strip; dates["AGE_" + label] = TODAY; }
    } catch (e) { log(`  [${tag}연령 ${label}] 실패: ${e.message}`); }
  }
  return { age, strips, dates };
}

/* 제목 → 시리즈 상품번호·표지: 클라우드가 받는 웹·모바일웹 순위(series.json) → 지난번 이름표 → 시리즈 검색(제목 완전 일치) */
function nameIndex(prev, kind = "comic") {   // kind: comic | novel — series.json의 같은 쪽 순위에서만 찾음
  const idx = {}, S = readJSON(path.join(OUT, "series.json"), {});
  const realTh = (th) => (th && !/19over|noimg/.test(th) ? th : "");   // 웹 성인작 표지는 '19' 가림 그림 → 없는 셈 치고 앱 화면에서 자름
  for (const pf of ["web", "mobile"]) for (const c in ((S[kind] || {})[pf] || {})) for (const p in S[kind][pf][c]) for (const x of S[kind][pf][c][p]) {
    const k = norm(x.t); if (!idx[k] || (!idx[k].th && realTh(x.th))) idx[k] = { id: x.id, th: realTh(x.th) };
  }
  for (const k in prev.names || {}) if (!idx[k] || (!idx[k].th && prev.names[k].th)) idx[k] = prev.names[k];
  return idx;
}
async function searchSeries(title, kind = "comic") {   // 웹소설: fs=novel · /novel/detail · N=a:nov.title (2026-12-10 확인)
  const K = kind === "novel" ? { fs: "novel", p: "novel", c: "nov" } : { fs: "comic", p: "comic", c: "com" };
  try {
    const r = await fetch(`https://series.naver.com/search/search.series?t=all&fs=${K.fs}&q=${encodeURIComponent(title)}`, { headers: { "User-Agent": UA, Referer: "https://series.naver.com/" } });
    const h = await r.text();
    for (const m of h.matchAll(new RegExp(`<a href="/${K.p}/detail\\.series\\?productNo=(\\d+)" class="N=a:${K.c}\\.title">([^<]+)`, "g"))) {
      if (norm(m[2].replace(/\(총 [^)]*\)\s*$/, "")) !== norm(title)) continue;   // 검색 제목 뒤 '(총 27화/미완결)'를 떼고 비교
      const im = h.match(new RegExp(`productNo=${m[1]}" class="pic[^"]*">[\\s\\S]*?<img src="([^"]+)"`));
      return { id: +m[1], th: im && !/19over|noimg/.test(im[1]) ? im[1] : "" };
    }
    return { id: 0, th: "" };   // 검색에 없음 — 다시 찾지 않게 기록
  } catch (e) { return null; }
}

function updateHistory(lists, file = F_HIST) {   // {기간_장르|AGE_연령: [{r,t}]}
  const h = readJSON(file, { dates: [], series: {}, names: {} });
  let di = h.dates.indexOf(TODAY);
  if (di < 0) { h.dates.push(TODAY); di = h.dates.length - 1; for (const k in h.series) for (const t in h.series[k]) h.series[k][t].push(null); }
  for (const key in lists) {
    const S = h.series[key] || (h.series[key] = {});
    for (const t in S) S[t][di] = null;   // 오늘 다시 받은 목록은 오늘 칸을 새로 씀
    for (const x of lists[key]) { const k = norm(x.t); const a = S[k] || (S[k] = Array(h.dates.length).fill(null)); a[di] = x.r; h.names[k] = x.t; }
  }
  const keep = 60; if (h.dates.length > keep) { const cut = h.dates.length - keep; h.dates = h.dates.slice(cut); for (const k in h.series) for (const t in h.series[k]) { h.series[k][t] = h.series[k][t].slice(cut); if (h.series[k][t].every((v) => v == null)) delete h.series[k][t]; } }
  if (!DRY) fs.writeFileSync(file, JSON.stringify(h));
}

// 순위 목록 → 상품번호·표지 채우고 저장(웹툰 series_app.json · 웹소설 series_app_novel.json, 꼴 같음). 저장했으면 true
// kind: comic | novel · pv: 지난 파일 · ix: nameIndex · pfx: 앱 화면에서 자른 표지 파일 앞글자
let lastSearch = 0;   // 마지막 시리즈 검색 시각 — 웹툰·웹소설 검색이 이어져도 간격을 지킴
async function saveRank(R, A, pv, ix, kind, file, hfile, pfx) {
  const lists = {};
  if (R) for (const p in R.rank) for (const g in R.rank[p]) lists[p + "_" + g] = R.rank[p][g];
  if (A) for (const a in A.age) lists["AGE_" + a] = A.age[a];
  if (!Object.keys(lists).length) return false;
  const names = { ...(pv.names || {}) };
  // 모르는 제목만 시리즈 검색. 웹소설은 새로 붙여서 하루 150건·2초 간격(처음 며칠 몰림 — 남은 건 다음 날), 웹툰은 예전 그대로
  const cap = kind === "novel" ? 150 : 300, gap = kind === "novel" ? 2000 : 150;
  let searched = 0;
  for (const key in lists) for (const x of lists[key]) {
    const k = norm(x.t);
    if (!ix[k] && !(k in names) && searched < cap) {
      const w = lastSearch + gap - Date.now(); if (w > 0) await new Promise((r) => setTimeout(r, w));
      const s = await searchSeries(x.t, kind); lastSearch = Date.now(); searched++; if (s) { names[k] = s; ix[k] = s; }
    }
    const e = ix[k] || names[k];
    if (e && e.id) x.id = e.id;
    const th = (e && e.th) || (has(pfx + hash(k) + ".jpg") ? "data/series_app/" + pfx + hash(k) + ".jpg" : "");
    if (th) x.th = th;
    if (e && e.id) names[k] = { id: e.id, th: (e && e.th) || "" };
  }
  const out = { date: TODAY, updated: new Date().toISOString(), listDates: { ...(pv.listDates || {}) }, rank: { ...(pv.rank || {}) }, age: { ...(pv.age || {}) }, strips: { ...(pv.strips || {}) }, names };
  if (R) for (const p in R.rank) { if (!Object.keys(R.rank[p]).length) continue; out.rank[p] = { ...(out.rank[p] || {}) }; for (const g in R.rank[p]) out.rank[p][g] = R.rank[p][g]; }
  if (A) for (const a in A.age) out.age[a] = A.age[a];
  for (const X of [R, A]) if (X) { Object.assign(out.listDates, X.dates); Object.assign(out.strips, X.strips); }
  const noId = Object.values(lists).flat().filter((x) => !x.id).length;
  log(`  ${kind === "novel" ? "웹소설 " : ""}랭킹 ${Object.keys(lists).length}개 목록(연령별 ${A ? Object.keys(A.age).length : 0}) · 검색 ${searched}건 · 상품번호 못 찾은 칸 ${noId}`);
  if (!DRY) fs.writeFileSync(file, JSON.stringify(out));
  updateHistory(lists, hfile);
  return true;
}

(async () => {
  const t0 = Date.now();
  log("시리즈 앱(폰) 수집 시작", TODAY, ONLY.join(","));
  const EMPTY = { rank: {}, listDates: {}, names: {}, strips: {} };
  const prev = readJSON(F_RANK, EMPTY), nprev = readJSON(F_NRANK, EMPTY);
  const promo = readJSON(F_PROMO, { banners: {}, events: {}, today: {} });
  const doneRank = (pv, genres) => PERIODS.every(([p]) => genres.every(([g]) => (pv.listDates || {})[p + "_" + g] === TODAY));
  const doneAge = (pv) => AGES.every((a) => (pv.listDates || {})["AGE_" + a] === TODAY);
  const need = (k, done) => ONLY.includes(k) && (FORCE || !done);
  const nB = need("banner", promo.today && promo.today.bdate === TODAY), nE = need("event", promo.today && promo.today.edate === TODAY);
  const nR = need("rank", doneRank(prev, GENRES)), nA = need("age", doneAge(prev));
  const nNR = need("nrank", doneRank(nprev, NGENRES)), nNA = need("nage", doneAge(nprev));
  if (!(nB || nE || nR || nA || nNR || nNA)) { log("오늘 다 받음 — 건너뜀"); return; }
  try { P.ensureReady(); if (!adb("shell", "pm", "list", "packages", SPKG).includes(SPKG)) throw new Error("네이버 시리즈 앱이 설치돼 있지 않음"); }
  catch (e) { log("건너뜀:", e.message); return; }
  const idx = nameIndex(prev), nidx = nameIndex(nprev, "novel");
  let R = null, A = null, NR = null, NA = null, banners = null, events = null;
  const push = (paths, msg) => { if (fs.existsSync(IMG)) paths.push("docs/data/series_app"); if (PUSH && !DRY && paths.length) P.pushPaths(ROOT, paths, msg); };
  try {
    // ① 웹툰(COMIX) 쪽 — 읽고 바로 저장·푸시
    if (nB || nE || nR || nA) {
      try {
        const st = thState(prev, idx);
        openApp();
        if (nB) { try { banners = readBanners(promo.banners); } catch (e) { log("  홈 배너 실패:", e.message); } }
        if (nE) { try { events = readEvents(promo.events); } catch (e) { log("  이벤트 실패:", e.message); } }
        if (nR) { try { R = readRanking(st); } catch (e) { log("  랭킹 실패:", e.message); } }
        if (nA) { try { A = readAge(st); } catch (e) { log("  연령별 실패:", e.message); } }
      } catch (e) { log("실패:", e.message); }
      try { adb("shell", "am", "force-stop", SPKG); } catch (e) {}   // 검색(네트워크)·푸시하는 동안 앱을 열어 두지 않음
      const paths = [];
      try {
        // 배너·이벤트: 날짜별 노출 기록
        if ((banners && banners.length) || (events && events.length)) {
          if (banners && banners.length) {
            for (const b of banners) { const e = promo.banners[b.name] || (promo.banners[b.name] = { img: b.img, days: [] }); if (!e.days.includes(TODAY)) e.days.push(TODAY); if (!e.img) e.img = b.img; if (b.det) e.det = b.det; if (b.info) e.info = b.info; }
            promo.today.bdate = TODAY; promo.today.banners = banners.map((b) => b.name);
          }
          if (events && events.length) {
            for (const v of events) { const e = promo.events[v.key] || (promo.events[v.key] = { t: v.t, sub: v.sub, days: [] }); e.left = v.left; if (v.img) e.img = v.img; if (v.det) e.det = v.det; if (v.info) e.info = v.info; if (!e.days.includes(TODAY)) e.days.push(TODAY); }
            promo.today.edate = TODAY; promo.today.events = events.map((v) => v.key);
          }
          promo.date = TODAY; promo.updated = new Date().toISOString();
          if (!DRY) fs.writeFileSync(F_PROMO, JSON.stringify(promo));
          paths.push("docs/data/series_app_promo.json");
        }
      } catch (e) { log("  배너·이벤트 저장 실패:", e.message); }
      // 랭킹·연령별: 상품번호·표지 채우기(모르는 제목만 검색)
      try { if (await saveRank(R, A, prev, idx, "comic", F_RANK, F_HIST, "th_")) paths.push("docs/data/series_app.json", "docs/data/series_app_history.json"); }
      catch (e) { log("  웹툰 순위 저장 실패:", e.message); }
      log(`웹툰 결과 · 배너 ${banners ? banners.length : "-"} · 이벤트 ${events ? events.length : "-"} · ${((Date.now() - t0) / 60000).toFixed(1)}분`);
      push(paths, `local: 시리즈 앱 순위·배너(폰) ${TODAY}`);
    }
    // ② 웹소설(NOVEL) 쪽 — 앱을 다시 열어 NOVEL로 바꾼 뒤 같은 방법으로 읽음
    if (nNR || nNA) {
      const t1 = Date.now();
      try {
        const nst = thState(nprev, nidx, "tn_");
        openApp("NOVEL");
        if (nNR) { try { NR = readRanking(nst, NGENRES, "소설 "); } catch (e) { log("  웹소설 랭킹 실패:", e.message); } }
        if (nNA) { try { NA = readAge(nst, "소설 "); } catch (e) { log("  웹소설 연령별 실패:", e.message); } }
      } catch (e) { log("웹소설 실패:", e.message); }
      try { adb("shell", "am", "force-stop", SPKG); } catch (e) {}   // 검색(네트워크)하는 동안 앱을 열어 두지 않음
      const paths = [];
      try { if (await saveRank(NR, NA, nprev, nidx, "novel", F_NRANK, F_NHIST, "tn_")) paths.push("docs/data/series_app_novel.json", "docs/data/series_app_novel_history.json"); }
      catch (e) { log("  웹소설 순위 저장 실패:", e.message); }
      const nl = Object.values((NR && NR.rank) || {}).reduce((n, g) => n + Object.keys(g).length, 0) + Object.keys((NA && NA.age) || {}).length;
      log(`웹소설 결과 · 목록 ${NR || NA ? nl : "-"} · ${((Date.now() - t1) / 60000).toFixed(1)}분`);
      push(paths, `local: 시리즈 앱 웹소설 순위(폰) ${TODAY}`);
    }
  } finally { try { adb("shell", "am", "force-stop", SPKG); } catch (e) {} P.finish(); }
  log(`결과 · 전체 ${((Date.now() - t0) / 60000).toFixed(1)}분`);
})();
