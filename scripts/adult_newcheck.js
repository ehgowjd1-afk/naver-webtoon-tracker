// 성인 신작 보충 알림 — 오후 자동수집 뒤, 요일연재 성인작 중 오늘 값을 못 받은 작품이 있으면 윈도우 알림을 띄우고,
// 사용자가 디버그 크롬(chrome_debug.bat)에서 성인 인증하면 그 작품만 자동으로 받아 올림(23시까지 기다림).
//
// 왜: 아침 성인 수집은 '작품 목록(details)·시리즈 연결(series_extra.map)'에 이미 있는 성인작만 돈다. 그런데 신작은
//     오후 자동수집(GitHub, 늦으면 18시 PC 대타)이 목록에 넣고 시리즈 상품도 그때 찾는다. 그래서 연재 첫날 신작은
//     아침 성인 수집에서 무료/유료 회차와 시리즈 다운수가 빠진다(2026-12-28 「밸런스 게임」).
//     성인작 값은 로그인+성인 인증한 크롬으로만 열리고, 성인 인증은 크롬을 껐다 켜면 풀려서 사람이 해 줘야 한다.
//
// 빠짐 판정(요일연재 성인작, 오늘 = C.runDate()):
//   무료/유료 — details[id].epAt !== 오늘
//   시리즈 다운수 — 연결된 코믹 상품(link 또는 map 후보) 중 오늘 다운수 받은 게 없고(sd.at), 오늘 아직 안 본 상품(extra.seen)이 있음.
//                  오늘 이미 봤는데 다운수가 없으면 시리즈가 숫자를 안 보여 주는 것(1천 미만)이라 알리지 않음.
//                  연결 후보가 아예 없으면 시리즈에서 한 번 검색해 코믹 상품을 찾고, 수집기에 --link로 넘겨 연결 목록(map)에 넣게 함
//                  (이 파일은 데이터 파일을 직접 고치지 않음 — 수집기가 git pull 뒤에 넣어야 원격 변경과 충돌하지 않음).
// 보충: 아침 성인 수집이 끝난 날(series_extra.cdpDate = 오늘)은 빠진 것만(--favonly --ids --pns --link),
//       아침 수집을 안 한 날은 평소 성인 수집 전체를 돌림. 다른 수집기가 돌고 있으면 끝날 때까지 기다렸다가 다시 판정.
//       실제로 수집한 뒤에도 빠진 게 남으면 5분 뒤 다시(최대 3번 — 인증 안 됨·크롬 연결 실패·다른 성인 수집 중(종료코드 2/1/3)은 횟수에 안 셈). 23시(오늘 수집일 기준 절대 시각) 마감.
//
// 작업 스케줄러 '웹툰 성인 신작 확인'(매일 16:00) → run_adult_newcheck.vbs(창 없이) → run_adult_newcheck.bat → 이 파일. 로그 scripts/adult_newcheck.log
// 손으로: node scripts/adult_newcheck.js --dry   (판정만 — 알림·수집·파일 수정 없음)
//         node scripts/adult_newcheck.js --dry --ref=<커밋> --date=YYYY-MM-DD   (지난 데이터 상태로 판정 재현 — 요일 목록은 지금 것)
//         node scripts/adult_newcheck.js --toast-test   (알림 한 번 띄워 보기)
const { execSync, spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const C = require("./collect.js");

const ROOT = path.join(__dirname, "..");
const D = path.join(ROOT, "docs", "data");
const args = process.argv.slice(2);
const DRY = args.includes("--dry");
const REF = DRY && (args.find(a => a.startsWith("--ref=")) || "").split("=")[1] || "origin/main";
const TODAY = (DRY && (args.find(a => a.startsWith("--date=")) || "").split("=")[1]) || C.runDate();
// 마감은 '오늘 수집일'의 절대 시각(KST). 잠자기로 날을 넘겨 깨어나도 전날 기준으로 다시 돌지 않게
const at = hh => Date.parse(`${TODAY}T${hh}:00:00+09:00`);
const START = at("15"), REMIND = at("21"), DEADLINE = at("23");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const kst = () => new Date(Date.now() + 9 * 3600e3);
const log = (...a) => console.log(kst().toISOString().slice(0, 19).replace("T", " "), ...a);
const first = e => String((e && e.message) || e).split("\n")[0];
const norm = s => String(s || "").replace(/\s*\[[^\]]*\]\s*$/, "").replace(/\s+/g, "");   // collect.js _normName과 같음
const readLocal = f => JSON.parse(fs.readFileSync(path.join(D, f), "utf8"));
const git = cmd => execSync(`git -C "${ROOT}" ${cmd}`, { encoding: "utf8", maxBuffer: 1 << 28, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
const readOrigin = f => JSON.parse(git(`show ${REF}:docs/data/${f}`));
let adult = new Map();   // 요일연재 성인작 id → 이름
// 조사: 마지막 글자 받침 있으면 a(은/을), 없으면 b(는/를)
const josa = (w, a, b) => { const c = String(w).trim().slice(-1).charCodeAt(0); return w + (c >= 0xAC00 && c <= 0xD7A3 && (c - 0xAC00) % 28 > 0 ? a : b); };
const namesOf = ids => { const n = ids.map(id => adult.get(id) || id); return n.slice(0, 3).join(", ") + (n.length > 3 ? ` 외 ${n.length - 3}개` : ""); };

/* 윈도우 알림(토스트). scenario=reminder라 '확인'을 누를 때까지 화면에 남음 */
function toast(title, body) {
  log("알림:", title, "|", body);
  if (DRY) return;
  const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  const xml = `<toast scenario="reminder"><visual><binding template="ToastGeneric"><text>${esc(title)}</text><text>${esc(body)}</text></binding></visual><actions><action content="확인" arguments="dismiss" activationType="system"/></actions></toast>`;
  const ps = "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null;" +
    "[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null;" +
    "$x = New-Object Windows.Data.Xml.Dom.XmlDocument; $x.LoadXml('" + xml.replace(/'/g, "''") + "');" +
    "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show([Windows.UI.Notifications.ToastNotification]::new($x))";
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(ps, "utf16le").toString("base64")], { encoding: "utf8", windowsHide: true });
  if (r.status !== 0) log("알림 실패:", (r.stderr || "").trim().split("\n")[0]);
}

