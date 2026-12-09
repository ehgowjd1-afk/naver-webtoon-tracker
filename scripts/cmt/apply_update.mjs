/* cmt_update 결과(cmt_out/update.json — 댓글 원문·번호 없음) → 사이트 파일 docs/data/cmt/{id}.json 에 합치고 목록(index.json)을 다시 만든다
 * 워크플로가 최신 main(git reset --hard origin/main) 위에서 돌린다. 그 사이 다른 줄(lane)이 같은 작품 파일을 바꿨으면(기준 지문이 다르면) 그 작품은 건너뜀.
 *   node scripts/cmt/apply_update.mjs [cmt_out/update.json] [docs/data/cmt] [--allow-mock]
 * 가짜 답(mock) 결과는 --allow-mock 이고 대상 폴더가 docs/ 밖일 때만(시험용) — 사이트에 가짜 숫자가 올라가지 않게.
 */
import { readFileSync, writeFileSync, existsSync, realpathSync } from "node:fs";
import { join, resolve, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { mergeSite, rebuildIndex } from "./site_merge.mjs";

const flags = new Set(process.argv.slice(2).filter((a) => a.startsWith("--")));
for (const f of flags) if (f !== "--allow-mock") { console.error("모르는 옵션: " + f); process.exit(1); }
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const SRC = args[0] || "cmt_out/update.json", DIR = args[1] || "docs/data/cmt";
if (!existsSync(SRC)) { console.log("추가분 결과 없음 — 반영할 것 없음"); process.exit(0); }
const U = JSON.parse(readFileSync(SRC, "utf8"));
if (U.kind !== "cmt-update" || U.version !== 1) { console.error("cmt_update 결과 파일이 아님"); process.exit(1); }
if (!existsSync(DIR)) { console.error("사이트 폴더 없음: " + DIR); process.exit(1); }

// 대상 폴더가 저장소 docs/ 안인지(대소문자·링크 무시하고 실제 경로로). 저장소 위치는 이 파일 기준이라 다른 폴더에서 실행해도 막힘
const inside = (dir, root) => { const r = relative(root.toLowerCase(), dir.toLowerCase()); return r === "" || (!r.startsWith("..") && !isAbsolute(r)); };
const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
const DOCS = fileURLToPath(new URL("../../docs", import.meta.url));
const inDocs = [DOCS, "docs"].some((d) => inside(real(DIR), real(d)));
if (U.mock) {
  if (!flags.has("--allow-mock")) { console.log("가짜 답 모드 결과는 사이트에 올리지 않음"); process.exit(0); }
  if (inDocs) { console.error("가짜 답 결과는 docs/ 안에 반영할 수 없음(--allow-mock 은 시험 폴더 전용)"); process.exit(1); }
}
// 공개 저장소 — 원문(text)·댓글 번호(cid)가 섞여 있으면 아무것도 쓰지 않음
const leak = (o) => Array.isArray(o) ? o.some(leak) : (o && typeof o === "object") ? Object.entries(o).some(([k, v]) => k === "text" || k === "cid" || leak(v)) : false;
if (leak(U.works || [])) { console.error("결과에 댓글 원문·번호 칸이 있어 반영하지 않음"); process.exit(1); }
const day = String(U.day || "");
if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) { console.error("결과 날짜가 이상함: " + day); process.exit(1); }

// 전부 메모리에서 먼저 합치고(한 작품이 깨져 있으면 그 작품만 건너뜀) 그다음 한꺼번에 쓴다 — 중간에 죽어 일부만 쓰이고 목록이 옛것으로 남지 않게
const ready = [], skipped = [], needDeep = [], seen = new Set();
for (const pw of U.works || []) {
  const id = String(pw.id || "");
  if (!/^\d{3,9}$/.test(id)) { skipped.push(`${id}(번호 이상)`); continue; }
  if (seen.has(id)) { skipped.push(`${pw.title || id}(같은 작품 패치가 또 있음)`); continue; }
  seen.add(id);
  const f = join(DIR, `${id}.json`);
  if (!existsSync(f)) { skipped.push(`${pw.title || id}(사이트 파일 없음)`); continue; }
  let r;
  try { r = mergeSite(JSON.parse(readFileSync(f, "utf8")), pw, day); }
  catch (e) { skipped.push(`${pw.title || id}(합치다 오류: ${e.message})`); continue; }
  if (r.skip) { skipped.push(`${pw.title || id}(${r.skip})`); continue; }
  ready.push({ id, f, pw, r });
}
for (const { id, f, pw, r } of ready) {
  writeFileSync(f, JSON.stringify(r.site));
  if (r.refreshed && r.hadDeep) needDeep.push(id);
  console.log(`  ${pw.title || id}: 회차 ${pw.eps.length}개 반영(바꿈 ${(pw.replace || []).length})${(pw.rescore || []).length ? ` · 임시 회차 다시 잼 ${pw.rescore.length}(확정 ${pw.rescore.filter((x) => !x.prov).length})` : ""}${r.refreshed ? " · 작품·독자 분석 새로" : ""}`);
}
const wrote = ready.length;
if (wrote) rebuildIndex(DIR, day);
console.log(`추가분 ${wrote}작품 반영 → ${DIR}${wrote ? " (목록 다시 만듦)" : ""}`);
if (skipped.length) console.log("건너뜀: " + skipped.join(", "));
if (needDeep.length) console.log("deep_dive 다시 필요(작품·독자 분석이 바뀌어 '자세히'를 지움): " + needDeep.join(","));
