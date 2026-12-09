/* 네이버웹툰 회차 댓글 분석 — 추가분 갱신 (손으로만 실행). 이미 분석한 작품에 그 뒤 익은 회차를 덧붙인다.
 *
 * 왜 cmt_pilot 을 다시 안 돌리나: pilot 은 전 회차를 다시 모으고 반복 반응 묶음도 새로 정해 사이트 파일을 통째로 바꾼다(자세히 칸도 지워짐, 작품당 수십 센트).
 * 여기서는 ① 사이트 파일의 묶음을 그대로 쓰고(1단계 없음) ② 아직 안 읽은 회차만 모아 표시·회차 요약·불호 재확인을 하고
 * ③ 결과를 패치(cmt_out/update.json — 댓글 원문·번호 없음)로 남긴다. 사이트 반영은 apply_update.mjs 가 최신 main 위에서(기준 지문이 같을 때만).
 *
 * 대상 회차 = (대기 목록 ∪ 사이트 마지막 번호 뒤 새 회차) 중 지금 공개(미리보기 아님)·댓글 있는 것 전부 — 새 회차는 바로 읽는다.
 *   유료 미리보기(선공개)는 무료가 되면 대상(그때까지 대기). 완결 뒤 유료로 바뀐 회차(공개 목록의 유료)는 기다리지 않고 공개로 셈.
 *   성인작은 목록을 못 읽어 미리보기를 모르니 최신 5개 번호는 기다림.
 *   첫 실행의 대기 목록 = 10월에 미리보기였던 회차 + 마지막 공개 3화(그땐 댓글이 덜 쌓였고 급증 판정에서도 빠졌음) → 새 값으로 바꿈.
 * 임시 회차(prov:1): 뒤에 판정용 회차가 5화 안 되거나 최신 공개 3화인 대상. 급증 배수·급감은 4판이 지금 재는 그대로 붙임(최신 3화는 없음, 그 앞은 있는 만큼).
 *   뒤 5화가 찼어도 상위 급증 5개·급감 지점에 아직 임시인 회차가 끼어 있어 순위에서 밀린 대상도 임시(그 회차가 확정되면 순위가 바뀔 수 있어서).
 *   다음 실행마다 새 댓글 수로 배수·휴재·표시만 다시 잰다(rescore — AI·댓글 다시 읽기 없음, 돈 0). 뒤 5화가 다 차면 확정(날짜로는 확정 안 함 — 시즌 휴재 뒤 이어지면 다시 재야 해서):
 *   뒤 5화가 찼을 때 처음으로 작품 상위 급증·급감 지점(또는 그 다음 화)이 되면 공개 직후 댓글이 있어야 해서 그 회차만 다시 읽어 바꾼다(replace —
 *   순위 다툼이 남았으면 다시 읽은 뒤에도 임시, 급감 짝 한쪽이 404 면 둘 다 임시로 두고 다음 실행에서 같이).
 *   이미 급증·급감이던 임시 회차는 확정 때 순위 밖이 돼도 표시를 그대로 둔다(오락가락하지 않게 — 배수만 새 값). 급감 표시였는데 상위 급증이 되면 '급증'으로만 바꿈(공개 직후 댓글은 이미 있음).
 * 작품마다 처음 분석한 방식 그대로 읽는다(회차끼리 숫자를 비교할 수 있게):
 *   4판 = 공감순 5%(30~150) + 튄 회차 공개 직후 100개 / 예전 방식(legacy) = 공감순 15개(= 네이버 베스트) + 튄 회차 공개 직후 500개.
 * 급증·급감은 4판 규칙 그대로 작품 전체를 새로 센 댓글 수로 다시 재고, 표시는 대상 회차에만 붙인다(예전 회차 값은 그대로).
 *
 *   node scripts/cmt/cmt_update.mjs --ids all|id,id [--plan] [--refresh-analysis none|auto|all|id,id] [--legacy match|skip]
 *        [--cap-usd 3] [--limit-usd 30] [--wait-min 320] [--collect-min 200] [--spike-scope global|new] [--include-latest] [--collect-only]
 *   --include-latest: 끝난 작품으로 보고(완결작·날짜가 없는 성인 완결작 등) 최신 번호까지 읽고 임시 없이 확정. 작품 번호를 골라서만(--ids all 과 같이 못 씀).
 *   --plan: 네트워크·AI 없이 사이트 파일 + ep_counts + 회차 목록(docs/data/episodes)으로 작품별 대상·비용 어림만 찍음(--ep-counts·--episodes 로 바꿈).
 *   CMT_MOCK=1 이면 가짜 답(돈 안 듦). CMT_MOCK=1 CMT_FIXTURE=scripts/cmt/test/fixture.json 이면 네이버 대신 시험용 가짜 자료.
 */