/* 지금 네이버웹툰 요일연재 성인작(이름) — 요일 8개 목록, 2초 간격 */
async function weekdayAdult() {
  const m = new Map();
  for (const w of ["mon", "tue", "wed", "thu", "fri", "sat", "sun", "dailyPlus"]) {
    const r = await fetch(`https://comic.naver.com/api/webtoon/titlelist/weekday?week=${w}&order=user`, { headers: { "User-Agent": UA, Referer: "https://comic.naver.com/webtoon" } });
    if (!r.ok) throw new Error(`요일 목록 ${w} ${r.status}`);
    for (const t of ((await r.json()).titleList || [])) if (t.adult === true) m.set(String(t.titleId), t.titleName);
    await sleep(2000);
  }
  return m;
}

/* 디버그 크롬 성인 인증 상태 — 탭을 열지 않고 크롬 쿠키로 성인작 회차 목록 1번 요청.
   -1 = 디버그 크롬 꺼짐, 0 = 크롬은 켜졌는데 연결 실패(멈춘 탭 등), 200 = 인증됨, 401 등 = 인증 안 됨 */
async function adultVerified(id) {
  try { const r = await fetch("http://localhost:9222/json/version"); if (!r.ok) return -1; } catch (e) { return -1; }
  const { chromium } = require("playwright-core");
  let b;
  try {
    b = await chromium.connectOverCDP("http://localhost:9222", { timeout: 30000 });
    const ctx = b.contexts()[0];
    if (!ctx) return 0;
    const r = await ctx.request.get(`https://comic.naver.com/api/article/list?titleId=${id}&page=1&sort=DESC`, { headers: { Referer: `https://comic.naver.com/webtoon/list?titleId=${id}` } });
    return r.status();
  } catch (e) { return 0; }
  finally { if (b) await b.close().catch(() => {}); }   // CDP는 연결만 끊음(사용자 크롬은 그대로)
}

