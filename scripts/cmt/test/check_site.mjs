/* 댓글 분석 추가분 갱신 시험 — 네트워크·AI 없음(가짜 답 + 가짜 자료), 임시 폴더에만 씀
 *   node scripts/cmt/test/check_site.mjs <cmt 폴더> [fixture.json] [--base scripts/cmt/test/site] [--update <out>/update.json] [--spend <out>/spend.json]
 *     → 반영된 사이트 파일의 불변식 검사(합계·묶음 번호·대기 목록·급증·성인·404·가림·원문 유출·목록)
 *       + 이번에 쓰거나 다시 잰 회차가 4판 규칙(cmt_pilot 66-86 을 여기서 따로 다시 계산)과 같은지·임시(prov) 여부·다시 재기가 AI 에 안 갔는지
 *   node scripts/cmt/test/check_site.mjs --scenarios <임시 폴더>
 *     → cmt_update(CMT_MOCK=1 CMT_FIXTURE) + apply_update 를 여러 설정으로 돌려 보고 위 검사까지(두 번 반영·지문·legacy skip·spike-scope·거부·차단·--plan)
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, cpSync, rmSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { genComments, countOf } from "../fixture_net.mjs";
import { octoberTail } from "../site_merge.mjs";
import { CFG } from "../cmt_config.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const MASK = "(댓글 원문과 겹쳐 가림)";
const FX_PATH = join(ROOT, "scripts/cmt/test/fixture.json"), BASE = join(ROOT, "scripts/cmt/test/site");
let fails = 0, oks = 0;
const ok = (cond, msg) => { if (cond) oks++; else { fails++; console.log("  ✗ " + msg); } };
const rj = (f) => JSON.parse(readFileSync(f, "utf8"));
const hash = (f) => existsSync(f) ? createHash("sha256").update(readFileSync(f)).digest("hex") : "(없음)";
const r2 = (x) => Math.round(x * 100) / 100;
const sum = (a) => a.reduce((t, x) => t + x, 0);
const ids = (dir) => readdirSync(dir).filter((f) => /^\d+\.json$/.test(f)).map((f) => f.slice(0, -5));
const strings = (o, out = []) => { if (typeof o === "string") out.push(o); else if (Array.isArray(o)) o.forEach((x) => strings(x, out)); else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { out.push(k); strings(v, out); } return out; };
const keys = (o, out = new Set()) => { if (Array.isArray(o)) o.forEach((x) => keys(x, out)); else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { out.add(k); keys(v, out); } return out; };
const ent = (site, no) => site.eps.find((e) => e.no === no);
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
// 4판 급증·급감(cmt_pilot collect 66-86)을 시험 자료로 따로 다시 계산 — cmt_update 코드를 안 쓰고
function pan4(pubNos, cnt) {
  const usable = pubNos.slice(0, Math.max(0, pubNos.length - CFG.skipLatest)), c = usable.map(cnt), x = new Map();
  usable.forEach((no, i) => {
    const p = med(c.slice(Math.max(0, i - CFG.baseEps), i)), q = med(c.slice(i + 1, i + 1 + CFG.baseEps));
    if (i < 3 || !p || !q) return;
    const b = Math.max(p, q); if (b >= CFG.minBase) x.set(no, Math.round((c[i] / b) * 100) / 100);
  });
  const top = new Set([...x].filter(([, v]) => v >= CFG.spikeX).sort((a, b) => b[1] - a[1]).slice(0, CFG.spikesPerWork).map(([n]) => n));
  const drops = [];
  for (let i = CFG.dropWin - 1; i < usable.length - CFG.dropWin; i++) {
    const bf = med(c.slice(i - CFG.dropWin + 1, i + 1)), af = med(c.slice(i + 1, i + 1 + CFG.dropWin));
    if (bf >= CFG.minBase && af / bf <= CFG.dropX) drops.push({ i, r: af / bf });
  }
  const kept = [];
  drops.sort((a, b) => a.r - b.r).forEach((d) => { if (!kept.some((y) => Math.abs(y.i - d.i) <= 3) && kept.length < CFG.dropsPerWork) kept.push(d); });
  const follow = Math.max(CFG.baseEps, CFG.dropWin + 1), settled = new Set(usable.slice(0, Math.max(0, usable.length - follow))), uns = (no) => !settled.has(no);
  // 뒤 5화가 찼어도 앞선 급증 상위 5·뽑힌 급감 지점에 아직 임시(뒤 5화 안 참)가 끼어 있어 밀린 회차(+ 급감 짝)는 임시
  const shaky = new Set(), keptI = new Set(kept.map((d) => d.i));
  if ([...top].some(uns)) for (const [no, v] of x) if (v >= CFG.spikeX && !top.has(no)) shaky.add(no);
  for (const d of drops) if (!keptI.has(d.i)) { const near = kept.filter((y) => Math.abs(y.i - d.i) <= 3); if ((near.length ? near : kept).some((y) => uns(usable[y.i]))) { shaky.add(usable[d.i]); if (usable[d.i + 1] != null) shaky.add(usable[d.i + 1]); } }
  return { usable, x, top, kept: kept.map((d) => [usable[d.i], Math.round((1 - d.r) * 100), usable[d.i + 1]]), settled, shaky };
}
function pan4Of(fx, id) {
  const W = fx.works[id]; if (!W || W.list403) return null;
  const cnt = (no) => countOf(W, no), c = W.counts;
  const pubNos = W.adult ? Array.from({ length: c.c.length }, (_, i) => c.s + i).filter((no) => cnt(no) > 0)
    : (W.list || []).filter((e) => !e.preview && cnt(e.no) > 0).map((e) => e.no).sort((a, b) => a - b);
  return pan4(pubNos, cnt);   // 날짜로는 확정 안 함(시즌 휴재) — 끝난 작품은 --include-latest 로만
}

// ---------------- 불변식 ----------------
function checkSite(dir, fx, o = {}) {
  const base = o.base || BASE, upd = o.update && existsSync(o.update) ? rj(o.update) : null, E = fx.expect || {};
  const patched = new Set(((upd && upd.works) || []).map((w) => String(w.id)));
  const fpOf = (id) => ((upd && upd.works) || []).find((w) => String(w.id) === id);
  for (const id of ids(dir)) {
    const s = rj(join(dir, `${id}.json`)), b = existsSync(join(base, `${id}.json`)) ? rj(join(base, `${id}.json`)) : null;
    const tag = `[${id}]`;
    // 1. 합계
    const nos = s.eps.map((e) => e.no);
    ok(nos.every((n, i) => !i || n > nos[i - 1]), `${tag} eps 가 번호순·중복 없음`);
    const nSum = sum(s.eps.map((e) => e.n || 0));
    ok(s.n.total === nSum && s.n.total === s.n.best + s.n.early, `${tag} n.total(${s.n.total}) = Σeps.n(${nSum}) = best+early(${s.n.best + s.n.early})`);
    ok(s.n.ops === sum(s.eps.map((e) => (e.tn && e.tn.miss) || 0)), `${tag} n.ops = Σ tn.miss`);
    s.dislike.forEach((d, j) => ok(d.n === sum(s.eps.map((e) => (e.dk || [])[j] || 0)), `${tag} dislike[${j}].n = Σ dk[${j}]`));
    for (const e of s.eps) if (e.n) ok(sum(Object.values(e.tn || {})) === e.n, `${tag} ${e.no}번 Σtn = n`);
    // 2. 묶음 순서·번호
    ok(s.themes.every((t, i) => !i || s.themes[i - 1].n >= t.n), `${tag} 묶음이 개수 많은 순`);
    for (const e of s.eps) for (const [i] of [...(e.t || []), ...(e.ta || [])]) ok(i >= 0 && i < s.themes.length, `${tag} ${e.no}번 묶음 번호 ${i} < ${s.themes.length}`);
    for (const e of s.eps) if (e.ta) {
      const want = [...e.ta].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 3).map(([i, n]) => [i, n]);
      ok(JSON.stringify(want) === JSON.stringify(e.t), `${tag} ${e.no}번 t = ta 상위 3`);
    }
    // 급감 짝: 이번 갱신이 쓴 '급감 직전' 다음 화는 '급감 시작'이거나 아직 대기(없음·대기 목록), 쓴 '급감 시작' 앞 화는 '급감 직전'
    //   (급감 지점이 급증과 겹치면 k 는 '급증'이고 dr 만 있음 — cmt_pilot 과 같음)
    //   (다음 화가 급증이면 4판처럼 '급증' 그대로 — 표시가 있어 공개 직후 댓글은 있음)
    for (const e of s.eps.filter((x) => x.u && (x.k === "급감 직전" || x.dr))) { const nx = ent(s, e.no + 1); ok(e.dr > 0 && (!nx || !!nx.k || (s.upd && s.upd.pending.includes(nx.no))), `${tag} ${e.no}번 급감 지점의 짝이 깨지지 않음`); }
    for (const e of s.eps.filter((x) => x.u && x.k === "급감 시작")) { const pv = ent(s, e.no - 1); ok(pv && pv.dr > 0, `${tag} ${e.no}번 급감 시작 앞이 급감 지점`); }
    for (const e of s.eps) if (e.prov) ok(e.u, `${tag} 임시 ${e.no}번은 갱신이 쓴 회차(u)`);
    // 니즈·하차 집계: 하차·결제 수(act) = 갱신이 쓴 회차 ac 의 합(임시였다가 다시 읽은 회차를 두 번 세지 않음)
    if (s.upd && s.upd.agg) for (const k of ["churn", "pay", "stay", "share"]) { const want = sum(s.eps.filter((e) => e.u && e.ac).map((e) => e.ac[k] || 0)); ok(s.upd.agg.act[k] === want, `${tag} upd.agg.act.${k} ${s.upd.agg.act[k]} = Σ 갱신 회차 ac ${want}`); }
    if (b) {
      const lineOf = new Map(b.themes.filter((t) => t.line).map((t) => [t.l, JSON.stringify(t.line)]));
      for (const t of s.themes) if (lineOf.has(t.l)) ok(JSON.stringify(t.line) === lineOf.get(t.l), `${tag} 묶음 '${t.l}'의 한 줄 평이 그대로 붙어 있음`);
    }
    if (!b) continue;
    // 5. 대상 없는 작품은 바이트 그대로
    if ((E.zero || []).includes(id)) {
      ok(readFileSync(join(dir, `${id}.json`), "utf8") === readFileSync(join(base, `${id}.json`), "utf8"), `${tag} 대상 없는 작품 파일이 그대로`);
      ok(!patched.has(id), `${tag} 대상 없는 작품은 패치 없음`);
      if (upd && upd.audit) ok(!Object.values(upd.audit.stageWorks || {}).some((l) => l.includes(id)), `${tag} 대상 없는 작품은 AI 요청 없음`);
    }
    if (!patched.has(id) || !s.upd) continue;
    const pw = fpOf(id);
    // 4판 그대로·임시 여부·다시 재기는 AI 없음: 이번 패치가 쓰거나 다시 잰 회차만(예전 실행 값은 그때 숫자라 비교 안 함)
    const P = pan4Of(fx, id), err = new Set((fx.works[id] || {}).err404 || []), rsc = pw.rescore || [];
    if (P) {
      const fin = (no) => (upd.opts && upd.opts.includeLatest) || (P.settled.has(no) && !P.shaky.has(no));
      // 급감 짝 중 하나가 404 면 다른 하나도 확정하지 않고 다음 실행에서 같이(짝이 반쪽만 남지 않게)
      const errPair = new Set(P.kept.filter(([no, , nx]) => err.has(no) || err.has(nx)).flatMap(([no, , nx]) => [no, nx]));
      for (const no of [...pw.eps.map((o) => o.no), ...rsc.map((r) => r.no)]) {
        const e = ent(s, no);
        ok(e && e.u && (e.x ?? null) === (P.x.get(no) ?? null), `${tag} ${no}번 배수 x = 4판 지금 값 (${e && e.x} / ${P.x.get(no)})`);
        if (!err.has(no) && !errPair.has(no)) ok(e && !!e.prov === !fin(no), `${tag} ${no}번 임시(prov) 여부 = 뒤 5화가 ${fin(no) ? "참(확정)" : "안 참·순위 다툼(임시)"}`);
      }
      if (!upd.opts || upd.opts.spikeScope === "global") {
        for (const o of pw.eps) ok((ent(s, o.no).k === "급증") === P.top.has(o.no), `${tag} ${o.no}번 급증 표시 = 4판 작품 상위 5 (${P.top.has(o.no)})`);
        for (const r of rsc) { const e = ent(s, r.no); if ((!e.prov || P.settled.has(r.no)) && !e.k && !err.has(r.no)) ok(!P.top.has(r.no), `${tag} 뒤 5화가 찬 임시 ${r.no}번이 상위 5인데 다시 읽지 않음`); }
        for (const r of rsc) { const e = ent(s, r.no); if (!e.prov && e.k && P.top.has(r.no)) ok(e.k === "급증", `${tag} 확정된 임시 ${r.no}번이 상위 5면 표시 '급증'(${e.k})`); }
        const wr = new Set(pw.eps.map((o) => o.no));
        for (const [no, dr, nx] of P.kept) if (wr.has(no) && wr.has(nx)) ok(ent(s, no).dr === dr && ent(s, nx).k, `${tag} 급감 지점 ${no}번 dr ${dr} = 4판 · ${nx}번 표시`);
        const keptDr = new Map(P.kept.map(([no, dr]) => [no, dr]));   // 확정된 임시 급감 지점은 다시 재서 dr 이 4판 지금 값(순위 밖이면 예전 값 그대로 — 오락가락 안 함)
        for (const r of rsc) { const e = ent(s, r.no); if (!e.prov && e.dr && keptDr.has(r.no)) ok(e.dr === keptDr.get(r.no), `${tag} 확정된 임시 급감 지점 ${r.no}번 dr ${e.dr} = 4판 ${keptDr.get(r.no)}`); }
      }
    }
    if (upd.audit) for (const r of rsc) for (const k of ["haiku", "epsum"]) ok(!((((upd.audit.stageEps || {})[k]) || {})[id] || []).includes(r.no), `${tag} 다시 잰 ${r.no}번은 AI(${k}) 요청 없음`);
    for (const r of rsc) ok(!pw.eps.some((o) => o.no === r.no), `${tag} ${r.no}번은 다시 재기와 다시 쓰기에 같이 있지 않음`);
    // 3. 바꾼 대기 회차: 미리보기 표시 없음·u 있음, 대기 목록이 줄어듦
    for (const no of pw.replace) { const e = ent(s, no); ok(e && !e.pv && e.u, `${tag} 바꾼 ${no}번은 pv 없고 u 있음`); }
    ok(s.upd.pending.length < octoberTail(b).length, `${tag} 대기 목록이 줄어듦 (${octoberTail(b).length} → ${s.upd.pending.length})`);
    ok(s.upd.runs.length === (o.runs || 1) && s.upd.runs.every((r) => r.mode === pw.run.mode), `${tag} upd.runs 기록(${s.upd.runs.length}번)`);
    // 4. 표시(flags): 예전 회차 속뜻까지 이어 붙인 같은 규칙
    for (const e of s.eps) if (e.u && e.n && e.x != null && e.x >= CFG.spikeX) {
      const cheer = (x) => r2(((x.tn.praise || 0) + (x.tn.tease || 0)) / x.n);
      const prev = s.eps.filter((x) => x.no < e.no && x.n > 0 && x.tn).slice(-CFG.baseEps);
      const pc = prev.length ? sum(prev.map(cheer)) / prev.length : null;
      const want = cheer(e) >= CFG.controversyShare && r2((e.tn.critic || 0) / e.n) >= CFG.controversyShare ? "논쟁" : (pc == null || cheer(e) > pc) ? (e.x >= CFG.bigX ? "대박" : "터짐") : "댓글 급증";
      ok((e.f || [])[0] === want, `${tag} ${e.no}번 표시 ${want} (실제 ${(e.f || []).join(",")})`);
    }
    // 예전 방식 작품은 예전 표본 크기(15개, 튄 회차 첫 500개)
    if (id === E.legacy) {
      ok(pw.run.mode === "legacy", `${tag} 예전 방식으로 처리`);
      for (const e of s.eps.filter((x) => x.u && !x.k)) ok((e.n || 0) <= 15, `${tag} ${e.no}번 표본 ${e.n} ≤ 15`);
      const k = s.eps.filter((x) => x.u && x.k);
      ok(k.length && k.every((x) => x.pk[1] > 100), `${tag} 튄 회차 공개 직후 댓글 100개 넘게(첫 500개)`);
    } else if (pw.run.mode === "v4") for (const e of s.eps.filter((x) => x.u && !x.k && x.n)) ok(e.n >= Math.min(30, e.c), `${tag} ${e.no}번 4판 표본(30개 이상)`);
    // 7. 성인작: 이름은 댓글 pageName, 날짜 없음, 최신 3화는 대기
    if (id === E.adult) {
      for (const no of E.adultNew || []) { const e = ent(s, no); ok(e && e.u && e.d === "" && e.l === fx.works[id].labels[no], `${tag} ${no}번 새 회차(이름 ${e && e.l})`); }
      for (const no of E.adultWait || []) ok(!ent(s, no), `${tag} ${no}번(최신 3화)은 아직 대기`);
    }
  }
  // 4. 급증·대기·404·휴재 직전 기대값
  const site = (id) => rj(join(dir, `${id}.json`));
  const live = (id) => patched.has(id);
  for (const [id, no] of E.spikeK || []) if (live(id)) { const e = ent(site(id), no); ok(e && e.u && e.k === "급증" && e.pk[1] > 0, `[${id}] ${no}번 급증 + 공개 직후 댓글`); }
  for (const [id, no, f] of E.flag || []) if (live(id)) { const e = ent(site(id), no); ok(e && (e.f || []).includes(f) && !(e.f || []).includes("대박"), `[${id}] ${no}번 표시 '${f}'(앞 회차 칭찬 비율이 더 높음)`); }
  for (const [id, no] of E.noKGlobal || []) if (live(id) && (!upd || upd.opts.spikeScope === "global")) { const e = ent(site(id), no); ok(e && e.u && !e.k && e.x >= CFG.spikeX, `[${id}] ${no}번은 ${e && e.x}배지만 작품 전체 상위 5 밖이라 급증 표시 없음`); }
  for (const [id, no] of E.provSpike || []) if (live(id)) { const e = ent(site(id), no); ok(e && e.u && e.prov && e.k === "급증" && e.pk[1] > 0, `[${id}] 뒤 5화가 안 찬 급증 ${no}번은 지금 4판 값으로 임시 + 공개 직후 댓글`); }
  for (const [id, no] of E.provNoX || []) if (live(id)) { const e = ent(site(id), no); ok(e && e.u && e.prov && e.x == null && !e.k && !e.dr, `[${id}] 최신 공개 3화 ${no}번은 임시·배수 없음(4판처럼)`); }
  for (const [id, no] of E.promoted || []) if (live(id)) { const e = ent(site(id), no), pw = fpOf(id); ok(e && e.u && e.k && e.pk[1] > 0 && pw.replace.includes(no) && pw.run.promoted >= 1, `[${id}] 임시 ${no}번이 뒤 5화가 차며 ${e && e.k} → 공개 직후 댓글까지 다시 읽어 바꿈${e && e.prov ? "(순위 다툼이 남아 아직 임시)" : ""}`); }
  for (const [id, no] of E.err404 || []) if (live(id)) {
    const s = site(id), e = ent(s, no);
    ok(e && !e.u && e.pv && s.upd.pending.includes(no), `[${id}] 404 난 ${no}번은 예전 값 그대로·대기`);
    ok(ent(s, no - 1).u && ent(s, no + 1).u, `[${id}] 404 옆 회차는 반영`);
  }
  for (const [id, no, nx] of E.dropWait || []) if (live(id)) { const s = site(id), e = ent(s, no); ok(e && e.u && e.k === "급감 직전" && e.dr > 0 && (e.f || []).includes("이탈 경고") && !ent(s, nx), `[${id}] ${no}번 급감 직전(뒤 5화 다 참) · ${nx}번은 다음 실행까지 대기`); }
  for (const [id, no, nx] of E.dropPair || []) if (live(id)) { const s = site(id), e = ent(s, no), x = ent(s, nx); ok(e && e.k === "급감 직전" && x && x.u && x.k === "급감 시작" && x.pk[1] > 0, `[${id}] 다음 실행에서 ${nx}번에 급감 시작(+공개 직후 댓글)`); }
  for (const [id, no] of E.hasX || []) if (live(id)) { const e = ent(site(id), no); ok(e && e.u && e.x != null, `[${id}] 뒤 5화를 채운 ${no}번은 급증 배수가 있음(${e && e.x})`); }
  for (const [id, no] of E.extAppend || []) if (live(id)) { const e = ent(site(id), no); ok(e && !e.u && (e.ext || []).some((x) => x.startsWith("휴재 직전")), `[${id}] 예전 ${no}번에 '휴재 직전' 덧붙임`); }
  // 다시 재기만 한 실행은 AI 요청이 없으니 분류·가림 검사는 새로 쓴 회차가 있을 때만
  const wroteAny = !!upd && upd.works.some((w) => w.eps.length);
  if (upd) {
    // 9. 가려진 묶음 이름은 분류 요청에 안 들어감
    if (upd.audit && wroteAny) ok(upd.audit.classifyBodies > 0 && upd.audit.maskInClassify === 0 && (!live(E.masked) || (upd.audit.stageWorks.haiku || []).includes(E.masked)), `가려진 묶음 이름이 분류 요청에 없음 (요청 ${upd.audit.classifyBodies}건)`);
    // 12. 가짜 답 → 사용액 0
    if (o.spend && existsSync(o.spend)) ok(rj(o.spend).delta === 0, "가짜 답 실행의 사용액 0");
    // 13. 작품·독자 분석 다시: 특색은 두고 나머지 교체, 자세히(deep) 없음
    for (const pw of upd.works) if (pw.analysis) {
      const s = site(String(pw.id)), b = rj(join(base, `${pw.id}.json`)), A = s.analysis;
      ok(A.summary === pw.analysis.summary, `[${pw.id}] 작품 분석 교체`);
      ok(JSON.stringify(A.identity) === JSON.stringify((b.analysis || {}).identity), `[${pw.id}] 특색(identity)은 그대로`);
      ok(!JSON.stringify({ s: A.strengths, w: A.weaknesses, r: A.readers }).includes('"deep"'), `[${pw.id}] strengths·weaknesses·readers 의 deep 없음`);
    }
    // 원문 가림이 실제로 동작(시험 자료의 회차 요약 가짜 답엔 댓글 한 줄이 들어감)
    if (upd.fixture && wroteAny) ok(upd.scrubbed > 0 && upd.works.some((w) => w.eps.some((e) => e.r === MASK)), `원문과 겹친 AI 글을 가림 (${upd.scrubbed}개)`);
  }
  // 10. 원문·번호 유출 없음
  const outs = [...(upd ? [upd] : []), ...ids(dir).map((id) => site(id)), ...(existsSync(join(dir, "index.json")) ? [rj(join(dir, "index.json"))] : [])];
  for (const x of outs) { const k = keys(x === upd ? x.works : x); ok(!k.has("text") && !k.has("cid"), "결과에 text·cid 칸 없음"); }
  const norm = (s) => String(s).replace(/\s+/g, "");
  const grams = (list) => { const g = new Set(); for (const s of list) { const t = norm(s); for (let i = 0; i + 12 <= t.length; i++) g.add(t.slice(i, i + 12)); } return g; };
  const baseG = grams(ids(base).flatMap((id) => strings(rj(join(base, `${id}.json`)))));
  const outG = grams(outs.flatMap((x) => strings(x))); for (const g of baseG) outG.delete(g);
  let leaks = 0, seen = 0;
  for (const [id, w] of Object.entries(fx.works)) {
    const c = w.counts;
    for (let no = c.s; no < c.s + c.c.length; no++) for (const cm of genComments(fx, id, no, countOf(w, no))) {
      seen++; const t = norm(cm.text);
      for (let i = 0; i + 12 <= t.length; i++) if (outG.has(t.slice(i, i + 12))) { leaks++; break; }
    }
  }
  ok(leaks === 0, `가짜 댓글 ${seen}개 중 결과에 12자 넘게 실린 것 ${leaks}개`);
  ok(!outs.some((x) => JSON.stringify(x).includes("TKN")), "가짜 댓글 토큰이 결과에 없음");
  // 13. 목록(index.json) = 파일로 다시 계산한 값
  if (existsSync(join(dir, "index.json"))) {
    const I = rj(join(dir, "index.json"));
    for (const id of ids(dir)) {
      const s = site(id), x = I.works[id];
      const want = { t: s.title, u: s.updated, n: s.n.total, eps: s.eps.length, like: s.themes.filter((t) => t.b === "like").slice(0, 2).map((t) => t.l),
        dk: s.dislike.map((d) => d.n), sp: s.eps.filter((e) => e.k === "급증").length, dr: s.eps.filter((e) => e.k === "급감 직전").length, sum: (s.analysis && s.analysis.summary) || "" };
      ok(JSON.stringify(x) === JSON.stringify(want), `[${id}] index.json 값이 파일과 같음`);
    }
    if (upd) ok(I.updated === upd.day, "index.json updated = 실행 날짜");
  }
}

// ---------------- 여러 설정으로 돌려 보기 ----------------
function run(script, argv, env = {}, cwd = ROOT) {
  const r = spawnSync(process.execPath, [join(ROOT, "scripts/cmt", script), ...argv], { cwd, encoding: "utf8",
    env: { ...process.env, CMT_MOCK: "1", CMT_FIXTURE: FX_PATH, ANTHROPIC_API_KEY: "", ...env } });
  return { code: r.status, out: (r.stdout || "") + (r.stderr || "") };
}
function fresh(root, name) { const d = join(root, name); rmSync(d, { recursive: true, force: true }); mkdirSync(join(d, "cmt"), { recursive: true }); cpSync(BASE, join(d, "cmt"), { recursive: true }); return d; }
const dirHash = (d) => ids(d).concat(existsSync(join(d, "index.json")) ? ["index"] : []).map((id) => id + ":" + hash(join(d, `${id}.json`))).join(",");
function scenarios(root) {
  const fx = rj(FX_PATH), stateF = join(ROOT, "state/ai_state.json"), state0 = hash(stateF), docsIdx = hash(join(ROOT, "docs/data/cmt/index.json"));
  const step = (name) => console.log(`\n== ${name}`);
  const must = (r, code, what) => { ok(r.code === code, `${what}: 종료 코드 ${r.code} (기대 ${code})`); if (r.code !== code) console.log(r.out.slice(-1500)); return r; };

  step("기본: 전부, 작품·독자 분석 다시(all) → 반영 → 불변식");
  const M = fresh(root, "main");
  must(run("cmt_update.mjs", ["--ids", "all", "--site", join(M, "cmt"), "--out", join(M, "out"), "--refresh-analysis", "all"]), 0, "cmt_update");
  must(run("apply_update.mjs", [join(M, "out/update.json"), join(M, "cmt"), "--allow-mock"]), 0, "apply_update");
  checkSite(join(M, "cmt"), fx, { update: join(M, "out/update.json"), spend: join(M, "out/spend.json") });
  ok(hash(stateF) === state0, "state/ai_state.json 그대로(가짜 답)");
  const snap = (name) => { const d = join(root, name); rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true }); cpSync(join(M, "cmt"), join(d, "cmt"), { recursive: true }); return d; };
  const Z = snap("same"), SR = snap("stopped-rescore"), BR = snap("season-break"), P4 = snap("pair404");

  step("같은 자료로 바로 다시 → 바뀐 게 없으면 패치·AI 없음(임시 회차 값도 그대로)");
  const hz = dirHash(join(Z, "cmt"));
  must(run("cmt_update.mjs", ["--ids", "all", "--site", join(Z, "cmt"), "--out", join(Z, "out")]), 0, "cmt_update");
  const uz = rj(join(Z, "out/update.json"));
  ok(uz.works.length === 0 && Object.keys(uz.audit.stageWorks).length === 0, `패치 ${uz.works.length}개·AI 단계 ${Object.keys(uz.audit.stageWorks).join(",") || "없음"}`);
  must(run("apply_update.mjs", [join(Z, "out/update.json"), join(Z, "cmt"), "--allow-mock"]), 0, "apply_update");
  ok(dirHash(join(Z, "cmt")) === hz, "파일 그대로(바이트)");

  step("같은 패치 두 번 → 건너뜀");
  const h1 = dirHash(join(M, "cmt"));
  const again = must(run("apply_update.mjs", [join(M, "out/update.json"), join(M, "cmt"), "--allow-mock"]), 0, "다시 반영");
  ok(dirHash(join(M, "cmt")) === h1 && /기준 파일이 바뀜/.test(again.out), "두 번째 반영은 지문이 달라 전부 건너뜀");

  step("거부: --allow-mock 없이 / docs/data/cmt 로");
  const r1 = must(run("apply_update.mjs", [join(M, "out/update.json"), join(M, "cmt")]), 0, "--allow-mock 없이");
  ok(/올리지 않음/.test(r1.out) && dirHash(join(M, "cmt")) === h1, "가짜 답 결과는 --allow-mock 없이 반영 안 함");
  const r2_ = run("apply_update.mjs", [join(M, "out/update.json"), "docs/data/cmt", "--allow-mock"]);
  ok(r2_.code !== 0 && hash(join(ROOT, "docs/data/cmt/index.json")) === docsIdx, "docs/data/cmt 로는 가짜 답 반영 거부");

  step("기준 파일이 그 사이 바뀜 → 그 작품만 건너뜀");
  const F = fresh(root, "fp");
  must(run("cmt_update.mjs", ["--ids", "9000001,9000002", "--site", join(F, "cmt"), "--out", join(F, "out")]), 0, "cmt_update");
  const f1 = join(F, "cmt/9000001.json"), s1 = rj(f1); s1.themes[0].l += " (바뀜)"; writeFileSync(f1, JSON.stringify(s1));
  const hf1 = hash(f1), hf2 = hash(join(F, "cmt/9000002.json"));
  const rf = must(run("apply_update.mjs", [join(F, "out/update.json"), join(F, "cmt"), "--allow-mock"]), 0, "apply_update");
  ok(hash(f1) === hf1 && /기준 파일이 바뀜/.test(rf.out), "바뀐 9000001 은 건너뜀");
  ok(hash(join(F, "cmt/9000002.json")) !== hf2, "9000002 는 반영");
  const ua = rj(join(F, "out/update.json"));
  ok(ua.works.every((w) => !w.analysis), "--refresh-analysis 기본값 none → 작품 분석 그대로");

  step("--legacy skip");
  const S = fresh(root, "skip");
  must(run("cmt_update.mjs", ["--ids", "all", "--site", join(S, "cmt"), "--out", join(S, "out"), "--legacy", "skip", "--collect-only"]), 0, "cmt_update");
  const us = rj(join(S, "out/update.json"));
  ok(us.notes.some((n) => n.includes("--legacy skip") && n.includes(fx.expect.legacy)), "예전 방식 작품은 메모 남기고 건너뜀");
  ok(us.works.length === 0, "--collect-only 는 패치 없음");

  step("--spike-scope new (대상끼리만 순위)");
  const P = fresh(root, "scope");
  must(run("cmt_update.mjs", ["--ids", fx.expect.legacy, "--site", join(P, "cmt"), "--out", join(P, "out"), "--spike-scope", "new"]), 0, "cmt_update");
  must(run("apply_update.mjs", [join(P, "out/update.json"), join(P, "cmt"), "--allow-mock"]), 0, "apply_update");
  for (const [id, no] of fx.expect.noKGlobal) { const e = ent(rj(join(P, `cmt/${id}.json`)), no); ok(e && e.k === "급증", `[${id}] ${no}번은 new 범위에선 급증`); }
  checkSite(join(P, "cmt"), fx, { update: join(P, "out/update.json") });

  step("작품 번호로 다시 분석 + 네이버 차단");
  const R = fresh(root, "refresh-ids");
  must(run("cmt_update.mjs", ["--ids", "all", "--site", join(R, "cmt"), "--out", join(R, "out"), "--refresh-analysis", "9000002"]), 0, "cmt_update");
  const ur = rj(join(R, "out/update.json"));
  ok(ur.works.filter((w) => w.analysis).map((w) => String(w.id)).join() === "9000002", "9000002 만 작품 분석 다시");
  const B = fresh(root, "blocked");
  const rb = run("cmt_update.mjs", ["--ids", "all", "--site", join(B, "cmt"), "--out", join(B, "out")], { CMT_FIXTURE_BLOCK_AT: "40" });
  const ub = rj(join(B, "out/update.json"));
  ok(rb.code === 1 && ub.rest.length > 0 && ub.works.length > 0 && ub.notes.some((n) => n.includes("막아")), `차단되면 모은 작품까지만 분석(패치 ${ub.works.length}, 남은 ${ub.rest.length})`);
  must(run("apply_update.mjs", [join(B, "out/update.json"), join(B, "cmt"), "--allow-mock"]), 0, "차단 실행 반영");
  checkSite(join(B, "cmt"), fx, { update: join(B, "out/update.json") });

  // ---- 리뷰에서 나온 경우들 ----
  const fxFile = (name, edit) => { const x = structuredClone(fx); edit(x); const p = join(root, name + ".fixture.json"); writeFileSync(p, JSON.stringify(x)); return [x, p]; };

  step("두 번째 실행(3주 뒤): 임시 33~38 확정(다시 재기, AI 없음) · 38·39 는 뒤 5화가 차며 급증 → 다시 읽기 · 39·40 은 새 임시 급감 41 에 밀린 급감 후보라 아직 임시 · 무료가 된 41~48 분석 · 9000002 는 다시 재기만 · 9000003 은 그대로");
  const [fx2, fx2p] = fxFile("run2", (x) => {
    x.today = "2026-12-31";
    const w = x.works["9000001"], d = ["2026-12-11", "2026-12-15", "2026-12-18", "2026-12-22", "2026-12-25", "2026-12-26", "2026-12-28", "2026-12-30"];
    for (const e of w.list) if (e.no >= 41) { e.preview = false; e.date = d[e.no - 41]; }
    for (let no = 46; no <= 53; no++) w.list.push({ no, label: `${no}화 : 시험 회차 ${no}`, date: d[no - 41] || "", preview: no > 48 });
    w.counts.c.splice(40, 5, 90, 80, 85, 80, 75); w.counts.c.push(70, 72, 70, 100, 100, 100, 100, 100);
    x.works["9000002"].counts.c.splice(19, 5, 40, 45, 60, 55, 50);   // 새 회차 없이 댓글만 늚 → 임시 17~21 배수가 바뀜
    x.expect = { ...x.expect, spikeK: [...x.expect.spikeK, ["9000001", 38], ["9000001", 39]], provSpike: [], provNoX: [["9000001", 46], ["9000001", 47], ["9000001", 48]],
      promoted: [["9000001", 38], ["9000001", 39]], dropWait: [], dropPair: [["9000001", 32, 33], ["9000001", 41, 42]], hasX: [["9000001", 37]] };
  });
  const before2 = Object.fromEntries(["9000001", "9000002", "9000003"].map((id) => [id, rj(join(M, `cmt/${id}.json`))]));
  const h3 = hash(join(M, "cmt/9000003.json"));
  must(run("cmt_update.mjs", ["--ids", "9000001,9000002,9000003", "--site", join(M, "cmt"), "--out", join(M, "out2")], { CMT_FIXTURE: fx2p }), 0, "두 번째 cmt_update");
  const u2 = rj(join(M, "out2/update.json")), p1 = u2.works.find((w) => w.id === "9000001"), p2 = u2.works.find((w) => w.id === "9000002");
  must(run("apply_update.mjs", [join(M, "out2/update.json"), join(M, "cmt"), "--allow-mock"]), 0, "두 번째 apply_update");
  checkSite(join(M, "cmt"), fx2, { update: join(M, "out2/update.json"), runs: 2 });
  const s2 = rj(join(M, "cmt/9000001.json"));
  ok(JSON.stringify(s2.upd.pending) === "[28]", `두 번째 실행 뒤 대기 = 404 난 28번만 (${JSON.stringify(s2.upd.pending)})`);
  const prov1 = before2["9000001"].eps.filter((e) => e.prov).map((e) => e.no);
  ok(JSON.stringify(prov1) === "[33,34,35,36,37,38,39,40]", `첫 실행이 임시로 쓴 회차 ${JSON.stringify(prov1)}`);
  ok([33, 34, 35, 36, 37, 38].every((no) => !ent(s2, no).prov) && [39, 40].every((no) => ent(s2, no).prov), "임시 33~38 확정 · 39·40 은 급감 순위 다툼(41 이 아직 임시)이라 임시 그대로");
  ok(JSON.stringify(p1.replace) === "[38,39]" && JSON.stringify(p1.rescore.map((r) => r.no)) === "[33,34,35,36,37,40]", `바꿈 ${JSON.stringify(p1.replace)} · 다시 재기 ${JSON.stringify(p1.rescore.map((r) => r.no))}`);
  const aiEps = (k, id) => (((u2.audit.stageEps || {})[k] || {})[id] || []).sort((a, b) => a - b);
  ok(JSON.stringify(aiEps("haiku", "9000001")) === "[38,39,41,42,43,44,45,46,47,48]", `AI 표시 요청 회차 = 다시 읽은 38·39 + 새 41~48 (${JSON.stringify(aiEps("haiku", "9000001"))})`);
  ok(ent(s2, 34).k === "급증" && ent(s2, 33).k === "급감 시작", "이미 표시가 있던 임시 회차는 다시 재기만(표시 그대로)");
  for (const no of [41, 42, 43, 44, 45]) ok(ent(s2, no) && ent(s2, no).u === "2026-12-31" && ent(s2, no).prov, `무료가 된 ${no}번 분석(뒤 5화 안 참 → 임시)`);
  ok(ent(s2, 41).k === "급감 직전" && ent(s2, 41).prov && ent(s2, 42).k === "급감 시작", "새 임시 급감 짝 41·42 (뒤 4화는 참)");
  ok(!u2.works.some((w) => w.id === "9000003") && hash(join(M, "cmt/9000003.json")) === h3 && u2.noTarget.includes("9000003"), "임시 회차 값이 그대로인 9000003 은 패치 없음·파일 그대로");
  ok(p2 && p2.eps.length === 0 && p2.rescore.length > 0 && p2.rescore.every((r) => r.prov === 1) && !Object.values(u2.audit.stageWorks).some((l) => l.includes("9000002")), `9000002: 새 회차 없이 다시 재기만 ${p2 && p2.rescore.length}개(아직 임시)·AI 없음`);
  ok(p2 && p2.run.usd === 0 && p2.run.comments === 0, "다시 재기만 = 비용 0·댓글 0");
  // 니즈 집계: 다시 읽은 38·39 의 공감순 몫은 첫 실행이 이미 더해서 빼고 공개 직후 몫만 더함.
  //   가짜 답은 분류 묶음(댓글 CFG.chunk 개) 안 순서 i 가 3의 배수면 니즈(충족) → 회차 표본 순서(공감순 → 공개 직후)로 셀 수 있음
  const ndN = (from, to) => { let n = 0; for (let j = from; j < to; j++) if ((j % CFG.chunk) % 3 === 0) n++; return n; };
  const wantMet = sum(p1.eps.map((o) => p1.replace.includes(o.no) && before2["9000001"].eps.find((x) => x.no === o.no).u ? ndN(o.pk[0], o.n) : ndN(0, o.n)));
  const gotMet = ((p1.agg.needs || {}).hero_revenge || [0])[0];
  ok(gotMet === wantMet, `니즈 집계는 다시 읽은 회차의 공감순 몫을 두 번 세지 않음 (충족 ${gotMet} = ${wantMet})`);
  const s22 = rj(join(M, "cmt/9000002.json")), b22 = before2["9000002"];
  const strip = (e) => { const { x, dr, ext, f, prov, ...r } = e; return JSON.stringify(r); };
  ok(JSON.stringify([s22.n, s22.themes, s22.dislike]) === JSON.stringify([b22.n, b22.themes, b22.dislike]) && s22.eps.length === b22.eps.length && s22.eps.every((e, i) => strip(e) === strip(b22.eps[i])),
    "다시 재기는 합계·묶음·불호·댓글 수를 안 바꾸고 x·dr·ext·f·prov 만");
  ok(p2 && p2.rescore.every((r) => (ent(s22, r.no).x ?? null) === r.x) && p2.rescore.some((r) => r.x !== (ent(b22, r.no).x ?? null)), "9000002 배수가 새 댓글 수로 바뀜");
  step("두 번째 패치 두 번 반영 → 건너뜀");
  const hm2 = dirHash(join(M, "cmt")), again2 = must(run("apply_update.mjs", [join(M, "out2/update.json"), join(M, "cmt"), "--allow-mock"]), 0, "다시 반영");
  ok(dirHash(join(M, "cmt")) === hm2 && /기준 파일이 바뀜/.test(again2.out), "다시 재기 패치도 두 번째는 지문이 달라 건너뜀");

  step("세 번째 실행(2주 뒤): 임시 급감 짝 41·42 확정 — 급감을 다시 재 dr 만 고침(다시 읽기 없음) · 46~48 은 아직 임시지만 배수가 생김 · 무료가 된 49~53 분석");
  const R3B = snap("run3-nochurn");   // 두 번째 실행 뒤 상태(아래 '순위 밖' 경우용)
  const fx3Of = (name, c44, c45) => {
    const fx3 = structuredClone(fx2), fx3p = join(root, name + ".fixture.json");
    fx3.today = "2027-01-14";
    const w = fx3.works["9000001"], d = { 49: "2027-01-02", 50: "2027-01-05", 51: "2027-01-08", 52: "2027-01-10", 53: "2027-01-12" };
    for (const e of w.list) if (d[e.no]) { e.preview = false; e.date = d[e.no]; }
    for (let no = 54; no <= 58; no++) w.list.push({ no, label: `${no}화 : 시험 회차 ${no}`, date: "", preview: true });
    w.counts.c.splice(43, 2, c44, c45);   // 44·45 댓글 수가 바뀜 → 41 급감 지점의 '뒤 4화' 중앙값이 바뀜
    w.counts.c.splice(48, 5, 70, 68, 66, 65, 64); w.counts.c.push(100, 100, 100, 100, 100);
    fx3.expect = { ...fx2.expect, promoted: [], provNoX: [["9000001", 51], ["9000001", 52], ["9000001", 53]], hasX: [["9000001", 46]] };
    writeFileSync(fx3p, JSON.stringify(fx3));
    return [fx3, fx3p];
  };
  const [fx3, fx3p] = fx3Of("run3", 88, 86);   // 41: 뒤 4화 중앙값 80 → 86, 65% → 63% 감소(여전히 39번 급감보다 커서 순위 안)
  must(run("cmt_update.mjs", ["--ids", "9000001", "--site", join(M, "cmt"), "--out", join(M, "out3")], { CMT_FIXTURE: fx3p }), 0, "세 번째 cmt_update");
  const u3 = rj(join(M, "out3/update.json")), p3 = u3.works[0];
  must(run("apply_update.mjs", [join(M, "out3/update.json"), join(M, "cmt"), "--allow-mock"]), 0, "세 번째 apply_update");
  checkSite(join(M, "cmt"), fx3, { update: join(M, "out3/update.json"), runs: 3 });
  const s3 = rj(join(M, "cmt/9000001.json")), r41 = (p3.rescore || []).find((r) => r.no === 41);
  ok(JSON.stringify(p3.replace) === "[]" && r41 && r41.prov === 0 && r41.dr === 63 && ent(s3, 41).k === "급감 직전" && ent(s3, 41).dr === 63 && (ent(s3, 41).f || []).includes("이탈 경고"),
    `임시 급감 지점 41 확정: 다시 잰 dr ${r41 && r41.dr}(첫 값 65), 표시 그대로, 다시 읽기 없음`);
  ok(!ent(s3, 42).prov && ent(s3, 42).k === "급감 시작", "짝 42 도 확정(표시 그대로)");
  ok([46, 47, 48].every((no) => ent(s3, no).prov && ent(s3, no).x != null) && [46, 47, 48].every((no) => p3.rescore.some((r) => r.no === no && r.prov === 1)), "아직 임시인 46~48 은 배수만 새로(prov 유지)");
  ok(JSON.stringify((((u3.audit.stageEps || {}).haiku || {})["9000001"] || []).sort((a, b) => a - b)) === "[49,50,51,52,53]", "AI 요청은 새 회차 49~53 만");
  step("세 번째 실행 다른 경우: 확정하며 다시 재 보니 41 급감이 39 급감(더 큼, 3화 안)에 밀려 순위 밖 → 41 표시·dr 그대로(오락가락 안 함) + 메모 · 임시로 남겨 둔 39 가 급감 지점(4판 최종값)");
  const [fx3b, fx3bp] = fx3Of("run3b", 110, 100);   // 41: 뒤 4화 중앙값 100 → 57% 감소 < 39번 61%
  must(run("cmt_update.mjs", ["--ids", "9000001", "--site", join(R3B, "cmt"), "--out", join(R3B, "out")], { CMT_FIXTURE: fx3bp }), 0, "cmt_update");
  const u3b = rj(join(R3B, "out/update.json")), r41b = u3b.works[0].rescore.find((r) => r.no === 41);
  must(run("apply_update.mjs", [join(R3B, "out/update.json"), join(R3B, "cmt"), "--allow-mock"]), 0, "apply_update");
  checkSite(join(R3B, "cmt"), fx3b, { update: join(R3B, "out/update.json"), runs: 3 });
  const s3b = rj(join(R3B, "cmt/9000001.json"));
  ok(r41b && r41b.prov === 0 && !("dr" in r41b) && ent(s3b, 41).dr === 65 && ent(s3b, 41).k === "급감 직전" && ent(s3b, 42).k === "급감 시작" && u3b.notes.some((n) => n.includes("순위 밖") && n.includes("41번")),
    `순위 밖이 된 임시 급감 지점 41 은 확정하며 dr 65·표시 그대로(메모 남김)`);
  const p3b = u3b.works[0], r39 = p3b.rescore.find((r) => r.no === 39);
  ok(r39 && r39.prov === 0 && r39.dr === 61 && ent(s3b, 39).k === "급증" && ent(s3b, 39).dr === 61 && JSON.stringify(p3b.replace) === "[40]" && ent(s3b, 40).k === "급감 시작" && ent(s3b, 40).pk[1] > 0 && !ent(s3b, 40).prov,
    `급감 다툼으로 임시였던 39 가 확정되며 급감 지점(dr ${r39 && r39.dr}, 급증 표시 그대로) · 짝 40 은 공개 직후 댓글까지 다시 읽어 '급감 시작'`);
  ok(!(((u3b.audit.stageEps || {}).haiku || {})["9000001"] || []).includes(39), "39 는 다시 읽지 않음(이미 급증이라 공개 직후 댓글 있음)");

  step("시즌 휴재(4주 넘게) 뒤 이어짐: 쉬는 동안은 임시 그대로(날짜로 확정 안 함) → 이어진 뒤 38·39 급증·37 배수가 4판 값으로");
  const [, fxKp] = fxFile("break", (x) => { x.today = "2027-01-15"; });
  const hbr = hash(join(BR, "cmt/9000001.json"));
  must(run("cmt_update.mjs", ["--ids", "9000001", "--site", join(BR, "cmt"), "--out", join(BR, "out1")], { CMT_FIXTURE: fxKp }), 0, "쉬는 동안 cmt_update");
  const ubr = rj(join(BR, "out1/update.json"));
  ok(ubr.works.length === 0 && ubr.noTarget.includes("9000001"), "쉬는 동안: 임시 값이 그대로라 패치 없음(확정 안 함)");
  must(run("apply_update.mjs", [join(BR, "out1/update.json"), join(BR, "cmt"), "--allow-mock"]), 0, "apply_update");
  ok(hash(join(BR, "cmt/9000001.json")) === hbr && rj(join(BR, "cmt/9000001.json")).eps.filter((e) => e.prov).length === 8, "쉬는 동안 임시 33~40 그대로");
  const fxK2 = structuredClone(fx2), fxK2p = join(root, "break2.fixture.json");
  fxK2.today = "2027-02-20";
  const dK = ["2027-01-19", "2027-01-22", "2027-01-26", "2027-01-29", "2027-02-02", "2027-02-05", "2027-02-09", "2027-02-12"];
  for (const e of fxK2.works["9000001"].list) if (e.no >= 41 && e.no <= 48) e.date = dK[e.no - 41];
  writeFileSync(fxK2p, JSON.stringify(fxK2));
  must(run("cmt_update.mjs", ["--ids", "9000001", "--site", join(BR, "cmt"), "--out", join(BR, "out2")], { CMT_FIXTURE: fxK2p }), 0, "이어진 뒤 cmt_update");
  must(run("apply_update.mjs", [join(BR, "out2/update.json"), join(BR, "cmt"), "--allow-mock"]), 0, "apply_update");
  checkSite(join(BR, "cmt"), fxK2, { update: join(BR, "out2/update.json"), runs: 2 });
  const sbr = rj(join(BR, "cmt/9000001.json"));
  ok([38, 39].every((no) => ent(sbr, no).k === "급증" && ent(sbr, no).pk[1] > 0) && ent(sbr, 37).x != null && (ent(sbr, 40).ext || []).some((x) => x.startsWith("휴재 직전")) && (ent(sbr, 41).ext || []).some((x) => x.startsWith("휴재 후 복귀")),
    "휴재 앞 임시 회차도 이어진 뒤 4판 값(38·39 급증 + 공개 직후 댓글, 37 배수, 40 휴재 직전)");

  step("완결 뒤 유료로 바뀐 회차(공개 목록의 유료)는 미리보기가 아니라 기다리지 않고 분석");
  const [fxP, fxPp] = fxFile("paid", (x) => {
    x.today = "2027-01-05";
    const d = { 47: "2026-12-15", 48: "2026-12-22", 49: "2026-12-29" };
    for (const e of x.works["9000003"].list) if (d[e.no]) { e.preview = false; e.paid = true; e.date = d[e.no]; }
  });
  const PD = fresh(root, "paid");
  must(run("cmt_update.mjs", ["--ids", "9000003", "--site", join(PD, "cmt"), "--out", join(PD, "out")], { CMT_FIXTURE: fxPp }), 0, "cmt_update");
  must(run("apply_update.mjs", [join(PD, "out/update.json"), join(PD, "cmt"), "--allow-mock"]), 0, "apply_update");
  checkSite(join(PD, "cmt"), fxP, { update: join(PD, "out/update.json") });
  const spd = rj(join(PD, "cmt/9000003.json"));
  ok([47, 48, 49].every((no) => ent(spd, no).u && !ent(spd, no).pv) && spd.upd.pending.length === 0, `유료 47~49 분석·대기 없음 (대기 ${JSON.stringify(spd.upd.pending)})`);

  step("뒤 5화가 찬 대상 24 가 아직 임시인 34(부분 배수)에 밀려 상위 5 밖 → 임시로 써 둠 · 34 가 확정되며 빠지면 24 가 '급증'(급감 표시였으면 표시만 바꿈, 다시 읽기 없음)");
  const [fxR1, fxR1p] = fxFile("rank1", (x) => {
    const c = x.works["9000001"].counts.c; c[5] = 1300; c[9] = 1400; c[18] = 1800;   // 예전 6·10·19 가 크게 튐 → 상위 5 = 34(임시)·6·10·19·30
    x.expect = { ...x.expect, spikeK: [["9000001", 30], ["9000001", 34]], flag: [] };
  });
  const RK = fresh(root, "rank");
  must(run("cmt_update.mjs", ["--ids", "9000001", "--site", join(RK, "cmt"), "--out", join(RK, "out1")], { CMT_FIXTURE: fxR1p }), 0, "cmt_update");
  must(run("apply_update.mjs", [join(RK, "out1/update.json"), join(RK, "cmt"), "--allow-mock"]), 0, "apply_update");
  checkSite(join(RK, "cmt"), fxR1, { update: join(RK, "out1/update.json") });
  const sr1 = rj(join(RK, "cmt/9000001.json"));
  ok(ent(sr1, 24).prov && ent(sr1, 24).k !== "급증" && ent(sr1, 24).x >= CFG.spikeX && ent(sr1, 34).prov && ent(sr1, 34).k === "급증", `24(${ent(sr1, 24).x}배)는 임시 34 에 밀려 급증 아님 → 임시로 씀(${ent(sr1, 24).k || "표시 없음"})`);
  const fxR2 = structuredClone(fxR1), fxR2p = join(root, "rank2.fixture.json");
  fxR2.today = "2027-01-31";
  const wR = fxR2.works["9000001"], dR = ["2026-12-11", "2026-12-15", "2026-12-18", "2026-12-22", "2026-12-25", "2026-12-29", "2027-01-01", "2027-01-05", "2027-01-08", "2027-01-12", "2027-01-15", "2027-01-19", "2027-01-22", "2027-01-26", "2027-01-29"];
  for (const e of wR.list) if (e.no >= 41) { e.preview = false; e.date = dR[e.no - 41]; }
  for (let no = 46; no <= 55; no++) wR.list.push({ no, label: `${no}화 : 시험 회차 ${no}`, date: dR[no - 41], preview: false });
  for (let no = 35; no <= 55; no++) wR.counts.c[no - 1] = 800;
  fxR2.expect = { ...fxR1.expect, provSpike: [], provNoX: [["9000001", 53], ["9000001", 54], ["9000001", 55]], hasX: [] };
  writeFileSync(fxR2p, JSON.stringify(fxR2));
  must(run("cmt_update.mjs", ["--ids", "9000001", "--site", join(RK, "cmt"), "--out", join(RK, "out2")], { CMT_FIXTURE: fxR2p }), 0, "cmt_update");
  must(run("apply_update.mjs", [join(RK, "out2/update.json"), join(RK, "cmt"), "--allow-mock"]), 0, "apply_update");
  checkSite(join(RK, "cmt"), fxR2, { update: join(RK, "out2/update.json"), runs: 2 });
  const sr2 = rj(join(RK, "cmt/9000001.json")), ur2 = rj(join(RK, "out2/update.json")), pr2 = ur2.works[0];
  ok(!ent(sr2, 24).prov && ent(sr2, 24).k === "급증" && ent(sr2, 24).pk[1] > 0 && ent(sr2, 34).k === "급증", "34 가 확정되며 상위 5 에서 빠지자 24 가 '급증'(34 는 표시 그대로 — 오락가락 안 함)");
  const r24 = pr2.rescore.find((r) => r.no === 24);
  ok((r24 && r24.k === "급증" && !(((ur2.audit.stageEps || {}).haiku || {})["9000001"] || []).includes(24)) || pr2.replace.includes(24), `24: ${r24 ? "표시만 '급증'으로(다시 읽기 없음)" : "다시 읽어 급증"}`);

  step("급감 짝 다시 읽기 중 짝(36)이 404 → 급감 지점 35 도 확정하지 않고 임시 그대로 → 다음 실행에서 짝과 같이 다시 읽음");
  const fxQ = structuredClone(fx2), fxQp = join(root, "pair404.fixture.json");
  fxQ.works["9000001"].counts.c.splice(36, 4, 50, 50, 50, 50); fxQ.works["9000001"].err404 = [28, 36];   // 37~40 이 줄어 35 가 급감 지점(짝 36)
  fxQ.expect = { ...fx.expect, provSpike: [], provNoX: [["9000001", 46], ["9000001", 47], ["9000001", 48]], hasX: [], dropPair: [["9000001", 32, 33]] };
  writeFileSync(fxQp, JSON.stringify(fxQ));
  must(run("cmt_update.mjs", ["--ids", "9000001", "--site", join(P4, "cmt"), "--out", join(P4, "out1")], { CMT_FIXTURE: fxQp }), 0, "cmt_update");
  must(run("apply_update.mjs", [join(P4, "out1/update.json"), join(P4, "cmt"), "--allow-mock"]), 0, "apply_update");
  checkSite(join(P4, "cmt"), fxQ, { update: join(P4, "out1/update.json"), runs: 2 });
  const sq1 = rj(join(P4, "cmt/9000001.json")), uq1 = rj(join(P4, "out1/update.json"));
  ok(ent(sq1, 35).prov && !ent(sq1, 35).k && ent(sq1, 36).prov && !ent(sq1, 36).k && uq1.notes.some((n) => n.includes("짝을 못 읽어") && n.includes("35번")), "짝이 404 면 35·36 둘 다 임시 그대로(메모)");
  const fxQ2 = structuredClone(fxQ), fxQ2p = join(root, "pair404b.fixture.json");
  fxQ2.works["9000001"].err404 = [28]; fxQ2.expect = { ...fxQ.expect, dropPair: [["9000001", 32, 33], ["9000001", 35, 36]] };
  writeFileSync(fxQ2p, JSON.stringify(fxQ2));
  must(run("cmt_update.mjs", ["--ids", "9000001", "--site", join(P4, "cmt"), "--out", join(P4, "out2")], { CMT_FIXTURE: fxQ2p }), 0, "cmt_update");
  must(run("apply_update.mjs", [join(P4, "out2/update.json"), join(P4, "cmt"), "--allow-mock"]), 0, "apply_update");
  checkSite(join(P4, "cmt"), fxQ2, { update: join(P4, "out2/update.json"), runs: 3 });
  const sq2 = rj(join(P4, "cmt/9000001.json")), pq2 = rj(join(P4, "out2/update.json")).works[0];
  ok(JSON.stringify(pq2.replace) === "[35,36]" && ent(sq2, 35).k === "급감 직전" && ent(sq2, 35).dr > 0 && ent(sq2, 35).pk[1] > 0 && ent(sq2, 36).k === "급감 시작" && !ent(sq2, 35).prov, "짝이 돌아오자 35·36 을 같이 다시 읽어 급감 짝 + 확정");

  step("404·빈 공감순·성인 아닌데 목록 403");
  const [fxA, fxAp] = fxFile("odd", (x) => {
    const w = x.works["9000001"]; w.err404 = [24, 28, 32]; w.empty = [25];
    x.works["9000002"].list403 = true;
    x.expect = { ...x.expect, spikeK: x.expect.spikeK.filter(([id, no]) => !(id === "9000001" && no === 24)), flag: [], extAppend: [], dropWait: [], dropPair: [], hasX: [] };
  });
  const A = fresh(root, "odd");
  const ra = must(run("cmt_update.mjs", ["--ids", "9000001,9000002", "--site", join(A, "cmt"), "--out", join(A, "out")], { CMT_FIXTURE: fxAp }), 0, "cmt_update");
  must(run("apply_update.mjs", [join(A, "out/update.json"), join(A, "cmt"), "--allow-mock"]), 0, "apply_update");
  checkSite(join(A, "cmt"), fxA, { update: join(A, "out/update.json") });
  const ua2 = rj(join(A, "out/update.json")), sa = rj(join(A, "cmt/9000001.json")), ba = rj(join(BASE, "9000001.json"));
  ok(!ua2.works.some((w) => String(w.id) === "9000002") && ua2.notes.some((n) => n.includes("9000002") && n.includes("401/403")), "성인작이 아닌데 목록 403 → 그 작품은 건너뜀(미리보기를 공개로 읽지 않음)");
  ok(!sa.eps.some((e) => e.u && (e.k === "급감 직전" || e.k === "급감 시작")), "급감 지점(32)이 404면 급감 표시 없음");
  ok(JSON.stringify(ent(sa, 23).ext || []) === JSON.stringify(ent(ba, 23).ext || []), "복귀 회차(24)가 404면 예전 23번에 '휴재 직전'을 덧붙이지 않음");
  // 묶음 번호(t)는 다시 줄 세우며 바뀌므로 묶음 이름으로 비교
  const named = (site, no) => { const e = { ...ent(site, no) }; e.t = (e.t || []).map(([i, n]) => [site.themes[i].l, n]); return JSON.stringify(e); };
  for (const no of [24, 25]) ok(named(sa, no) === named(ba, no) && sa.upd.pending.includes(no), `10월에 분석한 ${no}번(404·빈 공감순)은 예전 값 그대로·대기`);
  ok(/비어/.test(ra.out), "빈 공감순은 메모를 남기고 미룸");

  step("작품이 4주 넘게 멈춤 → 날짜로는 확정 안 함(임시) · 끝난 작품으로 고르면(--include-latest, 작품 번호만) 마지막 회차까지 확정 · --ids all 과는 거부");
  const [fxB, fxBp] = fxFile("stopped", (x) => { x.today = "2027-01-20"; x.expect = { ...x.expect, zero: [] }; });
  const SB0 = fresh(root, "stopped-noflag");
  must(run("cmt_update.mjs", ["--ids", "9000003", "--site", join(SB0, "cmt"), "--out", join(SB0, "out")], { CMT_FIXTURE: fxBp }), 0, "cmt_update");
  must(run("apply_update.mjs", [join(SB0, "out/update.json"), join(SB0, "cmt"), "--allow-mock"]), 0, "apply_update");
  checkSite(join(SB0, "cmt"), fxB, { update: join(SB0, "out/update.json") });
  ok([44, 45, 46].every((no) => ent(rj(join(SB0, "cmt/9000003.json")), no).prov), "4주 넘게 멈춰도 최신 3화는 임시(시즌 휴재 뒤 이어질 수 있어서)");
  const ra2 = run("cmt_update.mjs", ["--ids", "all", "--site", join(SB0, "cmt"), "--out", join(SB0, "out-all"), "--include-latest"], { CMT_FIXTURE: fxBp });
  ok(ra2.code !== 0 && /골라서만/.test(ra2.out), "--include-latest 와 --ids all 은 같이 못 씀");
  const SB = fresh(root, "stopped");
  must(run("cmt_update.mjs", ["--ids", "9000003", "--site", join(SB, "cmt"), "--out", join(SB, "out"), "--include-latest"], { CMT_FIXTURE: fxBp }), 0, "cmt_update");
  must(run("apply_update.mjs", [join(SB, "out/update.json"), join(SB, "cmt"), "--allow-mock"]), 0, "apply_update");
  checkSite(join(SB, "cmt"), fxB, { update: join(SB, "out/update.json") });
  const sb = rj(join(SB, "cmt/9000003.json"));
  ok([44, 45, 46].every((no) => ent(sb, no).u && !ent(sb, no).prov) && JSON.stringify(sb.upd.pending) === "[47,48,49]", `끝난 작품으로 고르면 최신 3화까지 확정으로 쓰고 미리보기만 대기 (${JSON.stringify(sb.upd.pending)})`);
  step("첫 실행이 임시로 쓴 작품이 그 뒤 4주 넘게 멈춤 → 그냥 돌리면 바뀐 게 없어 패치 없음 · 끝난 작품으로 고르면 새 회차 없이 다시 재기만으로 확정(AI 없음)");
  ok([44, 45, 46].every((no) => ent(rj(join(SR, "cmt/9000003.json")), no).prov), "첫 실행에선 44~46 이 임시");
  const hsr = hash(join(SR, "cmt/9000003.json"));
  must(run("cmt_update.mjs", ["--ids", "9000003", "--site", join(SR, "cmt"), "--out", join(SR, "out0")], { CMT_FIXTURE: fxBp }), 0, "cmt_update");
  const usr0 = rj(join(SR, "out0/update.json"));
  ok(usr0.works.length === 0 && usr0.noTarget.includes("9000003") && Object.keys(usr0.audit.stageWorks).length === 0, "멈춘 작품을 그냥 돌리면 임시 값이 그대로라 패치·AI 없음");
  must(run("apply_update.mjs", [join(SR, "out0/update.json"), join(SR, "cmt"), "--allow-mock"]), 0, "apply_update");
  ok(hash(join(SR, "cmt/9000003.json")) === hsr, "파일 그대로");
  must(run("cmt_update.mjs", ["--ids", "9000003", "--site", join(SR, "cmt"), "--out", join(SR, "out"), "--include-latest"], { CMT_FIXTURE: fxBp }), 0, "cmt_update");
  const usr = rj(join(SR, "out/update.json")), psr = usr.works[0];
  ok(usr.works.length === 1 && psr.eps.length === 0 && JSON.stringify(psr.rescore.map((r) => [r.no, r.prov])) === "[[44,0],[45,0],[46,0]]" && Object.keys(usr.audit.stageWorks).length === 0 && psr.run.usd === 0,
    `다시 재기만 패치(확정 ${psr && psr.rescore.length}개)·AI 요청 없음`);
  must(run("apply_update.mjs", [join(SR, "out/update.json"), join(SR, "cmt"), "--allow-mock"]), 0, "apply_update");
  checkSite(join(SR, "cmt"), fxB, { update: join(SR, "out/update.json"), runs: 2 });
  const ssr = rj(join(SR, "cmt/9000003.json"));
  ok([44, 45, 46].every((no) => !ent(ssr, no).prov && ent(ssr, no).x == null) && JSON.stringify(ssr.upd.pending) === "[47,48,49]", "멈춘 작품의 임시 44~46 확정(최신 3화라 배수 없음 — 4판처럼), 미리보기만 대기");

  step("같은 번호 두 번 / 비용 상한에 닿으면 수집을 멈춤");
  const D = fresh(root, "dup");
  must(run("cmt_update.mjs", ["--ids", "9000002,9000002", "--site", join(D, "cmt"), "--out", join(D, "out")]), 0, "cmt_update");
  ok(rj(join(D, "out/update.json")).works.length === 1, "--ids 9000002,9000002 → 패치 1개");
  const C = fresh(root, "cap");
  must(run("cmt_update.mjs", ["--ids", "all", "--site", join(C, "cmt"), "--out", join(C, "out"), "--cap-usd", "0.01"]), 0, "cmt_update");
  const uc = rj(join(C, "out/update.json"));
  ok(uc.works.length >= 1 && uc.rest.length > 0 && uc.notes.some((n) => n.includes("상한")), `상한에 닿으면 모은 작품까지만(패치 ${uc.works.length}, 남은 ${uc.rest.length})`);
  ok(rj(join(S, "out/update.json")).skipped.includes(fx.expect.legacy) && !rj(join(S, "out/update.json")).noTarget.includes(fx.expect.legacy), "--legacy skip 작품은 '새 회차 없음'이 아니라 건너뜀으로 셈");

  step("apply_update: 한 작품이 깨져 있어도 나머지는 반영·목록 새로 / 다른 폴더에서 실행해도 docs 거부");
  const X = fresh(root, "broken");
  must(run("cmt_update.mjs", ["--ids", "9000001,9000002", "--site", join(X, "cmt"), "--out", join(X, "out")]), 0, "cmt_update");
  const fb = join(X, "cmt/9000002.json"), sb2 = rj(fb); sb2.themes[0].e = 5; writeFileSync(fb, JSON.stringify(sb2));
  const hb = hash(fb), rx = must(run("apply_update.mjs", [join(X, "out/update.json"), join(X, "cmt"), "--allow-mock"]), 0, "apply_update");
  ok(hash(fb) === hb && /합치다 오류/.test(rx.out) && rj(join(X, "cmt/9000001.json")).upd, "깨진 9000002 만 건너뛰고 9000001 은 반영");
  checkSite(join(X, "cmt"), { ...fx, expect: {} }, { update: null });
  const rd = run("apply_update.mjs", [join(M, "out/update.json"), join(ROOT, "docs/data/cmt"), "--allow-mock"], {}, root);
  ok(rd.code !== 0 && hash(join(ROOT, "docs/data/cmt/index.json")) === docsIdx, "다른 폴더에서 실행해도 docs/data/cmt 로는 가짜 답 반영 거부");

  step("--plan (네트워크 없음)");
  const rp = run("cmt_update.mjs", ["--ids", "all", "--site", BASE, "--plan", "--ep-counts", join(root, "no-ep-counts")], { CMT_FIXTURE: "", CMT_MOCK: "" });
  ok(rp.code === 0 && /== 합계 ==/.test(rp.out) && /임시/.test(rp.out) && /다시 재기/.test(rp.out), "--plan 이 돌고 합계(지금 대상·임시·다시 재기·확정 때 다시 읽기)를 찍음");
  const rp2 = run("cmt_update.mjs", ["--ids", "all", "--site", join(M, "cmt"), "--plan", "--ep-counts", join(root, "no-ep-counts")], { CMT_FIXTURE: "", CMT_MOCK: "" });
  ok(rp2.code === 0 && /임시 회차 \d+개 있음/.test(rp2.out), "--plan 이 사이트의 임시 회차 수를 셈");
  ok(run("cmt_update.mjs", ["--ids", "all", "--site", BASE], { CMT_MOCK: "" }).code !== 0, "CMT_FIXTURE 만 있고 CMT_MOCK 없으면 거부");
}

const argv = process.argv.slice(2);
if (argv[0] === "--scenarios") {
  if (!argv[1]) throw new Error("임시 폴더를 넣어 주세요");
  mkdirSync(argv[1], { recursive: true });
  scenarios(resolve(argv[1]));
} else {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) { if (argv[i].startsWith("--")) opt[argv[i].slice(2)] = argv[++i]; else pos.push(argv[i]); }
  if (!pos[0]) throw new Error("사용법: check_site.mjs <cmt 폴더> [fixture.json] [--base 폴더] [--update update.json] [--spend spend.json]");
  const dir = resolve(pos[0]);
  checkSite(dir, rj(pos[1] || FX_PATH), { base: opt.base, update: opt.update || join(dir, "../out/update.json"), spend: opt.spend || join(dir, "../out/spend.json") });
}
console.log(`\n검사 ${oks + fails}개: 통과 ${oks}, 실패 ${fails}`);
process.exitCode = fails ? 1 : 0;