import { readFileSync, writeFileSync, existsSync, appendFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { CFG } from "./cmt_config.mjs";
import * as AI from "./cmt_ai.mjs";
import { judge } from "./cmt_judge.mjs";
import { createBatcher, costOf as rawCost } from "./batch.mjs";
import { MASK, KINDS, siteMode, octoberTail, siteFingerprint, mergeSite, maxNoOf } from "./site_merge.mjs";
const require = createRequire(import.meta.url);

const MOCK = !!process.env.CMT_MOCK, FIXTURE = process.env.CMT_FIXTURE || "";
if (FIXTURE && !MOCK) throw new Error("CMT_FIXTURE(시험용 가짜 자료)는 CMT_MOCK=1 과 같이만 씁니다 — 가짜 자료로 돈을 쓰지 않게");
const N = FIXTURE ? await import("./fixture_net.mjs") : await import("./naver_cmt.mjs");

const STATE = "state/ai_state.json";
const HAIKU = { model: "claude-haiku-5-5", effort: "medium" };
const SONNET = { model: "claude-sonnet-5-5", effort: "medium" };
const HAIKU_LOW = { model: "claude-haiku-5-5", effort: "low" };
const EST_PER_COMMENT = 0.00009;   // 표시+불호 재확인: 댓글 1개당 (cmt_pilot 과 같음, 10월 실측과 맞음)
const EST_RECHECK_PER = 0.0006;
const EST_EPSUM_PER_EP = 0.00015;
const EST_ANALYSIS_WORK = 0.12;
const EST_DEEP_WORK = 0.18;        // deep_dive 다시(작품 1개, --plan 어림에만)
const EPSUM_GROUP = 8;
const FOLLOW = Math.max(CFG.baseEps, CFG.dropWin + 1);   // 급증 배수(뒤 5화 중앙값)·급감 지점(뒤 4화)이 다 정해지려면 뒤에 있어야 하는 회차 수 — 모자라면 임시
const IDLE_DAYS = 28;              // --plan 알림만: 마지막 공개가 이만큼 지난 작품은 끝났을 수 있음(끝났으면 --include-latest 로 골라 확정 — 날짜만으로는 확정 안 함)
const ADULT_HOLD = 5;              // 성인작은 미리보기를 못 가리니 최신 번호 몇 개는 유료일 수 있어 기다림(10월 일반 작품 미리보기 평균 ~4.5개)
const LEGACY_NEED = 15, LEGACY_EARLY = 500;   // 예전 방식 작품은 그때 표본 크기 그대로
const MAX_IDS = 130;               // 작품 116개 기준 네이버 요청 ~1,100번(2초 간격 ~40분) — 한 번에 끝나서 스스로 다시 부르지 않음

const args = { ids: null, site: "docs/data/cmt", out: "cmt_out", epCounts: "docs/data/ep_counts", episodes: "docs/data/episodes", capUsd: 3, limitUsd: 30, waitMin: 320, collectMin: 200,
  refresh: "none", legacy: "match", includeLatest: false, spikeScope: "global", plan: false, collectOnly: false, summary: null };
for (let i = 2; i < process.argv.length; i++) {
  const k = process.argv[i], v = () => { const x = process.argv[++i]; if (x == null) throw new Error(k + " 값이 없습니다"); return x; };
  if (k === "--ids") args.ids = v();
  else if (k === "--site") args.site = v();
  else if (k === "--out") args.out = v();
  else if (k === "--ep-counts") args.epCounts = v();
  else if (k === "--episodes") args.episodes = v();
  else if (k === "--cap-usd") args.capUsd = Number(v());
  else if (k === "--limit-usd") args.limitUsd = Number(v());
  else if (k === "--wait-min") args.waitMin = Number(v());
  else if (k === "--collect-min") args.collectMin = Number(v());
  else if (k === "--refresh-analysis") args.refresh = v();
  else if (k === "--legacy") args.legacy = v();
  else if (k === "--spike-scope") args.spikeScope = v();
  else if (k === "--include-latest") args.includeLatest = true;
  else if (k === "--plan") args.plan = true;
  else if (k === "--collect-only") args.collectOnly = true;
  else if (k === "--summary") args.summary = v();
  else throw new Error("모르는 옵션: " + k);
}
for (const k of ["limitUsd", "capUsd", "waitMin", "collectMin"]) if (!Number.isFinite(args[k]) || args[k] <= 0) throw new Error(`${k} 값이 숫자가 아닙니다`);
if (!/^(none|auto|all|\d{3,9}(,\d{3,9})*)$/.test(args.refresh)) throw new Error("--refresh-analysis 는 none|auto|all 또는 작품 번호 목록");
if (!["match", "skip"].includes(args.legacy)) throw new Error("--legacy 는 match|skip");
if (!["global", "new"].includes(args.spikeScope)) throw new Error("--spike-scope 는 global|new");
const refreshIds = /^\d/.test(args.refresh) ? new Set(args.refresh.split(",")) : null;
if (!args.ids) throw new Error("--ids all 또는 작품 번호(titleId)를 쉼표로 넣어 주세요");
// 끝난 작품 표시는 작품마다 — 전부에 걸면 연재 중인 작품의 최신 회차가 배수 없이 굳고 성인작 유료 회차까지 읽음
if (args.includeLatest && args.ids === "all") throw new Error("--include-latest 는 끝난 작품 번호를 골라서만(--ids id,id)");
const ids = args.ids === "all" ? readdirSync(args.site).filter((f) => /^\d+\.json$/.test(f)).map((f) => f.slice(0, -5)).sort((a, b) => a - b)
  : [...new Set(args.ids.split(",").map((s) => s.trim()).filter(Boolean))];   // 같은 번호 두 번 = 돈 두 번이라 하나로
if (!ids.length || ids.length > MAX_IDS || ids.some((x) => !/^\d{3,9}$/.test(x))) throw new Error(`--ids 는 all 또는 작품 번호 1~${MAX_IDS}개`);
for (const id of ids) if (!existsSync(join(args.site, `${id}.json`))) throw new Error(`사이트 파일이 없는 작품: ${id} — 처음 분석하는 작품은 cmt_pilot 으로`);

const T_START = Date.now();
const kst = () => new Date(Date.now() + 9 * 3600e3).toISOString();
const DAY = N.TODAY || kst().slice(0, 10);
const MONTH = kst().slice(0, 7);
const log = (...a) => console.log(...a);
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const r2 = (x) => Math.round(x * 100) / 100;
const clip = (t, n) => N.cut(String(t).trim().replace(/\s+/g, " "), n);
const readSite = (id) => JSON.parse(readFileSync(join(args.site, `${id}.json`), "utf8"));
const hasDeep = (site) => JSON.stringify(site.analysis || {}).includes('"deep"');
const needOf = (mode, count) => mode === "legacy" ? LEGACY_NEED : Math.min(CFG.popMax, Math.max(CFG.popMin, Math.round((count || 0) * CFG.popPct)));

// ---------------- --plan: 네트워크 없이 어림 ----------------
// ep_counts(답글 포함 댓글 수, 매일 수집)로 새 번호를, 회차 목록(docs/data/episodes — 유료 여부·날짜)으로 지금 공개인지를 보고 collectWork 규칙을 흉내 냄.
// 댓글 ≈ 답글 뺀 몫(0.71) × 5% + 튄 회차 공개 직후. 임시 회차는 다음 실행부터 다시 재기(AI 0) — 확정 때 처음 튀면 다시 읽기(10월 튄 비율로 어림).
function plan() {
  const shards = {};
  const ecOf = (id) => {
    const k = Number(id) % 16;
    if (!(k in shards)) { try { shards[k] = JSON.parse(readFileSync(join(args.epCounts, `${k}.json`), "utf8")).works || {}; } catch { shards[k] = {}; } }
    return shards[k][id] || null;
  };
  const epList = (id) => { try { return JSON.parse(readFileSync(join(args.episodes, `${id}.json`), "utf8")).eps || null; } catch { return null; } };
  const idle = [];
  const rows = [], T = { works: 0, v4: 0, legacy: 0, skipped: 0, newNos: 0, targets: 0, repl: 0, prov: 0, wait: 0, held: 0, provOld: 0, comments: 0, early: 0, req: 0, reqRescore: 0, tag: 0,
    promo: 0, promoUsd: 0, auto: 0, autoDeep: 0, sel: 0, selDeep: 0 };
  for (const id of ids) {
    const site = readSite(id), mode = siteMode(site);
    if (mode === "legacy" && args.legacy === "skip") { T.skipped++; rows.push(`${id} ${site.title} | 예전 방식 — 건너뜀(--legacy skip)`); continue; }
    const pending = (site.upd && site.upd.pending) || octoberTail(site), pset = new Set(pending);
    const maxNo = maxNoOf(site), fromNo = Math.min(...pending, maxNo + 1);
    const siteBy = new Map(site.eps.map((e) => [e.no, e]));
    const ec = ecOf(id);
    const cnt = (no) => ec && no >= ec.s && no < ec.s + ec.c.length ? ec.c[no - ec.s] || 0 : 0;
    const has = (no) => cnt(no) > 0 || ((siteBy.get(no) || {}).c || 0) > 0;
    let epMax = maxNo;
    if (ec) for (let i = ec.c.length - 1; i >= 0; i--) if (ec.c[i] > 0) { epMax = Math.max(maxNo, ec.s + i); break; }
    const newNos = []; for (let no = maxNo + 1; no <= epMax; no++) if (cnt(no) > 0) newNos.push(no);
    const adult = !site.eps.some((e) => e.d);   // 날짜가 하나도 없음 = 성인작(목록을 못 읽어 미리보기를 모름)
    // 지금 공개인 번호: 회차 목록(공개 목록만 — charge 는 완결 뒤 유료화라 공개로 셈)에 있으면 공개(목록보다 새 번호는 그 뒤 나온 미리보기로 봄),
    // 목록이 없으면 ep_counts 끝 − 10월 미리보기 수(최대 8, 성인작은 최신 5개 보류)
    const L = adult ? null : epList(id), lp = L ? L.filter((e) => has(e.no)) : [];
    const lastD = lp.reduce((m, e) => { const x = String(e.date || "").match(/^(\d{2})\.(\d{2})\.(\d{2})$/); const d = x ? `20${x[1]}-${x[2]}-${x[3]}` : ""; return d > m ? d : m; }, "");
    const isIdle = !!lastD && (Date.parse(DAY) - Date.parse(lastD)) / 864e5 >= IDLE_DAYS;
    const pubSet = new Set(site.eps.filter((e) => !e.pv && (e.c || 0) > 0).map((e) => e.no));
    if (lp.length) for (const e of lp) pubSet.add(e.no);
    else {
      const top = epMax - (adult ? ADULT_HOLD : Math.min(8, site.eps.filter((e) => e.pv).length));
      for (let no = fromNo; no <= top; no++) if (has(no)) pubSet.add(no);
      for (const no of pending) if (no > top) pubSet.delete(no);
    }
    const pubNos = [...pubSet].sort((a, b) => a - b), usable = pubNos.slice(0, Math.max(0, pubNos.length - CFG.skipLatest));
    const settled = new Set(usable.slice(0, Math.max(0, usable.length - FOLLOW)));
    const cand = [...new Set([...pending, ...newNos])].filter(has);
    // 임시 = 뒤 5화가 안 참(순위 다툼으로 임시가 되는 건 댓글 수 추이를 다 재야 알아서 여기선 안 셈 — 조금 적게 나옴)
    const targets = cand.filter((no) => pubSet.has(no)), prov = targets.filter((no) => !settled.has(no));
    const waitN = cand.length - targets.length, heldN = adult ? Math.min(ADULT_HOLD, newNos.length) : 0;
    const provOld = site.eps.filter((e) => e.prov).length;
    const root = (no) => cnt(no) ? cnt(no) * 0.71 : ((siteBy.get(no) || {}).c || 0);
    const needAt = (no) => mode === "legacy" ? Math.min(LEGACY_NEED, Math.round(root(no))) : Math.min(CFG.popMax, Math.max(CFG.popMin, Math.round(root(no) * CFG.popPct)));
    const best = targets.reduce((t, no) => t + needAt(no), 0);
    // 튄 회차 공개 직후 댓글: 10월에 튄 회차였던 비율만큼 나온다고 보고 회차당 100개(예전 방식 500개, 댓글이 적으면 그만큼)
    const kRate = site.eps.filter((e) => e.k).length / Math.max(1, site.eps.filter((e) => e.n).length);
    const deepN = Math.round(targets.length * kRate), avgRoot = targets.length ? targets.reduce((t, no) => t + root(no), 0) / targets.length : 0;
    const earlyPer = Math.round(Math.min(mode === "legacy" ? LEGACY_EARLY : CFG.earlyN, avgRoot));
    const early = deepN * earlyPer, comments = best + early;
    const tag = comments * EST_PER_COMMENT + targets.length * EST_EPSUM_PER_EP;
    // 확정 때 다시 읽기: 임시(이번 + 이미 있던) × 10월 튄 비율 — 지금 이미 튀어 표시가 붙는 것도 섞인 넉넉한 어림. 회차마다 공감순 + 공개 직후 다시 표시·요약
    const provAll = prov.length + provOld, promoN = provAll * kRate;
    const provNos = prov.length ? prov : site.eps.filter((e) => e.prov).map((e) => e.no);
    const avgNeed = provNos.length ? provNos.reduce((t, no) => t + needAt(no), 0) / provNos.length : 0;
    const avgEarlyP = Math.min(mode === "legacy" ? LEGACY_EARLY : CFG.earlyN, provNos.length ? provNos.reduce((t, no) => t + root(no), 0) / provNos.length : 0);
    const promoUsd = promoN * ((avgNeed + avgEarlyP) * EST_PER_COMMENT + EST_EPSUM_PER_EP);
    const deep = hasDeep(site);
    const auto = targets.length > 0 && targets.length >= Math.max(8, 0.1 * site.eps.length);
    const sel = targets.length > 0 && (args.refresh === "all" || (refreshIds && refreshIds.has(id)) || (args.refresh === "auto" && auto));
    if (isIdle && (prov.length || site.eps.some((e) => e.prov))) idle.push(id);
    T.works++; T[mode]++; T.newNos += newNos.length; T.targets += targets.length; T.repl += targets.filter((no) => siteBy.has(no)).length; T.prov += prov.length; T.wait += waitN; T.held += heldN;
    T.provOld += provOld; T.comments += comments; T.early += early; T.tag += tag; T.promo += promoN; T.promoUsd += promoUsd;
    // 요청: 목록(최신순 20개씩 fromNo 까지, 성인은 401 1번 + 번호 찾기 2번) + 댓글 수(50화씩) + 공감순(대상마다) + 공개 직후(튄 회차마다)
    const listReq = adult ? 3 : Math.max(1, Math.ceil((epMax - fromNo + 1) / 20)), cntReq = Math.ceil((site.eps.length + newNos.length) / 50);
    T.req += listReq + cntReq + targets.length + deepN;
    if (provAll) T.reqRescore += (adult ? 3 : 1) + cntReq;   // 다음 실행의 다시 재기는 목록 첫 쪽 + 댓글 수만
    if (auto) { T.auto++; if (deep) T.autoDeep++; }
    if (sel) { T.sel++; if (deep) T.selDeep++; }
    rows.push(`${id} ${site.title} | ${mode === "legacy" ? "예전 방식" : "4판"} | 대기 ${pending.length} | 새 번호 ${newNos.length}${newNos.length ? ` (${newNos[0]}~${newNos[newNos.length - 1]})` : ""}` +
      ` | 지금 대상 ${targets.length}${targets.length ? ` (${targets[0]}~${targets[targets.length - 1]})` : ""} | 그중 임시 ${prov.length} | 미리보기 기다림 ${waitN}${heldN ? `(성인 최신 ${heldN} 보류)` : ""}${provOld ? ` | 임시 회차 ${provOld}개 있음` : ""}` +
      ` | 댓글≈${comments}${early ? `(공개 직후 ${early})` : ""} | 지금 $${tag.toFixed(3)} | 확정 때 다시 읽기≈${promoN.toFixed(1)}화 $${promoUsd.toFixed(3)} | deep ${deep ? "있음" : "없음"} | auto 다시 분석 ${auto ? "예" : "아니오"}${isIdle ? ` | 마지막 공개 ${lastD}(${IDLE_DAYS}일 넘음)` : ""}`);
  }
  const money = (x) => "$" + x.toFixed(2);
  const lines = [`## 댓글 분석 추가분 계획 (네트워크·AI 없음, ${DAY}) — 사이트 ${args.site} + ep_counts ${args.epCounts} + 회차 목록 ${args.episodes}`,
    "작품 | 방식 | 대기 | 새 번호 | 지금 대상 | 그중 임시 | 미리보기 기다림 | 댓글(어림) | 지금 $ | 확정 때 다시 읽기(어림) | deep | auto 다시 분석", ...rows, "",
    "== 합계 ==",
    `- 작품 ${T.works}개 (4판 ${T.v4} · 예전 방식 ${T.legacy})${T.skipped ? `, 건너뜀 ${T.skipped}` : ""} · 새 번호 ${T.newNos}개`,
    `- 지금 분석할 회차 ≈ ${T.targets} (대기 회차 바꿈 ${T.repl} + 새로 ${T.targets - T.repl}) · 그중 임시 ${T.prov} · 미리보기라 기다림 ${T.wait}${T.held ? `(성인작 최신 번호 보류 ${T.held} 포함)` : ""} · 이미 있는 임시 회차 ${T.provOld}개`,
    `- 댓글 ≈ ${T.comments.toLocaleString()}(그중 튄 회차 공개 직후 ≈ ${T.early.toLocaleString()}) · 네이버 요청 ≈ ${T.req}번 ≈ ${Math.round((T.req * 2.5) / 60)}분(요청 1번 2.5초)`,
    `- 지금 비용(표시·회차 요약): ${money(T.tag)}`,
    `- 다음 실행부터 임시 회차 다시 재기: AI $0 (임시 ${T.prov + T.provOld}개 — 댓글 수만 새로 세서 배수·급감·휴재·표시를 고침, 네이버 요청 ≈ ${T.reqRescore}번)`,
    `- 임시 회차가 확정될 때 처음 급증·급감이 돼 다시 읽을 회차 ≈ ${T.promo.toFixed(0)}화(작품별 10월 튄 회차 비율 × 임시 수, 지금 이미 튄 것도 섞인 넉넉한 어림) → ≈ ${money(T.promoUsd)} (공감순 + 공개 직후 다시 표시·요약, 여러 실행에 나뉨)`,
    `- + 작품·독자 분석 다시(auto 조건 ${T.auto}작품 × $${EST_ANALYSIS_WORK}): ${money(T.tag + T.auto * EST_ANALYSIS_WORK)}`,
    `- + deep_dive 다시(그중 deep 있던 ${T.autoDeep}작품 × $${EST_DEEP_WORK}): ${money(T.tag + T.auto * EST_ANALYSIS_WORK + T.autoDeep * EST_DEEP_WORK)}`,
    ...(args.refresh !== "none" ? [`- 이번 설정(--refresh-analysis ${args.refresh}): 다시 분석 ${T.sel}작품(deep 있던 ${T.selDeep}) → ${money(T.tag + T.sel * EST_ANALYSIS_WORK)} (+deep_dive ${money(T.selDeep * EST_DEEP_WORK)})`] : []),
    `- 어림 기준: 대상 = (대기 ∪ 새 번호) 중 지금 공개(회차 목록 docs/data/episodes 에 있음 — 공개 목록의 유료는 완결 뒤 유료화라 공개로 셈 · 목록이 없으면 ep_counts 끝−10월 미리보기 수(최대 8)), 성인작은 최신 ${ADULT_HOLD}개 보류 · 임시 = 뒤 공개 회차가 ${CFG.skipLatest}+${FOLLOW}화 안 됨(날짜로는 확정 안 함 — 끝난 작품은 --include-latest 로) · 댓글 = ep_counts×0.71×5%(30~150, 예전 방식 15) + 튄 회차(10월 비율) 공개 직후 100개(예전 방식 500)`,
    ...(idle.length ? [`- 마지막 공개가 ${IDLE_DAYS}일 넘은 작품 ${idle.length}개(임시 회차가 남음): 시즌 휴재면 그대로 두고(이어지면 다시 잼), 끝났으면 --ids ${idle.join(",")} --include-latest 로 임시 없이 확정(이미 쓴 임시 회차는 AI 없이 다시 재기만)`] : []),
    `- 실행 1번 상한(--cap-usd ${args.capUsd}): 모으는 중 예상이 상한에 닿으면 거기서 수집을 멈추고 모은 작품만 분석(나머지는 다음 실행). 한 번에 다 하려면 상한을 위 합계보다 크게`];
  log(lines.join("\n"));
  if (args.summary) appendFileSync(args.summary, lines.join("\n") + "\n");
}
if (args.plan) { plan(); process.exit(0); }

// ---------------- ① 수집: 대상 회차만 ----------------
const notes = [];
const note = (s) => { notes.push(s); log("  " + s); };
async function collectWork(id) {
  const site = readSite(id), mode = siteMode(site);
  if (mode === "legacy" && args.legacy === "skip") { note(`예전 방식 작품이라 건너뜀(--legacy skip): ${site.title} (${id})`); return { skipped: true }; }
  const i0 = N.workInfo(id);
  const info = { ...i0, title: i0.title && i0.title !== String(id) ? i0.title : site.title, genre: i0.genre || site.genre || "" };
  const pending = (site.upd && site.upd.pending) || octoberTail(site);
  const siteBy = new Map(site.eps.map((e) => [e.no, e]));
  const maxNo = maxNoOf(site), fromNo = Math.min(...pending, maxNo + 1);
  const ls = await N.fetchSeriesFrom(id, fromNo);
  // 목록이 401/403 = 성인작(로그인 필요). 성인작이 아닌데 그러면 막힌 것일 수 있다 — 성인 취급하면 미리보기를 공개로 읽고 굳혀 버리니 건너뜀
  if (ls.adult && !info.adult && site.eps.some((e) => e.d)) throw new Error("회차 목록이 401/403 인데 성인작이 아님(막혔을 수 있음)");
  const listBy = new Map(ls.episodes.map((e) => [e.no, e]));
  // 댓글 수는 작품 전체를 새로 센다(급증 기준선이 10월 숫자와 섞이지 않게) — 50화에 요청 1번
  const fresh = await N.fetchCounts(id, [...new Set([...siteBy.keys(), ...listBy.keys()])].sort((a, b) => a - b));
  if (ls.adult) { const pr = await N.fetchCounts(id, Array.from({ length: 3000 }, (_, i) => maxNo + 1 + i), true); for (const [k, v] of Object.entries(pr)) if (v > 0) fresh[k] = v; }
  const nos = [...new Set([...siteBy.keys(), ...listBy.keys(), ...Object.keys(fresh).map(Number).filter((n) => fresh[n] > 0)])].sort((a, b) => a - b);
  const all = nos.map((no) => {
    const L = listBy.get(no), o = siteBy.get(no) || null, count = fresh[no] ?? 0;
    return { no, label: (L && L.label) || "", date: (L && L.date) || (o && o.d) || "", preview: L ? L.preview : !ls.adult && !!(o && o.pv), count,
      inList: ls.adult ? count > 0 : !!L, old: o, ext: [], ratio: null };
  });
  const pub = all.filter((e) => !e.preview && e.count > 0);
  const usable = pub.slice(0, Math.max(0, pub.length - CFG.skipLatest));
  // 뒤에 판정용 회차가 FOLLOW 화 넘게 있으면 '확정', 아니면(최신 3화 포함) 대상이어도 임시(prov)로 쓰고 다음 실행에서 다시 잰다.
  // 날짜로는 확정하지 않음(4주 넘는 시즌 휴재 뒤 이어지면 끝 회차들도 다시 재야 함) — 끝난 작품은 --include-latest 로 골라서
  const settled = new Set(usable.slice(0, Math.max(0, usable.length - FOLLOW)).map((e) => e.no));
  const held = new Set(ls.adult && !args.includeLatest ? pub.slice(-ADULT_HOLD).map((e) => e.no) : []);
  const cand = new Set([...pending, ...all.filter((e) => e.no > maxNo).map((e) => e.no)]);
  const targets = all.filter((e) => cand.has(e.no) && e.inList && !e.preview && e.count > 0 && !held.has(e.no));
  // 지난 실행이 임시로 쓴 회차(대기 목록과 안 겹침). 지금 공개 목록에 없으면(지워짐 등) 손대지 않음
  const pubNos = new Set(pub.map((e) => e.no));
  const provOld = all.filter((e) => e.old && e.old.prov && !cand.has(e.no) && pubNos.has(e.no));
  const wait = cand.size - targets.length;
  if (!targets.length && !provOld.length) { log(`■ ${info.title} (${id}) — 새로 분석할 회차 없음 (기다리는 회차 ${wait}개)`); return null; }

  // 4판 급증·급감을 작품 전체에 한 번 재고, 뒤 5화가 찬 임시 회차가 처음으로 급증·급감 지점(또는 그 다음 화)이 되면 다시 읽는다(promo — 공개 직후 댓글이 필요)
  const fp4 = fourPan(usable), tnos = new Set(targets.map((e) => e.no));
  const provBy = new Map(provOld.map((e) => [e.no, e]));
  const rk = ranks(usable, fp4, (no) => tnos.has(no) || (provBy.has(no) && settled.has(no)));
  // 뒤 5화가 찼어도 아직 임시인 회차가 상위 급증·급감 지점을 차지해 밀린 회차(와 그 급감 짝)는 임시 — 그 회차가 확정되며 빠지면 이 회차가 들어갈 수 있어서
  const shaky = contested(usable, fp4, rk, (no) => !args.includeLatest && !settled.has(no));
  const final = (no) => args.includeLatest || (settled.has(no) && !shaky.has(no));
  const finProv = new Set(provOld.filter((e) => final(e.no)).map((e) => e.no));
  // 뒤 5화가 찬(배수가 다 정해진) 임시 회차는 상위에 들면 바로 다시 읽어 표시를 붙임 — 다른 회차와 순위 다툼이 남았으면 임시(prov) 그대로 다시 씀
  const ripe = new Set(provOld.filter((e) => args.includeLatest || settled.has(e.no)).map((e) => e.no));
  const bare = (no) => provBy.has(no) && !provBy.get(no).old.k;   // 임시 회차인데 아직 급증·급감 표시가 없음
  const promo = new Set();
  for (const no of rk.spikes) if (ripe.has(no) && bare(no)) promo.add(no);
  for (const x of rk.kept) {
    const e = usable[x.i], nx = usable[x.i + 1];
    // 이미 표시가 있는 임시 급감 지점은 확정될 때 dr 만 다시 잼(그때 짝도 읽음)
    if (!nx || !(tnos.has(e.no) || (ripe.has(e.no) && (bare(e.no) || finProv.has(e.no)))) || !(tnos.has(nx.no) || cand.has(nx.no) || bare(nx.no) || (nx.old && nx.old.k))) continue;
    if (ripe.has(e.no) && bare(e.no)) promo.add(e.no);
    if (bare(nx.no)) promo.add(nx.no);   // 짝(급감 시작)은 아직 임시여도 같이 — 반쪽 짝이 남지 않게
  }
  // 지난 실행이 쓴 급감 지점(dr)의 다음 화가 표시 없이 임시로 남음(그때 다시 읽기 실패 등) → 이번에 채움
  usable.forEach((e, i) => { const pv = i && usable[i - 1]; if (bare(e.no) && pv && pv.old && pv.old.u && pv.old.dr > 0) promo.add(e.no); });
  log(`■ ${info.title} (${id}) — ${mode === "legacy" ? "예전 방식" : "4판"}, 대상 ${targets.length}화 (바꿈 ${targets.filter((e) => e.old).length} + 새로 ${targets.filter((e) => !e.old).length}, 그중 임시 ${targets.filter((e) => !final(e.no)).length})` +
    `, 임시 다시 재기 ${provOld.length - promo.size}화 + 뒤 5화가 차 다시 읽기 ${promo.size}화, 기다림 ${wait}화${ls.adult ? ` (성인: 번호만${held.size ? `, 최신 ${held.size}개는 유료일 수 있어 기다림` : ""})` : ""}${args.includeLatest ? " (끝난 작품: 끝까지 확정)" : ""}`);

  // 공감순(처음 분석한 방식 그대로)을 먼저 — 404 난 회차는 빼고 급증·급감·휴재를 정해야 짝(급감 직전/시작, 휴재 직전/복귀)이 반쪽만 남지 않음
  const eps = [], failedPromo = new Set();
  for (const e of all.filter((x) => tnos.has(x.no) || promo.has(x.no))) {
    try {
      const b = await N.fetchPopular(id, e.no, needOf(mode, e.count));
      e.label = e.label || b.label || (e.old && e.old.l) || `${e.no}번`;
      e._best = b.comments;
      e.analyzed = e._best.length > 0;
      e.promo = promo.has(e.no);
      eps.push(e);
    } catch (err) {
      if (err instanceof N.NaverBlocked || err.status !== 404) throw err;
      if (promo.has(e.no)) failedPromo.add(e.no);
      note(`회차가 없어(404) 건너뜀: ${info.title} ${e.no}번${promo.has(e.no) ? "(임시 그대로 — 다음 실행에서 다시)" : ""}`);
    }
  }
  // 급감 지점을 이번에 다시 재서 dr 만 고쳐 쓸 수 있는 건 이미 급증·급감 표시가 있는 확정 임시 회차(표시 없는 건 다시 읽어야 함)
  const drOK = new Set([...finProv].filter((no) => !bare(no) && !failedPromo.has(no)));
  let tset = new Set(eps.map((e) => e.no));
  let rdr = assign(usable, fp4, rk, tset, cand, siteBy, drOK);
  // 다시 읽었는데 짝이 404 등으로 급증·급감이 안 붙은 임시 회차는 바꾸지 않고 다시 재기로 — 확정도 안 함(다음 실행에서 짝과 같이 다시)
  const demote = eps.filter((e) => e.promo && !e.deep);
  if (demote.length) {
    for (const e of demote) { eps.splice(eps.indexOf(e), 1); failedPromo.add(e.no); note(`짝을 못 읽어 다시 읽기를 미룸(임시 그대로): ${info.title} ${e.no}번`); }
    tset = new Set(eps.map((e) => e.no)); rdr = assign(usable, fp4, rk, tset, cand, siteBy, drOK);
  }
  const extAppend = [];
  markExt(pub, tset, extAppend);
  for (const e of eps) e.prov = !final(e.no);
  // 임시 회차 다시 재기: 배수는 지금 4판 값, 급감 지점은 확정 때만 다시 확인(순위 밖이 돼도 표시·dr 은 그대로), 휴재·표시(flags)는 판정 뒤 setFlags 에서
  const idx = new Map(usable.map((e, i) => [e.no, i]));
  const rescore = provOld.filter((e) => !tset.has(e.no)).map((e) => {
    const i = idx.get(e.no), o = e.old, fin = final(e.no) && !failedPromo.has(e.no);   // 다시 읽기에 실패하면 확정하지 않고 다음 실행에서 다시
    e.ratio = i != null && fp4.r[i] ? fp4.r[i].ratio : null;
    e.drop = fin && rdr.has(e.no) ? rdr.get(e.no) : o.dr;
    if (fin && o.dr && !rdr.has(e.no)) note(`확정하며 다시 재 보니 급감 지점 순위 밖 — 표시·dr 은 그대로 둠: ${info.title} ${e.no}번`);
    // 급감 표시(직전·시작)였는데 확정하며 상위 급증이 됨 → 4판처럼 '급증'(급증이 먼저). 공개 직후 댓글은 이미 있어 다시 읽지 않음
    e.deep = fin && o.k && o.k !== "급증" && rk.spikes.has(e.no) ? "급증" : o.k;
    return { e, fin };
  });
  if (!eps.length && !rescore.length) return null;
  // 반복 반응 묶음은 사이트 파일 것 그대로(T번호 = 사이트 themes 순서). 원문과 겹쳐 가려진 이름은 분류 목록에서 빼고, 가려진 기준은 이름으로만 판단
  const themesAll = site.themes.map((t, i) => ({ id: "T" + (i + 1), idx: i, bucket: AI.BUCKETS[t.b] ? t.b : "talk", label: t.l, def: !t.d || t.d.includes(MASK) ? "(기준 없음 — 이름으로만 판단)" : t.d }));
  const w = { id, ...info, adult: ls.adult, mode, site, fp: siteFingerprint(site), pending, maxNo, all, extAppend, episodes: eps, rescore,
    themes: themesAll.filter((t) => !t.label.includes(MASK)) };
  // 튄 회차는 공개 직후 댓글도 (404 면 공감순만)
  for (const e of eps) if (e.deep) {
    try {
      const r = await N.fetchEarly(id, e.no, mode === "legacy" ? LEGACY_EARLY : CFG.earlyN);
      e._early = r.comments; e.firstAt = r.firstAt;
      log(`  ${e.label} (${e.deep}${e.ratio ? ` ${e.ratio}배` : ""}${e.drop ? ` 이후 ${e.drop}%↓` : ""}${e.prov ? ", 임시" : ""}${e.promo ? ", 뒤 5화가 차 다시 읽음" : ""}) 공개 직후 ${r.comments.length}개`);
    } catch (err) {
      if (err instanceof N.NaverBlocked || err.status !== 404) throw err;
      note(`공개 직후 댓글이 404라 공감순만: ${info.title} ${e.no}번`);
    }
  }
  pickSample(w);
  return w;
}

// 4판 급증·급감 계산(cmt_pilot collect 66-86 그대로) — 작품 전체의 새 댓글 수로. 누구에게 붙일지는 ranks·assign 이 정함
function fourPan(usable) {
  const c = usable.map((e) => e.count);
  const r = usable.map((e, i) => {
    const p = med(c.slice(Math.max(0, i - CFG.baseEps), i)), q = med(c.slice(i + 1, i + 1 + CFG.baseEps));
    if (i < 3 || !p || !q) return null;
    const base = Math.max(p, q);
    return { base, ratio: base >= CFG.minBase ? r2(e.count / base) : null };
  });
  const drops = [];
  for (let i = CFG.dropWin - 1; i < usable.length - CFG.dropWin; i++) {
    const bf = med(c.slice(i - CFG.dropWin + 1, i + 1)), af = med(c.slice(i + 1, i + 1 + CFG.dropWin));
    if (bf >= CFG.minBase && af / bf <= CFG.dropX) drops.push({ i, r: af / bf });
  }
  return { r, drops };
}
// 순위 밖인데 앞선 회차 중 아직 임시(unsettled)인 게 있어 나중에 들어갈 수 있는 회차: 급증 후보(상위 5에 임시가 있음) · 밀린 급감 지점과 그 다음 화
//   (급감은 3화 안의 더 큰 급감에 밀렸으면 그 회차들, 개수(3개)에 밀렸으면 뽑힌 전부를 봄)
function contested(usable, fp4, rk, unsettled) {
  const out = new Set();
  if ([...rk.spikes].some(unsettled)) usable.forEach((e, i) => { const x = fp4.r[i] && fp4.r[i].ratio; if (x != null && x >= CFG.spikeX && !rk.spikes.has(e.no)) out.add(e.no); });
  const keptI = new Set(rk.kept.map((y) => y.i));
  for (const d of fp4.drops) if (!keptI.has(d.i)) {
    const near = rk.kept.filter((y) => Math.abs(y.i - d.i) <= 3);
    if ((near.length ? near : rk.kept).some((y) => unsettled(usable[y.i].no))) { out.add(usable[d.i].no); if (usable[d.i + 1]) out.add(usable[d.i + 1].no); }
  }
  return out;
}
// global: 작품 전체 상위 5개(급감 3개) / new: 대상(+뒤 5화가 찬 임시 회차)끼리만 순위(같은 기준·같은 개수)
function ranks(usable, fp4, inPool) {
  const spikes = new Set(usable.map((e, i) => ({ e, x: fp4.r[i] && fp4.r[i].ratio })).filter((o) => o.x != null && o.x >= CFG.spikeX && (args.spikeScope === "global" || inPool(o.e.no)))
    .sort((a, b) => b.x - a.x).slice(0, CFG.spikesPerWork).map((o) => o.e.no));
  const kept = [];
  fp4.drops.filter((x) => args.spikeScope === "global" || inPool(usable[x.i].no)).sort((a, b) => a.r - b.r)
    .forEach((x) => { if (!kept.some((y) => Math.abs(y.i - x.i) <= 3) && kept.length < CFG.dropsPerWork) kept.push(x); });
  return { spikes, kept };
}
// 표시는 이번에 읽는 회차(tset)에만. 급감 짝: 급감 지점과 그다음 화를 같이 쓰거나(그다음 화가 대기면 다음 실행에서 앞 회차 dr 을 보고 '급감 시작'),
// 이미 표시가 있는 확정 임시 회차가 급감 지점이면 dr 만 새 값(rdr → 다시 재기)
function assign(usable, fp4, rk, tset, cand, siteBy, drOK) {
  const mine = (e) => tset.has(e.no), rdr = new Map();
  usable.forEach((e, i) => { delete e.deep; delete e.drop; e.ratio = null; if (mine(e) && fp4.r[i]) { e.base = fp4.r[i].base; e.ratio = fp4.r[i].ratio; } });
  for (const e of usable) if (mine(e) && rk.spikes.has(e.no)) e.deep = "급증";
  for (const x of rk.kept) {
    const e = usable[x.i], nx = usable[x.i + 1];
    if (!nx || !(mine(e) || drOK.has(e.no))) continue;
    // 그다음 화가 이미 써져 굳었으면 짝 없는 '급감 직전'을 만들지 않음. 단 다음 화에 이미 표시(급감 시작·급증 등 — 공개 직후 댓글이 있음)가 있으면 짝이 됨(4판도 '급증'인 다음 화는 그대로)
    const paired = nx.old && !!nx.old.k;
    if (!mine(nx) && !cand.has(nx.no) && !paired) continue;
    const dr = Math.round((1 - x.r) * 100);
    if (mine(e)) { e.drop = dr; e.deep ||= "급감 직전"; } else rdr.set(e.no, dr);
    if (mine(nx)) nx.deep ||= "급감 시작";
  }
  usable.forEach((e, i) => {   // 지난 실행이 앞 회차에 급감 지점(dr — 급증과 겹치면 k 는 '급증')만 쓰고 이 회차를 기다리게 둔 경우
    const pv = i && siteBy.get(usable[i - 1].no);
    if (mine(e) && pv && !tset.has(pv.no) && pv.u && pv.dr > 0) e.deep ||= "급감 시작";
  });
  return rdr;
}
// 작품 밖 원인(cmt_pilot 88-96): 공개일 간격. 공개 회차 전부에 다시 재고(대상·임시 회차가 씀), 휴재 뒤 돌아온 대상의 바로 앞이 확정된 예전 회차면 '휴재 직전'을 덧붙임(extAppend)
function markExt(pub, tset, extAppend) {
  for (const e of pub) e.ext = [];
  const dated = pub.filter((e) => e.date);
  const gaps = dated.slice(1).map((e, i) => (Date.parse(e.date) - Date.parse(dated[i].date)) / 864e5).filter((g) => g > 0);
  const medGap = med(gaps) || 7;
  dated.forEach((e, i) => {
    if (!i) return;
    const g = (Date.parse(e.date) - Date.parse(dated[i - 1].date)) / 864e5, pv = dated[i - 1];
    if (g === 0) e.ext.push("여러 화 동시 공개");
    else if (g >= CFG.hiatusX * medGap) {
      const x = `휴재 직전(다음 화까지 ${g}일)`;
      e.ext.push(`휴재 후 복귀(${g}일 만)`); pv.ext.push(x);
      if (tset.has(e.no) && !tset.has(pv.no) && pv.old && !pv.old.prov && !(pv.old.ext || []).some((s) => s.startsWith("휴재 직전"))) extAppend.push({ no: pv.no, ext: x });
    }
  });
}

// ---------------- ② 분석 대상(cmt_pilot 116-124 그대로: 공감순 전부 + 튄 회차 첫 댓글) ----------------
function pickSample(w) {
  let n = 0;
  w.sample = [];
  for (const e of w.episodes) {
    const seen = new Set();
    for (const c of e._best || []) { seen.add(c.cid); w.sample.push({ ...c, n: ++n, no: e.no, label: e.label, pick: "best" }); }
    for (const c of e._early || []) if (!seen.has(c.cid)) w.sample.push({ ...c, n: ++n, no: e.no, label: e.label, pick: "early" });
  }
}

// ---------------- 일괄 처리(batch.mjs) — cmt_pilot 과 같음 ----------------
const costOf = (model, u) => {
  const t = (report.tokens[model] ||= { in: 0, out: 0, cacheRead: 0, cacheWrite: 0, calls: 0 });
  t.in += u.input_tokens || 0; t.out += u.output_tokens || 0; t.cacheRead += u.cache_read_input_tokens || 0; t.cacheWrite += u.cache_creation_input_tokens || 0; t.calls++;
  return MOCK ? 0 : rawCost(model, u);
};
function mockAnswer(customId, body) {   // cmt_pilot 133-147 그대로
  const ns = [...body.matchAll(/#(\d+) \[/g)].map((m) => Number(m[1]));
  if (customId.startsWith("t-")) return { themes: [
    { bucket: "like", label: "작화·연출이 미쳤다", def: "작화 칭찬", refs: ns.slice(0, 3) },
    { bucket: "talk", label: "다음 화 기다림·휴재 아쉬움", def: "기다림", refs: ns.slice(3, 5) },
    { bucket: "talk", label: "주인공에게 화내기", def: "인물 타박", refs: ns.slice(5, 7) },
    { bucket: "dislike", label: "전개가 늘어진다", def: "전개 진지한 비판", refs: ns.slice(7, 9) }] };
  if (customId.startsWith("h-")) return { comments: ns.map((n, i) => ({ n, th: [["T1"], ["T2"], ["T3"], ["T4"], [], ["T1", "T9"]][i % 6],
    tn: ["praise", "miss", "char", "critic", "other", "tease"][i % 6], nd: i % 3 ? [] : ["hero_revenge"], st: i % 3 ? "none" : "met", nn: i % 7 ? "" : "신규 니즈",
    ac: ["none", "stay", "churn", "pay"][i % 4], cf: ["hi", "mid", "lo"][i % 3] })) };
  if (customId.startsWith("e-")) return { eps: [...body.matchAll(/no=(\d+) \|/g)].map((m) => ({ no: Number(m[1]), s: "가짜 내용", r: "가짜 반응", mood: "good" })) };
  if (customId.startsWith("a-")) return { summary: "가짜 총평", strengths: [{ axis: "캐릭터", point: "가짜 강점", why: "가짜", eps: [1] }], weaknesses: [], turns: [{ no: 1, what: "가짜", effect: "가짜" }], readers: { who: "가짜", wants: [{ want: "가짜", why: "가짜" }], splits: [], churn: "뚜렷한 이탈 신호 없음" } };
  if (customId.startsWith("r-")) return { items: ns.map((n, i) => ({ n, v: ["goguma", "stuffy", "forced", "immersion", "light", "ops", "other"][i % 7] })) };
  return { needs: [{ axis: "hero", need: "응징·사이다", state: "met", evidence: "가짜", size: "중", why: "가짜", refs: ns.slice(0, 3).concat([999999]) }] };
}
// 가짜 답 모드에서만: 어느 단계에 어느 작품이 갔는지, 분류 요청에 가려진 묶음 이름이 들어갔는지 기록(시험 검사용, 원문 없음).
// 시험 자료(CMT_FIXTURE)일 때는 회차 요약 가짜 답에 댓글 한 줄을 그대로 넣어 원문 가림이 실제로 동작하는지 본다.
const audit = { classifyBodies: 0, maskInClassify: 0, stageWorks: {}, stageEps: {} };
function mockAudited(customId, body) {
  const key = { h: "haiku", e: "epsum", r: "recheck", a: "analysis" }[customId[0]], w = works[Number(customId.split("-")[1])];
  if (key && w) { const l = (audit.stageWorks[key] ||= []); if (!l.includes(w.id)) l.push(w.id); }
  // 회차 번호(임시 다시 재기가 AI 에 안 갔는지 보려고): 표시는 custom_id 에, 회차 요약은 본문 'no=' 에
  const epNos = customId.startsWith("h-") ? [Number(customId.split("-")[2])] : customId.startsWith("e-") ? [...body.matchAll(/no=(\d+) \|/g)].map((m) => Number(m[1])) : [];
  if (w && epNos.length) { const m = ((audit.stageEps[key] ||= {})[w.id] ||= []); for (const no of epNos) if (!m.includes(no)) m.push(no); }
  if (customId.startsWith("h-")) { audit.classifyBodies++; if (body.includes(MASK)) audit.maskInClassify++; }
  const a = mockAnswer(customId, body);
  if (FIXTURE && customId.startsWith("e-") && (a.eps || []).length) { const m = body.match(/^\[\d+\] (.+)$/m); if (m) a.eps[0].r = m[1]; }
  return a;
}

// ---------------- ③ 표시(Haiku)·불호 재확인(Sonnet)·회차 요약(Haiku) — cmt_pilot 197-273, 354-385 그대로 ----------------
function classifyRequests(works) {
  const reqs = [];
  works.forEach((w, wi) => {
    if (!w.themes || !w.themes.length) return;
    for (const e of w.episodes.filter((x) => x.analyzed || x._early)) {
      const cs = w.sample.filter((c) => c.no === e.no);
      for (let k = 0; k < cs.length; k += CFG.chunk) {
        reqs.push({ custom_id: `h-${wi}-${e.no}-${k / CFG.chunk}`, params: AI.buildClassifyParams(HAIKU, w, e, cs.slice(k, k + CFG.chunk), CFG.textMax, w.themes) });
      }
    }
  });
  return reqs;
}
function applyLabels(works, out) {
  let usd = 0, failed = 0;
  for (const [cid, res] of out) {
    const w = works[Number(cid.split("-")[1])];
    if (!w || res.type !== "succeeded") { failed++; continue; }
    usd += costOf(HAIKU.model, res.message.usage || {});
    let parsed;
    try { parsed = AI.parseJson(res.message); } catch (e) { failed++; continue; }
    const byN = new Map(w.sample.map((c) => [c.n, c]));
    const themeOf = new Map((w.themes || []).map((t) => [t.id, t]));
    for (const it of parsed.comments || []) {
      const c = byN.get(it.n);
      if (!c) continue;
      const b = { th: [...new Set((it.th || []).map((x) => String(x).trim().toUpperCase()).filter((x) => themeOf.has(x)))].slice(0, 2),
        tn: it.tn, nd: [...new Set(it.nd || [])].slice(0, 3), st: it.st, nn: N.cut(it.nn, 20), ac: it.ac, cf: it.cf };
      if (["char", "tease", "miss", "nudge"].includes(b.tn) && b.ac === "churn") b.ac = "none";
      if (b.tn === "miss") { b.nd = []; b.th = []; }
      if (!b.nd.length && !b.nn) b.st = "none";
      const before = b.th.length;
      b.th = b.th.filter((id) => themeOf.get(id).bucket !== "dislike" || (b.tn === "critic" && b.cf !== "lo"));
      if (b.th.length < before) report.dropped++;
      c.lab = b;
    }
  }
  return { usd, failed };
}
const RECHECK_CHUNK = 60;
const DISLIKE_WORDS = /답답|고구마|억지|개연|캐붕|질질|어장|민폐|무책임|비호감|매력\s?(이\s?)?없|실망|이해\s?(가\s?)?안|감정선|노잼|지루|지팔지꼰|하차|진도|내용\s?(이\s?)?없|별로/;
function recheckRequests(works) {
  const reqs = [];
  works.forEach((w, wi) => {
    const cand = w.sample.filter((c) => c.lab && (c.lab.tn === "critic" || (c.lab.tn !== "miss" && DISLIKE_WORDS.test(c.text))));
    for (const c of cand) c.lab.wasCritic = c.lab.tn === "critic";
    for (let k = 0; k < cand.length; k += RECHECK_CHUNK) reqs.push({ custom_id: `r-${wi}-${k / RECHECK_CHUNK}`, params: AI.buildRecheckParams(SONNET, w, cand.slice(k, k + RECHECK_CHUNK), CFG.textMax) });
  });
  return reqs;
}
function applyRecheck(works, out) {
  let usd = 0;
  const seen = new Set();
  for (const [cid, res] of out) {
    const w = works[Number(cid.split("-")[1])];
    if (!w || res.type !== "succeeded") { notes.push(`불호 재확인 실패: ${cid}`); continue; }
    usd += costOf(SONNET.model, res.message.usage || {});
    let parsed; try { parsed = AI.parseJson(res.message); } catch (e) { notes.push(`불호 재확인 해석 실패: ${cid}`); continue; }
    const byN = new Map(w.sample.map((c) => [c.n, c]));
    for (const it of parsed.items || []) { const c = byN.get(it.n); if (c && c.lab) { seen.add(w.id + "_" + it.n); setRecheck(w, c, it.v); } }
  }
  for (const w of works) for (const c of w.sample) if (c.lab && c.lab.tn === "critic" && !c.lab.dk && !seen.has(w.id + "_" + c.n)) setRecheck(w, c, "other");
  for (const w of works) for (const c of w.sample) if (c.lab) delete c.lab.wasCritic;
  return usd;
}
function setRecheck(w, c, v) {
  const dis = new Set((w.themes || []).filter((t) => t.bucket === "dislike").map((t) => t.id));
  if (AI.DISLIKE_KINDS[v]) { c.lab.tn = "critic"; c.lab.dk = v; if (c.lab.wasCritic === false) report.promoted++; return; }
  if (c.lab.wasCritic === false) { if (v === "ops") { c.lab.tn = "miss"; c.lab.th = []; } return; }
  c.lab.tn = { immersion: "char", light: "nudge", ops: "miss", other: "other" }[v] || "other";
  c.lab.th = c.lab.tn === "miss" ? [] : c.lab.th.filter((id) => !dis.has(id));
  if (c.lab.ac === "churn") c.lab.ac = "none";
  report.demoted++;
}
function epSumText(w, eps) {
  const lines = [`[작품] ${w.title} / ${w.genre || "-"}${w.keywords.length ? " / " + w.keywords.slice(0, 6).join(", ") : ""}`, `[작품 소개] ${clip(w.desc || "-", 200)}`, ""];
  for (const e of eps) {
    const cs = w.sample.filter((c) => c.no === e.no);
    const best = cs.filter((c) => c.pick === "best").slice(0, CFG.bestPerEp);
    const early = cs.filter((c) => c.pick === "early").sort((a, b) => b.like - a.like).slice(0, 15);
    lines.push(`== no=${e.no} | ${e.label} (${e.date || "-"})${e.deep ? ` [댓글 ${e.deep}]` : ""}${e.ext.length ? ` (${e.ext.join(", ")})` : ""} ==`);
    for (const c of [...best, ...early]) lines.push(`[${c.like}] ${clip(c.text, 150)}`);
  }
  return lines.join("\n");
}
function epSumRequests(works) {
  const reqs = [];
  works.forEach((w, wi) => {
    const eps = w.episodes.filter((e) => e.analyzed);
    for (let g = 0; g * EPSUM_GROUP < eps.length; g++) reqs.push({ custom_id: `e-${wi}-${g}`, params: AI.buildEpSumParams(HAIKU_LOW, epSumText(w, eps.slice(g * EPSUM_GROUP, (g + 1) * EPSUM_GROUP))) });
  });
  return reqs;
}
function applyEpSum(works, out) {
  let usd = 0, bad = 0;
  for (const [cid, res] of out) {
    const w = works[Number(cid.split("-")[1])];
    if (!w || res.type !== "succeeded") { bad++; continue; }
    usd += costOf(HAIKU_LOW.model, res.message.usage || {});
    let parsed; try { parsed = AI.parseJson(res.message); } catch (e) { bad++; continue; }
    const byNo = new Map(w.episodes.map((e) => [e.no, e]));
    for (const x of parsed.eps || []) { const e = byNo.get(x.no); if (e) e.sum = { s: x.s, r: x.r, mood: x.mood }; }
  }
  if (bad) notes.push(`회차 요약 실패한 묶음 ${bad}개`);
  return usd;
}

// ---------------- ④ 숫자: 묶음·불호 집계(회차 번호로 셈 — 이름이 겹쳐도 안 섞이게) + 표시(flags) ----------------
function themeStats(w) {
  const lab = w.sample.filter((c) => c.lab);
  const by = (cs) => { const n = {}, lk = {}; for (const c of cs) { n[c.no] = (n[c.no] || 0) + 1; lk[c.no] = (lk[c.no] || 0) + c.like; } return { n, lk }; };
  for (const t of w.themes) { const cs = lab.filter((c) => c.lab.th.includes(t.id)); t.count = cs.length; t.likes = cs.reduce((s, c) => s + c.like, 0); t.by = by(cs); }
  w.untagged = lab.filter((c) => !c.lab.th.length && c.lab.tn !== "miss").length;
  w.ops = lab.filter((c) => c.lab.tn === "miss").length;
  w.dislikeKinds = {};
  for (const k of KINDS) { const cs = lab.filter((c) => c.lab.tn === "critic" && c.lab.dk === k); w.dislikeKinds[k] = { count: cs.length, likes: cs.reduce((s, c) => s + c.like, 0), by: by(cs) }; }
}
// judge()의 flags 는 '앞 5화 칭찬 비율'을 이번 표본에서만 봐서 늘 비어 있음 → 사이트의 예전 회차 속뜻(tn)까지 이어 붙여 같은 규칙(cmt_judge 36-44)으로 다시
function setFlags(w) {
  const mine = new Map(w.episodes.filter((e) => e.ai && e.ai.n).map((e) => [e.no, e]));
  const line = [...w.site.eps.filter((o) => !mine.has(o.no) && o.n > 0 && o.tn).map((o) => ({ no: o.no, cheer: r2(((o.tn.praise || 0) + (o.tn.tease || 0)) / o.n) })),
    ...[...mine.values()].map((e) => ({ no: e.no, cheer: e.ai.cheerShare }))].sort((a, b) => a.no - b.no);
  for (const e of w.episodes) e.flags = flagsOf(e, e.ai && e.ai.n ? { n: e.ai.n, cheer: e.ai.cheerShare, complain: e.ai.complainShare } : null, line);
  // 임시 다시 재기: 회차 자체 속뜻(tn)은 그대로라 사이트 값으로(judge 와 같은 반올림), 배수·급감·앞 회차가 바뀌었으면 결과도 바뀜
  for (const { e } of w.rescore || []) {
    const o = e.old;
    e.flags = flagsOf(e, o.n > 0 && o.tn ? { n: o.n, cheer: r2(((o.tn.praise || 0) + (o.tn.tease || 0)) / o.n), complain: r2((o.tn.critic || 0) / o.n) } : null, line);
  }
}
function flagsOf(e, me, line) {
  const f = [], up = e.ratio != null && e.ratio >= CFG.spikeX;
  if (up && me && me.n) {
    const prev = line.filter((x) => x.no < e.no).slice(-CFG.baseEps);
    const prevCheer = prev.length ? avg(prev.map((x) => x.cheer)) : null;
    if (me.cheer >= CFG.controversyShare && me.complain >= CFG.controversyShare) f.push("논쟁");
    else if (prevCheer == null || me.cheer > prevCheer) f.push(e.ratio >= CFG.bigX ? "대박" : "터짐");
    else f.push("댓글 급증");
  } else if (up) f.push("댓글 급증");
  if (e.drop) f.push("이탈 경고");
  return f;
}

// ---------------- ⑤ 패치(원문 없음) ----------------
const GRAM = 12;   // 공개 결과에 원문이 실리지 않게: AI 글이 어떤 댓글과 공백 빼고 12자 넘게 겹치면 가림(cmt_pilot 과 같음)
function scrubber(w) {
  if (w.sc) return w.sc;
  const norm = (s) => String(s || "").replace(/\s+/g, ""), grams = new Set();
  for (const c of w.sample || []) { const t = norm(c.text); for (let i = 0; i + GRAM <= t.length; i++) grams.add(t.slice(i, i + GRAM)); }
  return (w.sc = (s) => { const t = norm(s); for (let i = 0; i + GRAM <= t.length; i++) if (grams.has(t.slice(i, i + GRAM))) { report.scrubbed++; return MASK; } return s; });
}
const scrubDeep = (o, sc) => typeof o === "string" ? sc(o) : Array.isArray(o) ? o.map((x) => scrubDeep(x, sc)) : (o && typeof o === "object") ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === "axis" || k === "mood" ? v : scrubDeep(v, sc)])) : o;