/* 다른 수집기(아침 PC 수집·18시 대타·성인 수집)가 돌고 있는지 */
function busy() {
  const ps = "@(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'collect_local|collect_fallback|collect_adult_pw' }).Count";
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { encoding: "utf8", windowsHide: true });
  return Number((r.stdout || "0").trim()) > 0;
}
async function waitIdle() {   // 마감까지 기다림(상한 없음 — 성인 전체 수집은 40분 가까이 걸림)
  let said = false;
  while (busy() && Date.now() < DEADLINE) { if (!said) { log("다른 수집기가 도는 중 — 끝날 때까지 기다림"); said = true; } await sleep(60e3); }
  if (said) log("다른 수집기 끝남");
  return Date.now() < DEADLINE;
}

/* 최신으로 맞춤. 실패하면 리베이스를 되돌리고 원격 데이터로 판정(로컬 파일이 충돌 상태로 남지 않게) */
function pullLatest() {
  if (DRY) return false;
  try { git("pull -q --rebase --autostash -X theirs origin main"); return true; }
  catch (e) { log("git pull 실패 — 원격 데이터로 판정:", first(e)); try { git("rebase --abort"); } catch (_) {} return false; }
}

/* 빠진 것 계산 */
function findMissing(det, ex, sd) {
  const ep = [], dl = [], noProduct = [];
  for (const [id, name] of adult) {
    const d = det[id] || {};
    if (d.epAt !== TODAY) ep.push(id);
    const k = norm(name);
    const cand = new Set(((ex.map || {})[k] || []).filter(x => x.kind === "comic").map(x => Number(x.pn)));
    if (ex.link && ex.link[k]) cand.add(Number(ex.link[k]));
    if (!cand.size) { noProduct.push(id); continue; }
    if ([...cand].some(pn => sd[pn] && sd[pn].at === TODAY && sd[pn].dl)) continue;   // 오늘 다운수 있음
    const unseen = [...cand].filter(pn => !(ex.seen && ex.seen[pn] === TODAY));
    if (unseen.length) dl.push({ id, pns: unseen });   // 오늘 아직 안 본 상품 → 받아야 함
  }
  return { ep, dl, noProduct };
}

/* 시리즈 연결 후보가 없는 성인작: 시리즈 검색(로그아웃, 1번씩)으로 코믹 상품을 찾음 — collect.js searchLinkWebtoons와 같은 규칙 */
async function searchProducts(ids, det) {
  const found = [];
  for (const id of ids) {
    const name = adult.get(id);
    try {
      const r = await fetch(`https://series.naver.com/search/search.series?t=all&q=${encodeURIComponent(name)}`, { headers: { "User-Agent": UA, Referer: "https://series.naver.com/" } });
      const hit = r.ok ? C.pickSeriesHit(C.parseSeriesSearch(await r.text()), name, (det[id] || {}).ep || 0) : null;
      if (hit && hit.kind === "comic") { found.push({ id, key: norm(name), pn: Number(hit.pn) }); log(`시리즈 상품 찾음: ${name} → ${hit.pn} (${hit.title})`); }
      else log(`시리즈에 없음: ${name}`);
    } catch (e) { log(`시리즈 검색 실패: ${name} ${first(e)}`); }
    await sleep(2000);
  }
  return found;
}

