/* 댓글 분석 추가분(cmt_update 의 패치) ↔ 사이트 파일 docs/data/cmt/{id}.json 합치기
 * cmt_update(작품·독자 분석을 다시 쓸 때 미리 합쳐 보기)와 apply_update(실제 반영)가 같이 쓴다. 파일 모양은 export_site.mjs 그대로.
 * - 확정된 예전 회차 값은 건드리지 않는다. 대기 중이던 10월 꼬리 회차(미리보기·최신 3화)와, 확정되며 급증·급감이 된 임시 회차만 새 값으로 바꾼다(replace).
 * - 임시 회차(prov:1)는 다시 재기(rescore)로 배수 x·급감 dr·휴재 ext·표시 f·prov(+ 급감 표시가 확정 때 급증이 되면 k)만 고친다 — 댓글 수·묶음·불호 합계는 그대로.
 * - 니즈·하차 집계(upd.agg)는 더하기만 하는데, 바꾸는 회차가 지난 갱신이 쓴 회차(u)면 그 회차의 하차·결제 수(ac)를 먼저 뺀다(두 번 세지 않게).
 * - 바꾸는 회차의 예전 몫은 빼고 넣는다: 댓글 수·운영 얘기·불호 개수는 정확히, 묶음은 회차별 상위 3개만 남아 있어 그만큼만(좋아요는 비례 어림).
 * - 묶음 개수가 바뀌면 많은 순으로 다시 줄 세우고, 모든 회차의 묶음 번호(t·ta)를 새 순서로 맞춘다(자세히 한 줄 평 line 은 묶음에 붙어 같이 움직임).
 * - 기준 지문(fp)이 다르면(그 사이 다른 실행이 파일을 바꿈·같은 패치 두 번) 그 작품은 건너뜀.
 */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { CFG } from "./cmt_config.mjs";

export const MASK = "(댓글 원문과 겹쳐 가림)";
export const KINDS = ["goguma", "stuffy", "forced"];
export const LEGACY_MAX_N = 15;   // 예전 방식(베스트 15개) 작품: 튄 회차가 아닌 회차의 분석 댓글이 많아야 15개
export const topEps = (o, n) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]).slice(0, n);
export const maxNoOf = (site) => site.eps.reduce((m, e) => Math.max(m, e.no), 0);
const tix = (id) => Number(String(id).slice(1)) - 1;   // "T3" → 2 (사이트 themes 순서 그대로)

export function isLegacy(site) { return site.eps.filter((e) => !e.k).reduce((m, e) => Math.max(m, e.n || 0), 0) <= LEGACY_MAX_N; }
export function siteMode(site) { return (site.upd && site.upd.mode) || (isLegacy(site) ? "legacy" : "v4"); }

// 첫 갱신 때의 대기 목록 = 10월에 미리보기였던 회차 + 마지막 공개 3화(댓글이 덜 쌓였고 급증 판정에서도 빠졌던 회차)
export function octoberTail(site) {
  const pv = site.eps.filter((e) => e.pv).map((e) => e.no);
  const pub = site.eps.filter((e) => !e.pv && (e.c || 0) > 0).map((e) => e.no).sort((a, b) => a - b).slice(-CFG.skipLatest);
  return [...new Set([...pv, ...pub])].sort((a, b) => a - b);
}

// 기준 파일 지문 — apply_deep 은 line·deep 만 붙여서 지문이 안 바뀜. runs 를 넣어 같은 패치를 두 번 반영하지 못하게
export function siteFingerprint(site) {
  return { maxNo: maxNoOf(site), epsLen: site.eps.length, nTotal: site.n.total, themeLabels: site.themes.map((t) => t.l), runs: ((site.upd && site.upd.runs) || []).length };
}

// 니즈·하차 집계는 10월분이 없어서 추가분만 더해 둔다(작품 분석을 다시 쓸 때 쓰려고)
function sumAgg(a, b, day) {
  if (!b) return a || null;
  const o = { since: (a && a.since) || day, needs: { ...((a && a.needs) || {}) }, newNeeds: { ...((a && a.newNeeds) || {}) }, act: { churn: 0, pay: 0, stay: 0, share: 0, ...((a && a.act) || {}) } };
  for (const [k, v] of Object.entries(b.needs || {})) o.needs[k] = (o.needs[k] || [0, 0, 0, 0, 0, 0]).map((x, i) => x + (v[i] || 0));
  for (const [k, v] of Object.entries(b.newNeeds || {})) o.newNeeds[k] = [(o.newNeeds[k] || [0, 0])[0] + v[0], (o.newNeeds[k] || [0, 0])[1] + v[1]];
  o.newNeeds = Object.fromEntries(Object.entries(o.newNeeds).sort((x, y) => y[1][0] - x[1][0]).slice(0, 30));
  for (const k of Object.keys(b.act || {})) o.act[k] = (o.act[k] || 0) + (b.act[k] || 0);
  return o;
}
const mergeE = (list, add) => { const o = Object.fromEntries(list || []); for (const [l, n] of Object.entries(add || {})) o[l] = (o[l] || 0) + n; return topEps(o, 5); };