const labelOf = (w, no) => { const e = w.episodes.find((x) => x.no === Number(no)); return e ? e.label : String(no); };
function buildPatch(w) {
  const sc = scrubber(w), T = (i) => "T" + (i + 1);
  const lab = w.sample.filter((c) => c.lab);
  const per = new Map();
  for (const c of lab) {
    const p = per.get(c.no) || { n: 0, tn: {}, dk: [0, 0, 0], dkl: [0, 0, 0], pk: [0, 0] };
    p.n++; p.tn[c.lab.tn] = (p.tn[c.lab.tn] || 0) + 1; p.pk[c.pick === "early" ? 1 : 0]++;
    if (c.lab.tn === "critic" && c.lab.dk) { const j = KINDS.indexOf(c.lab.dk); p.dk[j]++; p.dkl[j] += c.like; }
    per.set(c.no, p);
  }
  const eps = [], written = new Set(), siteLabels = new Map(w.site.eps.map((o) => [o.l, o.no]));
  for (const e of w.episodes) {
    const p = per.get(e.no);
    // 표시를 못 받았거나, 10월에 분석한 회차인데 이번에 공감순이 비어 옴(가려짐 등) → 예전 값을 지우지 않게 그대로 두고 대기
    if (!p && (e.analyzed || (e._early || []).length || (e.old && e.old.n))) { note(`표시를 못 받아(또는 공감순 댓글이 비어) 다음 실행으로 미룸: ${w.title} ${e.no}번`); continue; }
    const o = { no: e.no, l: e.label, d: e.date || "", c: e.count ?? null };
    if (e.ratio != null) o.x = e.ratio;
    if (e.deep) o.k = e.deep;
    if (e.drop) o.dr = e.drop;
    if (e.ext.length) o.ext = e.ext;
    if (e.flags && e.flags.length) o.f = e.flags;
    if (e.sum) { o.s = sc(e.sum.s); o.r = sc(e.sum.r); o.m = e.sum.mood; }
    if (p) {
      const ta = w.themes.map((t) => [t.idx, t.by.n[e.no] || 0, t.by.lk[e.no] || 0]).filter((x) => x[1] > 0);
      o.n = p.n;
      o.t = [...ta].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 3).map(([i, n]) => [T(i), n]);
      if (p.dk.some(Boolean)) o.dk = p.dk;
      o.tn = p.tn;
      o.ta = ta.map(([i, n, lk]) => [T(i), n, lk]);
      o.dkl = p.dkl; o.pk = p.pk;
      const a = e.ai || {};
      o.ac = { pay: a.pay || 0, churn: a.churn || 0, stay: a.stay || 0, share: a.share || 0 };
    }
    if (e.prov) o.prov = 1;   // 임시: 다음 실행에서 배수·표시를 다시 잼(사이트 cmt.js 는 모르는 칸이라 무시)
    o.u = DAY;
    eps.push(o); written.add(e.no);
    const same = siteLabels.get(e.label);
    if (same != null && same !== e.no && !w.pending.includes(same)) note(`회차 이름 겹침(합계가 섞일 수 있음): ${w.title} ${e.no}번·${same}번 '${e.label}'`);
  }
  // 임시 회차 다시 재기(rescore): 바뀐 칸만. x 는 늘 넣고(없어졌으면 null), prov 0 = 확정, k 는 급감 표시가 확정 때 급증이 된 경우만. n·묶음·불호 합계는 안 건드림
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null), arr = (a) => (a && a.length ? a : null);
  const rescore = [];
  for (const { e, fin } of w.rescore || []) {
    const o = e.old, it = { no: e.no, x: e.ratio ?? null, prov: fin ? 0 : 1 };
    if (!same(e.drop || null, o.dr || null)) it.dr = e.drop || null;
    if (!same(arr(e.ext), arr(o.ext))) it.ext = arr(e.ext);
    if (!same(arr(e.flags), arr(o.f))) it.f = arr(e.flags);
    if (e.deep && e.deep !== o.k) it.k = e.deep;
    if (same(it.x, o.x) && it.prov && !("dr" in it || "ext" in it || "f" in it || "k" in it)) continue;   // 바뀐 게 없으면 안 씀
    rescore.push(it);
  }
  if (!eps.length && !rescore.length) { if (w.episodes.length) note(`반영할 회차가 없어 건너뜀: ${w.title}`); return null; }
  // 사이트의 상위 회차 목록 e 는 회차 이름 기준 — 이름이 같은 두 회차는 합쳐짐(위에서 메모를 남김)
  const byLabel = (byNo) => { const o = {}; for (const [no, n] of Object.entries(byNo)) { const l = labelOf(w, no); o[l] = (o[l] || 0) + n; } return o; };
  const themeDelta = {}, dislikeDelta = {};
  for (const t of w.themes) if (t.count) themeDelta[T(t.idx)] = { n: t.count, lk: t.likes, e: byLabel(t.by.n) };
  for (const k of KINDS) { const d = w.dislikeKinds[k]; if (d.count) dislikeDelta[k] = { n: d.count, lk: d.likes, e: byLabel(d.by.n) }; }
  const siteBy = new Map(w.site.eps.map((o) => [o.no, o]));
  const replace = eps.filter((o) => siteBy.has(o.no)).map((o) => o.no);
  const newMax = Math.max(w.maxNo, ...written);
  const allBy = new Map(w.all.map((e) => [e.no, e]));
  const gone = (no) => { const a = allBy.get(no); return !a || (a.count <= 0 && !a.inList); };
  const pendingNext = [...new Set([...w.pending, ...w.all.filter((e) => e.no > w.maxNo).map((e) => e.no)])].filter((no) => !written.has(no) && !gone(no) && no <= newMax).sort((a, b) => a - b);
  // 니즈 집계(upd.agg)는 더하기만 함 — 지난 실행이 이미 더한 회차(임시였다가 뒤 5화가 차 다시 읽음, u 있음)의 공감순 몫은 빼고 새로 읽은 공개 직후 몫만 더함.
  //   회차별 니즈 수는 사이트에 없어 예전 몫을 정확히 못 빼서 '그때 공감순 + 이번 공개 직후'로 어림. 하차·결제(act)는 회차 ac 가 있어 site_merge 가 정확히 뺌
  const counted = new Set(replace.filter((no) => siteBy.get(no).u)), ST = ["met", "lack", "ask", "split"];
  const needs = {}, nn = {};
  for (const [d, s] of Object.entries(w.needStats || {})) needs[d] = [s.met, s.lack, s.ask, s.split, s.likes, s.pay];
  for (const [k, v] of Object.entries(w.newNeeds || {})) nn[k] = { count: v.count, likes: v.likes };
  for (const c of lab) if (counted.has(c.no) && c.pick === "best") {
    for (const d of c.lab.nd) { const v = needs[d]; if (!v) continue; const j = ST.indexOf(c.lab.st); if (j >= 0) v[j]--; v[4] -= c.like; if (c.lab.ac === "pay") v[5]--; }
    if (c.lab.nn && nn[c.lab.nn]) { nn[c.lab.nn].count--; nn[c.lab.nn].likes -= c.like; }
  }
  for (const [d, v] of Object.entries(needs)) if (v.every((x) => !x)) delete needs[d];
  // 원문과 겹쳐 가려진 바람은 이름이 다 같아져 서로 덮어쓰니 뺀다(이름 없는 개수는 작품 분석에 쓸모도 없음)
  const newNeeds = Object.fromEntries(Object.entries(nn).filter(([, v]) => v.count > 0).map(([k, v]) => [sc(k), v]).filter(([k]) => k !== MASK)
    .sort((a, b) => b[1].count - a[1].count).slice(0, 30).map(([k, v]) => [k, [v.count, v.likes]]));
  const act = { churn: 0, pay: 0, stay: 0, share: 0 };
  for (const o of eps) if (o.ac) for (const k of Object.keys(act)) act[k] += o.ac[k];
  const labN = lab.length;
  return { id: w.id, title: w.title, fp: w.fp, replace, eps, themeDelta, dislikeDelta,
    nDelta: { best: lab.filter((c) => c.pick === "best").length, early: lab.filter((c) => c.pick === "early").length, ops: w.ops },
    extAppend: w.extAppend, pendingNext, rescore,
    // approx: 바꾼 회차 중 묶음 전체 개수(ta)가 없는 10월 회차가 있으면 묶음 빼기가 어림(임시 회차는 ta 가 있어 정확)
    run: { at: DAY, mode: w.mode, from: written.size ? Math.min(...written) : null, to: written.size ? Math.max(...written) : null, eps: eps.length, comments: labN, replaced: replace.length,
      prov: eps.filter((o) => o.prov).length, promoted: replace.filter((no) => siteBy.get(no).prov).length, rescored: rescore.length, settled: rescore.filter((r) => !r.prov).length,
      untaggedShare: labN ? r2(w.untagged / labN) : 0, usd: 0, approx: replace.some((no) => !siteBy.get(no).ta), scope: args.spikeScope },
    agg: { needs, newNeeds, act } };
}