/* 지금 상태로 판정. found = 검색으로 찾은 상품(아직 map에 없으면 다운수 빠짐으로 넣고 --link로 넘김) */
function judge(src, found) {
  const det = src("details.json"), ex = src("series_extra.json"), sd = src("series_details.json");
  const cdpDone = ex.cdpDate === TODAY;
  const miss = findMissing(det, ex, sd);
  const links = found.filter(f => miss.noProduct.includes(f.id));
  for (const f of links) miss.dl.push({ id: f.id, pns: [f.pn] });
  const epIds = miss.ep.filter(id => det[id] && det[id].adult === true);   // 무료/유료를 받을 수 있는 것(작품 목록에 성인으로 있어야 성인 수집기가 돎)
  const epCannot = miss.ep.filter(id => !epIds.includes(id));             // 작품 목록에 성인 표시가 없어 오늘은 무료/유료를 못 받는 것
  const dlIds = miss.dl.map(x => x.id);
  const pns = [...new Set(miss.dl.flatMap(x => x.pns))];
  const todo = [...new Set([...epIds, ...dlIds])];                         // 성인 수집기로 받을 수 있는 작품
  return { det, ex, sd, cdpDone, miss, epIds, epCannot, dlIds, pns, todo, links };
}

const autoDone = () => { try { return git(`log -30 --pretty=%s ${REF}`).split("\n").some(l => l.trim() === "auto: 랭킹 자동수집 " + TODAY); } catch (e) { return false; } };   // GitHub·18시 대타 같은 커밋 이름(collect_fallback.js PREFIX)

