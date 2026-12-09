/* 시험용 가짜 네트워크 — naver_cmt.mjs 와 같은 이름의 함수, 자료는 CMT_FIXTURE(JSON). 네이버에 요청하지 않는다.
 * cmt_update 가 CMT_MOCK=1 CMT_FIXTURE=… 일 때만 이걸 쓴다(가짜 자료로 돈을 쓰지 않게 CMT_MOCK 없이는 거부).
 * 댓글 본문 = fixture.json 의 지어낸 문장 + 댓글마다 다른 20자 넘는 토큰(결과에 원문이 새는지 검사하려고). 실제 댓글이 아님.
 * 자료 모양: { today, phrases[], works: { id: { info, adult, list:[{no,label,date,preview,paid}], counts:{s,c[]}, labels:{no:이름}, err404:[no], empty:[no], list403 } } }
 *   paid = 공개 목록에 있는 유료 회차(완결 뒤 유료화 — 미리보기 아님), empty = 공감순이 빈 목록으로 옴(가려짐 등), list403 = 성인작이 아닌데 회차 목록이 403(막힘)
 * CMT_FIXTURE_BLOCK_AT=n 이면 요청 n번째부터 NaverBlocked(네이버가 막았을 때 시험).
 */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

export const GAP_MS = 0;
export class NaverBlocked extends Error {}
export const cut = (s, n) => Array.from(String(s ?? "")).slice(0, n).join("");
export let requests = 0;
class HttpError extends Error { constructor(status, what) { super(`${status} ${what}`); this.status = status; } }

const FX = process.env.CMT_FIXTURE ? JSON.parse(readFileSync(process.env.CMT_FIXTURE, "utf8")) : { works: {} };
export const TODAY = FX.today || "";
const BLOCK_AT = Number(process.env.CMT_FIXTURE_BLOCK_AT || 0);
const hit = () => { requests++; if (BLOCK_AT && requests >= BLOCK_AT) throw new NaverBlocked("(시험) 네이버가 막은 것으로 침"); };
const W = (id) => { const w = FX.works[String(id)]; if (!w) throw new HttpError(404, `작품 ${id}`); return w; };
export const countOf = (w, no) => { const c = w.counts || { s: 1, c: [] }; return no >= c.s && no < c.s + c.c.length ? c.c[no - c.s] || 0 : 0; };

// 회차 하나의 댓글(번호 1~, 최대 600개) — 같은 (작품, 회차, 번호)면 늘 같은 본문·좋아요
export function genComments(fx, id, no, count) {
  const out = [], ph = fx.phrases || ["시험 문장"];
  for (let cid = 1; cid <= Math.min(count, 600); cid++) {
    const h = createHash("sha256").update(`${id}/${no}/${cid}`).digest("hex");
    out.push({ cid, text: `${ph[parseInt(h.slice(6, 10), 16) % ph.length]} TKN${id}x${no}x${cid}x${h.slice(10, 18)}`, like: parseInt(h.slice(0, 6), 16) % 500,
      at: new Date(Date.parse("2026-11-01T00:00:00Z") + cid * 60e3).toISOString() });
  }
  return out;
}

export function workInfo(id) {
  const w = FX.works[String(id)] || {}, i = w.info || {};
  return { title: i.title || String(id), author: "", genre: i.genre || "", keywords: i.keywords || [], desc: i.desc || "", novel: !!i.novel, adult: !!w.adult };
}

// naver_cmt.fetchSeriesFrom 처럼: 최신순 20개씩 읽다가 fromNo 이하가 나오면 멈춤 + 미리보기
export async function fetchSeriesFrom(id, fromNo) {
  hit();
  const w = W(id);
  if (w.adult || w.list403) return { adult: true, episodes: [] };
  const pub = (w.list || []).filter((e) => !e.preview).sort((a, b) => b.no - a.no), eps = [];
  for (let p = 0; p * 20 < pub.length; p++) {
    if (p) hit();
    const page = pub.slice(p * 20, p * 20 + 20);
    eps.push(...page);
    if (Math.min(...page.map((e) => e.no)) <= fromNo) break;
  }
  eps.push(...(w.list || []).filter((e) => e.preview));
  const seen = new Set();
  return { adult: false, episodes: eps.filter((e) => !seen.has(e.no) && seen.add(e.no)).map((e) => ({ no: e.no, label: e.label || "", date: e.date || "", preview: !!e.preview, paid: !!e.paid })).sort((a, b) => a.no - b.no) };
}

export async function fetchCounts(id, nos, probe = false) {
  const w = W(id), out = {};
  for (let i = 0; i < nos.length; i += 50) {
    hit();
    let any = false;
    for (const no of nos.slice(i, i + 50)) { out[no] = countOf(w, no); if (out[no] > 0) any = true; }
    if (probe && !any) break;
  }
  return out;
}

const labelOf = (w, no) => (w.labels && w.labels[no]) || ((w.list || []).find((e) => e.no === no) || {}).label || `${no}화`;
export async function fetchPopular(id, no, n) {
  hit();
  const w = W(id);
  if ((w.err404 || []).includes(no)) throw new HttpError(404, `${id} ${no}번`);
  const cs = (w.empty || []).includes(no) ? [] : genComments(FX, id, no, countOf(w, no)).sort((a, b) => b.like - a.like || a.cid - b.cid);
  return { label: cs.length ? labelOf(w, no) : "", comments: cs.slice(0, n).map((c) => ({ ...c, best: true })), total: countOf(w, no) };
}

export async function fetchEarly(id, no, n) {
  hit();
  const w = W(id);
  if ((w.err404 || []).includes(no)) throw new HttpError(404, `${id} ${no}번`);
  const cs = genComments(FX, id, no, countOf(w, no)).slice(0, n).map((c) => ({ ...c, best: false }));
  return { comments: cs, firstAt: cs.length ? cs[0].at : "" };
}