// ---------------- ⑥ 작품·독자 분석 다시 쓰기(Sonnet) — 합친 사이트 파일에서 자료를 만듦(cmt_pilot analysisText 388-409 의 사이트판) ----------------
const L = (o, k) => o[k] || k;
function analysisTextFromSite(s, w, full) {
  const tones = {}; for (const e of s.eps) for (const [k, v] of Object.entries(e.tn || {})) tones[k] = (tones[k] || 0) + v;
  const lines = [`[작품] ${w.title} / ${w.genre || "-"}${w.novel ? " / 원작 소설 있음" : ""}${w.keywords.length ? " / " + w.keywords.slice(0, 8).join(", ") : ""}`, `[작품 소개] ${clip(w.desc || "-", 300)}`,
    `[분석한 댓글] ${s.n.total}개 (베스트 ${s.n.best} + 튄 회차 공개 직후 ${s.n.early}) · 속뜻: ${Object.entries(tones).map(([k, v]) => `${L(AI.TONES, k)} ${v}`).join(", ")}`, "",
    "[회차별] no 제목: 댓글 수(앞뒤 대비 배수) [표시] · 내용 · 반응 · 많이 나온 묶음"];
  for (const e of s.eps.filter((x) => x.n)) {
    const key = e.k || (e.f && e.f.length);
    const head = `${e.no} ${e.l}: ${e.c ?? "-"}${e.x ? ` (${e.x}배)` : ""}${e.dr ? ` 이후 ${e.dr}%↓` : ""}${e.f && e.f.length ? " [" + e.f.join(",") + "]" : ""}${e.ext && e.ext.length ? " (" + e.ext.join(",") + ")" : ""}`;
    if (!full && !key) { lines.push(head + (e.m ? ` · ${e.m}` : "")); continue; }
    const tt = (e.t || []).filter(([, n]) => n >= 2);
    lines.push(head + (e.s ? ` · ${e.s} · ${e.r}` : "") + (tt.length ? " · " + tt.map(([i, n]) => `T${i + 1} ${n}`).join(", ") : ""));
  }
  lines.push("", "[반복되는 반응 묶음] id (종류) 이름: 개수 · 좋아요 · 많이 나온 회차");
  s.themes.forEach((t, i) => lines.push(`T${i + 1} (${AI.BUCKETS[t.b] || t.b}) ${t.l}: ${t.n}개 · 좋아요 ${t.lk} · ${(t.e || []).slice(0, 4).map(([l, n]) => `${l} ${n}`).join(", ")}`));
  lines.push("", "[불호 세 가지] (재확인 거친 것만)");
  for (const d of s.dislike || []) lines.push(`${d.l}: ${d.n}개 · 좋아요 ${d.lk} · ${(d.e || []).slice(0, 5).map(([l, n]) => `${l} ${n}`).join(", ")}`);
  // 니즈·하차·결제 집계는 10월분이 남아 있지 않다 — '없음'으로 읽지 않게 범위를 밝힘
  const A = s.upd && s.upd.agg, scope = A ? `(${A.since.slice(0, 7)} 이후 추가 분석한 회차만 · 10월 분석분은 집계가 남아 있지 않음(알 수 없음))` : "(10월 분석분은 집계가 남아 있지 않음(알 수 없음))";
  lines.push("", `[독자가 바라는 것(니즈)] 충족/결핍/요구/갈림 · 좋아요 · 결제 신호 ${scope}`);
  if (A) {
    for (const [d, v] of Object.entries(A.needs || {}).sort((a, b) => (b[1][0] + b[1][1] + b[1][2]) - (a[1][0] + a[1][1] + a[1][2])).slice(0, 15)) lines.push(`${AI.NEEDS[d] || d}: ${v[0]}/${v[1]}/${v[2]}/${v[3]} · 좋아요 ${v[4]} · 결제 ${v[5]}`);
    const nn = Object.entries(A.newNeeds || {}).slice(0, 10);
    if (nn.length) lines.push("[목록에 없는 바람] " + nn.map(([k, v]) => `${k} ${v[0]}개`).join(" / "));
    lines.push(`[하차 언급] ${A.act.churn}개 · [결제·소장 언급] ${A.act.pay}개 ${scope}`);
  } else lines.push(`[하차 언급·결제 언급] ${scope}`);
  return lines.join("\n");
}
function applyAnalysis(works, out) {
  let usd = 0;
  for (const [cid, res] of out) {
    const w = works[Number(cid.split("-")[1])];
    if (!w || res.type !== "succeeded") { notes.push(`작품·독자 분석 실패: ${w ? w.title : cid} (${res.type})`); continue; }
    usd += costOf(SONNET.model, res.message.usage || {});
    try { w.analysis = AI.parseJson(res.message); } catch (e) { notes.push(`작품·독자 분석 해석 실패: ${w.title} ${e.message}`); }
  }
  return usd;
}
const wantRefresh = (w, eps) => eps.length > 0 && (args.refresh === "all" || (refreshIds && refreshIds.has(w.id)) ||
  (args.refresh === "auto" && (eps.filter((e) => e.n > 0).length >= Math.max(8, 0.1 * w.site.eps.length) || eps.some((e) => e.k))));