async function main() {
  if (args.includes("--toast-test")) { toast("네이버 성인웹툰 알림 시험", "알림이 이렇게 뜹니다. '확인'을 누르면 닫혀요."); return; }
  if (!DRY && (Date.now() < START || Date.now() >= DEADLINE)) { log(`확인 시간(${TODAY} 15~23시)이 아니라 건너뜀 — 매일 16시 작업이 확인`); return; }
  log(`성인 신작 확인 시작 · 수집일 ${TODAY}${DRY ? " (판정만)" : ""}`);

  for (let i = 0; ; i++) {
    try { adult = await weekdayAdult(); break; }
    catch (e) { if (i >= 2) { log("요일 목록을 못 받아 끝:", first(e)); return; } await sleep(60e3); }
  }
  log(`요일연재 성인 ${adult.size}개`);

  // 1) 오후 자동수집이 성인작을 전부 작품 목록에 성인으로 넣을 때까지(또는 오늘 자동수집 커밋이 올라올 때까지, 21시까지) 3분마다 GitHub 확인 — 네이버 요청 없음
  let det;
  for (;;) {
    try { if (!DRY) git("fetch -q origin main"); det = readOrigin("details.json"); } catch (e) { log("git 확인 실패:", first(e)); }
    const absent = det ? [...adult.keys()].filter(id => !det[id] || det[id].adult !== true) : [...adult.keys()];
    if (det && !absent.length) break;
    if (det && autoDone()) { log(`오늘 자동수집은 올라왔지만 작품 목록에 성인으로 없는 작품: ${namesOf(absent)}`); break; }
    if (Date.now() >= REMIND || DRY) { log(`작품 목록에 아직 성인으로 없는 작품: ${absent.length ? namesOf(absent) : "-"}`); break; }
    await sleep(3 * 60e3);
  }
  if (!det) { log("작품 목록을 못 읽어 끝"); return; }

  // 2) 아침 성인 수집 등 다른 수집기가 돌고 있으면 끝난 뒤 최신으로 맞추고 판정
  if (!DRY && !(await waitIdle())) { log("마감까지 다른 수집기가 안 끝나 끝"); return; }
  const src = () => (pullLatest() ? readLocal : readOrigin);
  const src0 = src();
  let J = judge(src0, []);
  let found = [];
  if (J.miss.noProduct.length) {
    log(`시리즈 연결 후보 없음: ${namesOf(J.miss.noProduct)} — 시리즈에서 검색`);
    found = await searchProducts(J.miss.noProduct, J.det);
    J = judge(src0, found);
  }
  log(`아침 성인 수집 ${J.cdpDone ? "됨" : "안 됨"} · 무료/유료 빠짐 ${J.miss.ep.length}개(작품 목록에 성인 표시 없음 ${J.epCannot.length}) · 시리즈 다운수 빠짐 ${J.dlIds.length}개(상품 ${J.pns.join(",") || "-"})`);
  if (!J.todo.length && !J.epCannot.length) { log("빠진 성인작 없음 — 끝"); return; }
  const laterNote = j => j.epCannot.length ? ` ${josa(namesOf(j.epCannot), "은", "는")} 작품 목록에 성인 표시가 아직 없어 무료/유료가 내일 아침 들어가요.` : "";
  if (!J.todo.length) { toast("네이버 성인웹툰: 오늘은 못 받아요", `${namesOf(J.epCannot)} — 자동수집이 아직 작품 목록에 성인으로 안 넣어서 오늘은 못 받아요. 내일 아침 성인 수집 때 들어가요.`); return; }
  const whatOf = j => j.cdpDone
    ? `성인 신작 ${j.todo.length}개(${namesOf(j.todo)})의 ${[j.epIds.length ? "무료/유료 회차" : "", j.dlIds.length ? "시리즈 다운수" : ""].filter(Boolean).join("·")}를 아직 못 받았어요.`
    : `오늘 성인 수집이 아직이에요(요일연재 성인 ${j.todo.length}개 빠짐).`;
  toast("네이버 성인웹툰: 크롬 성인 인증해 주세요", `${whatOf(J)} 디버그 크롬에서 성인 인증하면 자동으로 받아요(23시까지).${laterNote(J)}`);
  if (DRY) return;

  // 3) 성인 인증될 때까지 5분마다 확인 → 되면 보충 수집(실제로 수집한 뒤에도 빠진 게 남으면 최대 3번)
  const firstAt = Date.now();
  const startIds = J.todo, startEpIds = J.epIds, startDlIds = J.dlIds;
  let reminded = false, connFail = 0, runs = 0, fails = 0, verified = false, idleTimeout = false, left = startIds;
  const pushedOK = () => {   // 사이트 반영 확인: 로컬에만 있는 커밋이 없고, 커밋 안 된 데이터 수정도 없어야 함(fetch가 실패해도 아래 두 검사는 함)
    try { git("fetch -q origin main"); } catch (e) {}
    let ahead = 0, dirty = "";
    try { ahead = Number(git("rev-list --count origin/main..HEAD").trim()); } catch (e) {}
    try { dirty = git("status --porcelain --untracked-files=no docs/data").trim(); } catch (e) {}
    return !ahead && !dirty;
  };
  while (Date.now() < DEADLINE) {
    if (!reminded && !runs && !verified && firstAt < REMIND && Date.now() >= REMIND) { reminded = true; toast("네이버 성인웹툰: 아직 성인 인증 전이에요", `${whatOf(J)} 23시까지 디버그 크롬에서 성인 인증하면 자동으로 받아요.${laterNote(J)}`); }
    const st = await adultVerified(J.epIds[0] || J.todo[0]);
    if (st === 200) verified = true;
    connFail = st === 0 ? connFail + 1 : 0;
    if (st === 200 || connFail >= 3) {   // 연결만 계속 실패하면(멈춘 탭 등) 탭 복구를 하는 수집기에 맡겨 종료코드로 판단
      if (!(await waitIdle())) { idleTimeout = true; break; }
      J = judge(src(), found);   // 기다리는 동안 다른 수집이 받았을 수 있으니 다시 판정
      left = J.todo.filter(id => startIds.includes(id));
      if (!left.length) { toast("네이버 성인웹툰: 보충 완료", `빠졌던 ${josa(namesOf(startIds), "을", "를")} 다른 수집이 이미 받았어요.${laterNote(J)}`); return; }
      const a = J.cdpDone
        ? ["--cdp", "--push", "--favonly", "--max=1000", `--ids=${J.epIds.join(",") || "0"}`,   // --ids=0: 무료/유료는 받을 게 없을 때(빈 값이면 성인 전체를 다시 돎)
          ...(J.pns.length ? [`--pns=${J.pns.join(",")}`] : [])]
        : ["--cdp", "--push", "--max=1000"];
      if (J.links.length) a.push(`--link=${Buffer.from(JSON.stringify(J.links.map(f => ({ key: f.key, pn: f.pn })))).toString("base64url")}`);
      log("보충 수집 시작:", a.map(x => x.startsWith("--link=") ? "--link=(" + J.links.map(f => f.pn).join(",") + ")" : x).join(" "));
      const r = spawnSync(process.execPath, [path.join(__dirname, "collect_adult_pw.js"), ...a], { cwd: ROOT, stdio: "inherit", windowsHide: true });
      log("보충 수집 끝 · 종료코드", r.status);
      connFail = 0;
      if (r.status !== 0) {   // 2 = 성인 인증 안 됨, 3 = 다른 성인 수집이 도는 중, 1/null = 크롬 연결 실패 등 → 수집을 못 한 것이라 횟수로 안 셈
        fails++;
        log(`수집기가 수집하지 못함(종료코드 ${r.status}) — 5분 뒤 다시`);
        await sleep(5 * 60e3);
        continue;
      }
      runs++;
      const pushed = pushedOK();
      J = judge(readLocal, found);
      left = J.todo.filter(id => startIds.includes(id));
      if (!left.length || runs >= 3) {
        const okEp = startEpIds.filter(id => !J.miss.ep.includes(id)).length, okDl = startDlIds.filter(id => !J.dlIds.includes(id)).length;
        const detail = startIds.length <= 3 ? " — " + startIds.map(id => { const d = J.det[id] || {}; const pn = (J.ex.link || {})[norm(adult.get(id))]; const s = pn && J.sd[pn]; return `${adult.get(id)} ${d.ep || "?"}화(무료 ${d.free ?? "?"}·유료 ${d.paid ?? "?"})${s && s.dl ? ` 다운로드 ${s.dl}` : ""}`; }).join(", ") : "";
        const title = !left.length ? "보충 완료" : (okEp + okDl ? "일부만 받았어요" : "못 받았어요");
        toast("네이버 성인웹툰: " + title,
          `무료/유료 ${okEp}/${startEpIds.length} · 시리즈 다운수 ${okDl}/${startDlIds.length}${detail}${left.length ? ` · 못 받음: ${namesOf(left)}` : ""}${laterNote(J)}${pushed ? "" : " · ⚠ 사이트 반영(푸시)이 안 됐어요"}`);
        return;
      }
      log(`${runs}번째 보충 뒤에도 빠짐: ${namesOf(left)} — 5분 뒤 다시`);
    }
    await sleep(5 * 60e3);
  }
  const why = idleTimeout ? "다른 수집이 23시까지 안 끝나서" : runs ? "보충을 다 못 끝내서" : (verified || fails) ? "수집기가 크롬에서 수집하지 못해서" : "23시까지 성인 인증이 안 돼서";
  toast("네이버 성인웹툰: 오늘은 못 받았어요", `${why} ${josa(namesOf(left), "은", "는")} 오늘 못 받았어요. 내일 아침 성인 수집 때 들어가요.${laterNote(J)}`);
}

main().catch(e => { log("오류로 끝남:", (e && e.stack) || e); toast("네이버 성인웹툰: 확인 중 오류", `성인 신작 확인이 오류로 멈췄어요(${first(e)}). scripts/adult_newcheck.log를 봐 주세요.`); });