// → { site, refreshed, hadDeep } 또는 { skip: 이유 }
export function mergeSite(base, pw, day) {
  if (JSON.stringify(siteFingerprint(base)) !== JSON.stringify(pw.fp)) return { skip: "기준 파일이 바뀜 — 다시 실행 필요" };
  const s = structuredClone(base);
  const replace = new Set(pw.replace || []);
  const newNos = new Set(pw.eps.map((e) => e.no));
  if (newNos.size !== pw.eps.length) return { skip: "패치에 같은 회차가 두 번 있음" };
  for (const e of s.eps) if (newNos.has(e.no) && !replace.has(e.no)) return { skip: `${e.no}번이 이미 있는데 바꿀 목록에 없음` };
  for (const no of replace) if (!newNos.has(no)) return { skip: `바꿀 ${no}번의 새 값이 없음` };
  const old = s.eps.filter((e) => replace.has(e.no));
  if (old.some((o) => o.k)) return { skip: "바꿀 회차에 급증·급감 표시가 있음(10월 꼬리가 아님)" };
  for (const id of Object.keys(pw.themeDelta || {})) if (!s.themes[tix(id)]) return { skip: `없는 묶음 ${id}` };
  // 다시 재기는 지금 임시인 회차에만(확정된 회차·이번에 바꾸거나 넣는 회차는 안 됨) — 고치기 전에 전부 확인
  const rs = pw.rescore || [], rsNos = new Set(rs.map((r) => r.no));
  if (rsNos.size !== rs.length) return { skip: "다시 재기에 같은 회차가 두 번 있음" };
  for (const r of rs) {
    const e = s.eps.find((x) => x.no === r.no);
    if (!e || !e.prov || newNos.has(r.no)) return { skip: `다시 잴 ${r.no}번이 임시 회차가 아님` };
  }

  // ① 바꾸는 회차의 예전 몫 빼기
  const keptLabels = new Set(s.eps.filter((e) => !replace.has(e.no)).map((e) => e.l));
  const dropLabel = (list, label, c) => {   // 상위 회차 목록 e 에서 이 회차 이름 빼기(같은 이름의 다른 회차가 남아 있으면 아는 만큼만 뺌)
    const i = (list || []).findIndex(([l]) => l === label);
    if (i < 0) return;
    if (!keptLabels.has(label)) { list.splice(i, 1); return; }
    if (c) list[i][1] -= c;
    if (list[i][1] <= 0) list.splice(i, 1);
  };
  for (const o of old) {
    const pk = o.pk || [o.n || 0, 0];   // 10월 꼬리는 튄 회차가 아니라 전부 '베스트'로 뽑은 댓글
    s.n.best -= pk[0]; s.n.early -= pk[1]; s.n.ops -= (o.tn && o.tn.miss) || 0;
    const tc = new Map((o.ta || o.t || []).map(([i, c, lk]) => [i, [c, lk]]));
    s.themes.forEach((t, i) => {
      const x = tc.get(i);
      if (x) { t.lk -= x[1] != null ? x[1] : Math.round(t.n ? (t.lk * x[0]) / t.n : 0); t.n -= x[0]; }
      dropLabel(t.e, o.l, x && x[0]);
    });
    KINDS.forEach((k, j) => {
      const d = s.dislike.find((x) => x.k === k); if (!d) return;
      const c = (o.dk || [])[j] || 0;
      if (c) { d.lk -= o.dkl ? o.dkl[j] : Math.round(d.n ? (d.lk * c) / d.n : 0); d.n -= c; }
      dropLabel(d.e, o.l, c);
    });
  }
  for (const t of [...s.themes, ...s.dislike]) { t.n = Math.max(0, t.n); t.lk = Math.max(0, t.lk); }
  for (const k of ["best", "early", "ops"]) s.n[k] = Math.max(0, s.n[k]);
  s.eps = s.eps.filter((e) => !replace.has(e.no));

  // ② 새 값 넣기
  for (const e of pw.eps) {
    const o = { ...e };
    if (o.ta) o.ta = o.ta.map(([id, n, lk]) => [tix(id), n, lk]);
    if (o.t) o.t = o.t.map(([id, n]) => [tix(id), n]);
    s.eps.push(o);
  }
  const nd = pw.nDelta || {};
  s.n.best += nd.best || 0; s.n.early += nd.early || 0; s.n.ops += nd.ops || 0;
  s.n.total = s.n.best + s.n.early;
  for (const [id, d] of Object.entries(pw.themeDelta || {})) { const t = s.themes[tix(id)]; t.n += d.n; t.lk += d.lk; t.e = mergeE(t.e, d.e); }
  for (const [k, d] of Object.entries(pw.dislikeDelta || {})) { const x = s.dislike.find((y) => y.k === k); if (!x) continue; x.n += d.n; x.lk += d.lk; x.e = mergeE(x.e, d.e); }
  for (const { no, ext } of pw.extAppend || []) { const e = s.eps.find((x) => x.no === no); if (e && !(e.ext || []).includes(ext)) e.ext = [...(e.ext || []), ext]; }
  for (const r of rs) {   // 칸이 있으면 그 값으로(null·빈 목록 = 지움), prov 0 = 확정
    const e = s.eps.find((x) => x.no === r.no);
    if (r.x == null) delete e.x; else e.x = r.x;
    for (const k of ["dr", "ext", "f", "k"]) if (k in r) { if (r[k] == null || (Array.isArray(r[k]) && !r[k].length)) delete e[k]; else e[k] = r[k]; }
    if (r.prov) e.prov = 1; else delete e.prov;
  }

  // ③ 묶음 다시 줄 세우기(export_site 처럼 개수 많은 순, 0개는 뺌) → 모든 회차의 묶음 번호 맞추기
  const order = s.themes.map((t, i) => ({ t, i })).filter((x) => x.t.n > 0).sort((a, b) => b.t.n - a.t.n);
  const perm = new Map(order.map((x, j) => [x.i, j]));
  // 순서가 그대로면(다시 재기만 한 패치 등) 예전 회차의 t 를 건드리지 않음
  const moved = order.length !== s.themes.length || order.some((x, j) => x.i !== j);
  s.themes = order.map((x) => x.t);
  const top3 = (a) => a.sort((x, y) => y[1] - x[1] || x[0] - y[0]).slice(0, 3);
  if (moved) for (const e of s.eps) {
    if (e.ta) {
      e.ta = e.ta.filter(([i]) => perm.has(i)).map(([i, n, lk]) => [perm.get(i), n, lk]).sort((a, b) => a[0] - b[0]);
      e.t = top3(e.ta.map(([i, n]) => [i, n]));   // 새 회차는 전 묶음 개수가 있어 상위 3개를 새 순서로 다시 고름
    } else if (e.t) e.t = top3(e.t.filter(([i]) => perm.has(i)).map(([i, n]) => [perm.get(i), n]));
  }

  // ④ 정리
  s.eps.sort((a, b) => a.no - b.no);
  s.updated = day;
  const u = s.upd || {};
  const agg = sumAgg(u.agg, pw.agg, day);
  if (agg) for (const o of old) if (o.u && o.ac) for (const k of Object.keys(agg.act)) agg.act[k] = Math.max(0, agg.act[k] - (o.ac[k] || 0));
  s.upd = { mode: (pw.run && pw.run.mode) || u.mode, pending: pw.pendingNext || [], runs: [...(u.runs || []), pw.run], agg };

  // ⑤ 작품·독자 분석을 다시 썼으면: 특색(identity)은 작품 단위라 두고 나머지는 교체. 자세히(deep)는 순서로 짝지어서 버림 → deep_dive 다시
  let refreshed = false, hadDeep = false;
  if (pw.analysis) {
    const A0 = s.analysis || {};
    hadDeep = JSON.stringify(A0).includes('"deep"');
    const A = structuredClone(pw.analysis);
    delete A.identity;
    for (const p of [...(A.strengths || []), ...(A.weaknesses || [])]) delete p.deep;
    if (A.readers) delete A.readers.deep;
    if (A0.identity) A.identity = A0.identity;
    s.analysis = A;
    refreshed = true;
  }
  return { site: s, refreshed, hadDeep };
}

// 목록(index.json)은 폴더의 작품 파일 전부로 다시 만든다 (export_site.mjs 59-68 그대로, 날짜만 받음)
export function rebuildIndex(dir, day) {
  const index = { updated: day, works: {} };
  for (const f of readdirSync(dir).filter((f) => /^\d+\.json$/.test(f))) {
    const o = JSON.parse(readFileSync(join(dir, f), "utf8"));
    index.works[o.id] = { t: o.title, u: o.updated, n: o.n.total, eps: o.eps.length,
      like: o.themes.filter((t) => t.b === "like").slice(0, 2).map((t) => t.l),
      dk: o.dislike.map((x) => x.n), sp: o.eps.filter((e) => e.k === "급증").length, dr: o.eps.filter((e) => e.k === "급감 직전").length,
      sum: (o.analysis && o.analysis.summary) || "" };
  }
  writeFileSync(join(dir, "index.json"), JSON.stringify(index));
  return index;
}