// ---------------- 실행 ----------------
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {};
state.spend ||= {};
const SPENT0 = state.spend[MONTH] || 0;
// notes 는 batch.mjs 가 '아직 안 끝난 일괄' 메모를 넣는 곳(없으면 Waiting 이 TypeError 로 바뀌어 메모를 잃음)
const report = { cost: { haiku: 0, epsum: 0, recheck: 0, analysis: 0 }, tokens: {}, batches: {}, notes, dropped: 0, demoted: 0, promoted: 0, scrubbed: 0 };
const works = [], patches = [], rest = [], noTarget = [], skipped = [];
let blocked = false, capStop = false, error = null;
// 이번 실행 사용액은 바뀔 때마다 바로 남긴다 — 시간 초과로 끊기거나 save() 가 실패해도 커밋 단계가 빠뜨리지 않게
const writeSpend = () => { mkdirSync(args.out, { recursive: true }); writeFileSync(join(args.out, "spend.json"), JSON.stringify({ month: MONTH, delta: (state.spend[MONTH] || 0) - SPENT0 })); };
function charge(usd, label) {
  if (MOCK) return;
  state.spend[MONTH] = (state.spend[MONTH] || 0) + usd;
  mkdirSync("state", { recursive: true });
  writeFileSync(STATE, JSON.stringify(state, null, 1) + "\n");
  writeSpend();
  log(`  ${label} 비용 $${usd.toFixed(4)} → 이 달 합계 $${state.spend[MONTH].toFixed(2)}`);
}
const { stage } = createBatcher({ mock: MOCK, mockAnswer: mockAudited, waitMin: args.waitMin, tStart: T_START, charge, report, log });
function save() {
  mkdirSync(args.out, { recursive: true });
  const usd = Object.values(report.cost).reduce((t, x) => t + x, 0), nAll = patches.reduce((t, p) => t + p.run.comments, 0);
  for (const p of patches) p.run.usd = nAll ? Math.round((usd * p.run.comments / nAll) * 1e4) / 1e4 : 0;
  const out = { version: 1, kind: "cmt-update", generated_at: new Date(T_START).toISOString(), day: DAY, mock: MOCK, fixture: !!FIXTURE,
    opts: { ids: ids.length, refresh: args.refresh, legacy: args.legacy, spikeScope: args.spikeScope, includeLatest: args.includeLatest },
    models: { haiku: HAIKU, sonnet: SONNET }, ...report, notes, requests: N.requests, rest, noTarget, skipped, error, ...(MOCK ? { audit } : {}), works: patches };
  writeFileSync(join(args.out, "update.json"), JSON.stringify(out));
  // 원문 포함 전체는 공개 열쇠로 잠가서(사용자 컴퓨터에서만 열림) 결과물로만 — cmt_pilot 의 full.enc.json 과 같은 용도
  if (works.some((w) => w.sample.length)) {
    const { seal } = require("../ai/comments_ai.js");
    writeFileSync(join(args.out, "full.enc.json"), JSON.stringify(seal({ kind: "cmt-update-full", day: DAY, works: works.map((w) => ({ id: w.id, title: w.title, mode: w.mode,
      episodes: w.episodes.map(({ _best, _early, old, ...e }) => e), comments: w.sample })) })));
  }
}

// 예상 비용(표시·회차 요약 + 작품·독자 분석 다시) — 모으는 중에도 같은 식으로 재서, 상한에 닿으면 거기서 수집을 멈춘다
const guessRefresh = (w) => wantRefresh(w, w.episodes.map((e) => ({ n: e.analyzed ? 1 : 0, k: e.deep })));
const estOf = (ws) => ws.reduce((t, w) => t + w.sample.length * EST_PER_COMMENT + w.episodes.filter((e) => e.analyzed).length * EST_EPSUM_PER_EP + (guessRefresh(w) ? EST_ANALYSIS_WORK : 0), 0);
try {
  // 가짜 답이면 이 달 실제 사용액과 상관없이 상한만(시험이 실제 사용액에 따라 달라지지 않게)
  const room = MOCK ? args.capUsd : Math.min(args.capUsd, args.limitUsd - (state.spend[MONTH] || 0));
  for (const id of ids) {
    if (blocked || capStop || Date.now() - T_START > args.collectMin * 60e3) { rest.push(id); continue; }
    try {
      const w = await collectWork(id);
      if (!w) noTarget.push(id);
      else if (w.skipped) skipped.push(id);
      else if (works.length && estOf([...works, w]) > room) {   // 이 작품까지 넣으면 넘음 → 이 작품부터는 다음 실행으로(앞에서 모은 것만 분석)
        capStop = true; rest.push(id);
        note(`예상 비용이 상한 ${room.toFixed(2)}에 닿아 수집을 멈춤 — 모은 작품 ${works.length}개(예상 ${estOf(works).toFixed(2)})만 분석`);
      } else works.push(w);
    } catch (e) {
      if (e instanceof N.NaverBlocked) { blocked = true; rest.push(id); note(`네이버가 요청을 막아 수집을 멈춤 — 모은 작품까지만 분석 (${e.message})`); }
      else note(`수집 실패로 건너뜀: ${id} (${e.message})`);
    }
  }
  if (rest.length) note(`이번에 시작 못 한 작품 ${rest.length}개(시간 ${args.collectMin}분 넘음·차단·비용 상한): ${rest.join(",")}`);
  const nC = works.reduce((t, w) => t + w.sample.length, 0), nEp = works.reduce((t, w) => t + w.episodes.filter((e) => e.analyzed).length, 0);
  log(`수집 끝: 작품 ${works.length}개, 네이버 요청 ${N.requests}번, 분석 대상 ${nC}개 (베스트 ${works.reduce((t, w) => t + w.sample.filter((c) => c.pick === "best").length, 0)} + 공개 직후 ${works.reduce((t, w) => t + w.sample.filter((c) => c.pick === "early").length, 0)})`);
  if (!works.length) log("새로 분석할 회차가 있는 작품이 없습니다");
  else if (args.collectOnly) log("수집만 하고 끝냅니다 (--collect-only)");
  else {
    const guess = works.filter(guessRefresh).length, est = estOf(works);
    const spent = state.spend[MONTH] || 0;
    log(`예상 비용 $${est.toFixed(2)} (작품·독자 분석 다시 ${guess}작품 포함, 상한 $${args.capUsd}) / 이 달 사용 $${spent.toFixed(2)} (한도 $${args.limitUsd})`);
    if (!MOCK && est > args.capUsd) throw new Error("예상 비용이 실행 1번 상한(--cap-usd)을 넘어 보내지 않습니다");
    if (!MOCK && spent + est > args.limitUsd) throw new Error("이 달 한도를 넘을 것 같아 보내지 않습니다");

    // 요청이 없는 단계는 부르지 않는다(batch.mjs 는 빈 일괄을 오류로 봄)
    const cls = classifyRequests(works), sums = epSumRequests(works), jobs = [];
    if (cls.length) jobs.push(stage("표시(Haiku)", cls, nC * EST_PER_COMMENT, "haiku", (out) => { const a = applyLabels(works, out); if (a.failed) notes.push(`표시 실패한 묶음 ${a.failed}개`); return a.usd; }));
    if (sums.length) jobs.push(stage("회차 요약(Haiku)", sums, nEp * EST_EPSUM_PER_EP, "epsum", (out) => applyEpSum(works, out)));
    for (const b of await Promise.allSettled(jobs)) if (b.status === "rejected") throw b.reason;
    const rc = recheckRequests(works);
    if (rc.length) await stage("불호 재확인(Sonnet)", rc, works.reduce((t, w) => t + w.sample.filter((c) => c.lab && c.lab.tn === "critic").length, 0) * EST_RECHECK_PER, "recheck", (out) => applyRecheck(works, out));
    for (const w of works) {
      judge(w); themeStats(w); setFlags(w);
      w.patch = buildPatch(w);
      if (!w.patch) { if (!w.episodes.length) noTarget.push(w.id); continue; }   // 임시 회차만 있었는데 바뀐 게 없음 = 새로 읽을 것 없음
      patches.push(w.patch);
      if (w.untagged / Math.max(1, w.patch.run.comments) > 0.5) note(`묶음에 안 맞는 댓글이 절반 넘음 — 반응이 바뀌었을 수 있어 cmt_pilot(1단계부터)으로 다시 권장: ${w.title}`);
    }
    save();

    // 작품·독자 분석 다시: 합친 결과를 미리 만들어 거기서 자료를 뽑는다
    const reqs = [];
    works.forEach((w, wi) => {
      if (!w.patch || !wantRefresh(w, w.patch.eps)) return;
      const m = mergeSite(w.site, w.patch, DAY);
      if (m.skip) { note(`작품·독자 분석 다시 못 함: ${w.title} (${m.skip})`); return; }
      w.hadDeep = hasDeep(w.site);
      let t = analysisTextFromSite(m.site, w, true);
      if (t.length > CFG.synthMaxChars) t = analysisTextFromSite(m.site, w, false);
      log(`  작품·독자 분석 자료: ${w.title} ${t.length.toLocaleString()}자`);
      reqs.push({ custom_id: `a-${wi}`, params: AI.buildAnalysisParams(SONNET, t) });
    });
    if (reqs.length) await stage("작품·독자 분석(Sonnet)", reqs, reqs.length * EST_ANALYSIS_WORK, "analysis", (out) => applyAnalysis(works, out));
    for (const w of works) if (w.patch && w.analysis) w.patch.analysis = scrubDeep(w.analysis, scrubber(w));
  }
  if (blocked) process.exitCode = 1;
} catch (e) {
  error = e instanceof N.NaverBlocked ? "네이버가 요청을 막아 멈췄습니다" : e.message;
  console.error("오류:", e.message);
  process.exitCode = 1;
} finally {
  writeSpend();
  try { save(); } catch (e) { console.error("결과 저장 실패:", e.message); process.exitCode = 1; }
  const usd = Object.values(report.cost).reduce((t, x) => t + x, 0);
  const deepAgain = works.filter((w) => w.patch && w.patch.analysis && w.hadDeep).map((w) => w.id);
  const lines = [`## 네이버 회차 댓글 분석 추가분${MOCK ? " (가짜 답)" : ""}${FIXTURE ? " — 시험 자료" : ""}`,
    `- 작품 ${ids.length}개 중 반영할 패치 ${patches.length}개 (4판 ${patches.filter((p) => p.run.mode === "v4").length} · 예전 방식 ${patches.filter((p) => p.run.mode === "legacy").length}), 새로 읽을 회차 없음 ${noTarget.length}개, 예전 방식이라 건너뜀 ${skipped.length}개, 시작 못 함 ${rest.length}개`,
    `- 회차 ${patches.reduce((t, p) => t + p.eps.length, 0)}개 (대기·임시 회차 바꿈 ${patches.reduce((t, p) => t + p.replace.length, 0)}(그중 임시였다가 급증·급감이 돼 다시 읽음 ${patches.reduce((t, p) => t + p.run.promoted, 0)}) + 새로 ${patches.reduce((t, p) => t + p.eps.length - p.replace.length, 0)}, 그중 임시 ${patches.reduce((t, p) => t + p.run.prov, 0)}) · 표시한 댓글 ${patches.reduce((t, p) => t + p.run.comments, 0)}개 · 네이버 요청 ${N.requests}번`,
    `- 임시 회차 다시 재기(AI 없음): ${patches.reduce((t, p) => t + p.run.rescored, 0)}개(그중 확정 ${patches.reduce((t, p) => t + p.run.settled, 0)}) · 다시 재기만 있는 작품 ${patches.filter((p) => !p.eps.length).length}개`,
    `- 작품·독자 분석 다시 쓴 작품 ${patches.filter((p) => p.analysis).length}개${deepAgain.length ? ` · deep_dive 다시 필요: ${deepAgain.join(",")}` : ""}`,
    `- '불호' 묶음에서 뺀 겉말 불평 ${report.dropped}개, 재확인에서 불호 아님으로 돌린 것 ${report.demoted}개, 불호 단어로 넓혀 찾은 불호 ${report.promoted}개, 원문과 겹쳐 가린 글 ${report.scrubbed}개`,
    `- AI 비용 $${usd.toFixed(3)} (표시 $${report.cost.haiku.toFixed(3)} + 회차 요약 $${report.cost.epsum.toFixed(3)} + 불호 재확인 $${report.cost.recheck.toFixed(3)} + 작품·독자 분석 $${report.cost.analysis.toFixed(3)}) / 이 달 합계 $${(state.spend[MONTH] || 0).toFixed(2)}`,
    `- 토큰: ${Object.entries(report.tokens).map(([m, t]) => `${m} 입력 ${t.in} · 캐시 읽기 ${t.cacheRead} · 캐시 쓰기 ${t.cacheWrite} · 출력 ${t.out} (${t.calls}번)`).join(" / ") || "-"}`,
    ...notes.map((n) => "- " + n), ...(error ? ["- 오류: " + error] : [])];
  log(lines.join("\n"));
  if (args.summary) appendFileSync(args.summary, lines.join("\n") + "\n");
}
