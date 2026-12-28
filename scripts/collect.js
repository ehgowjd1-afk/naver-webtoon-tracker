"use strict";
/* 자동 수집: 웹툰 요일별·장르(앱/웹 각각) + 시리즈 웹툰·웹소설(일/주/월).
   공개 API/페이지만 사용. 앱 「이번 주 웹툰 랭킹」(전체/여성/남성)은 앱 전용이라 수동. */
const fs = require("fs");
const path = require("path");
const OUT = path.join(__dirname, "..", "docs", "data");
const UA_PC = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const UA_M = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

const WEEKDAYS = ["mon","tue","wed","thu","fri","sat","sun","dailyPlus"];
const GENRES = ["HISTORICAL","FANTASY","ACTION","DRAMA","PURE","SENSIBILITY","DAILY","COMIC","THRILL","SPORTS"];
const PERIODS = ["DAILY","WEEKLY","MONTHLY"];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const idL = {};    // titleId -> [name, thumb, author]
const nameL = {};  // name -> titleId
const stars = {};  // titleId -> starScore

async function getJSON(url, ref){ const r = await fetch(url, { headers:{ "User-Agent":UA_PC, "Referer":ref||"https://comic.naver.com/" } }); if(!r.ok) throw new Error(url+" "+r.status); return r.json(); }
async function getText(url, ua, ref){ const r = await fetch(url, { headers:{ "User-Agent":ua, "Referer":ref } }); if(!r.ok) throw new Error(url+" "+r.status); return r.text(); }

/* 웹(comic.naver API): titleList → {r,t,a,b,id,th}, populate lookups */
function mapWeb(list){
  return list.map((t,i)=>{
    const b=[]; if(t.new)b.push("신작"); if(t.rest)b.push("휴재");
    const th=t.thumbnailUrl||"";
    if(t.titleId && !idL[t.titleId]) idL[t.titleId]=[t.titleName, th, t.author||""];
    if(t.titleName && !nameL[t.titleName]) nameL[t.titleName]=t.titleId;
    if(t.titleId!=null && t.starScore!=null) stars[t.titleId]=Math.round(t.starScore*100)/100;
    return { r:i+1, t:t.titleName, a:t.author||"", b, id:t.titleId, th };
  });
}
async function webWeekday(){ const o={}; for(const w of WEEKDAYS){ const d=await getJSON(`https://comic.naver.com/api/webtoon/titlelist/weekday?week=${w}&order=user`,"https://comic.naver.com/webtoon/weekday"); o[w]=mapWeb(d.titleList||[]); await sleep(120);} return o; }
async function webGenre(){ const o={}; for(const g of GENRES){ try{ const d=await getJSON(`https://comic.naver.com/api/webtoon/titlelist/genre?genre=${g}&order=user`,"https://comic.naver.com/webtoon?tab=genre"); o[g]=mapWeb(d.titleList||[]);}catch(e){o[g]=[];console.error("webGenre",g,e.message);} await sleep(120);} return o; }

/* 앱 랭킹은 id만 줌 → 이름·썸네일·작가는 PC 목록(idL)에서 가져오는데, 완결작 등 PC 연재/장르 목록에 없는 작품은 비어서 사이트에 '#titleId'로 보였음.
   빠진 id만 info API(로그아웃, 성인작도 열림)로 채움 → lookup.json·상세(collectDetails)까지 같이 생김 */
async function fillMissingTitles(lists){
  const miss = [...new Set(lists.flat().map(r => r && r.id).filter(id => id != null && !idL[id]))];
  let got = 0;
  for(let i=0;i<miss.length;i+=4){
    await Promise.all(miss.slice(i,i+4).map(async id=>{ try{
      const d = await getJSON(`https://comic.naver.com/api/article/list/info?titleId=${id}`, `https://comic.naver.com/webtoon/list?titleId=${id}`);
      if(!d || !d.titleName) return;
      idL[id] = [d.titleName, d.thumbnailUrl||"", (d.communityArtists||[]).map(a=>a.name).filter(Boolean).join(" / ")];
      if(!nameL[d.titleName]) nameL[d.titleName] = Number(id);
      got++;
    }catch(e){} }));
    await sleep(80);
  }
  console.log("앱 랭킹 전용 작품(완결작 등) 이름 보충:", got, "/", miss.length);
}
/* 앱 장르 주간(폰·검색 위젯) 행은 id만 있고 표지는 lookup에서 가져오는데, lookup은 매일 PC 연재·장르 목록으로 새로 만들어
   목록에서 빠진 완결작(예: 내 남편의 정부에게)은 사이트에서 표지 없이(🎬) 보였음(2026-11-11).
   지난 lookup에 있던 건 이어 쓰고, 없을 때만 info API(로그아웃)로 2초 간격 채움 → 첫날만 요청, 다음 날부턴 이어 쓰기 */
async function keepAppRankTitles(out, idMap, nameMap){
  const ids = new Set(), dir = path.join(out, "app_genre");
  try{
    const idx = JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8"));
    for(const wk of idx.weeks||[]){ try{ const f = JSON.parse(fs.readFileSync(path.join(dir, `${wk}.json`), "utf8")); for(const c in f.charts||{}) for(const r of f.charts[c]||[]) if(r && r.id!=null && !r.th) ids.add(String(r.id)); }catch(e){} }
  }catch(e){}
  let prev = {}; try{ const p = JSON.parse(fs.readFileSync(path.join(out, "lookup.json"), "utf8")); prev = Object.assign({}, p.keep || {}, p.id || {}); }catch(e){}
  let kept = 0, got = 0; const need = [];
  for(const id of ids){
    if(idMap[id] && idMap[id][1]) continue;
    const p = prev[id];
    if(p && p[0] && p[1]){ idMap[id] = p; if(!nameMap[p[0]]) nameMap[p[0]] = Number(id); kept++; }
    else need.push(id);
  }
  for(const id of need){
    try{
      const d = await getJSON(`https://comic.naver.com/api/article/list/info?titleId=${id}`, `https://comic.naver.com/webtoon/list?titleId=${id}`);
      if(d && d.titleName && d.thumbnailUrl){ idMap[id] = [d.titleName, d.thumbnailUrl, (d.communityArtists||[]).map(a=>a.name).filter(Boolean).join(" / ")]; if(!nameMap[d.titleName]) nameMap[d.titleName] = Number(id); got++; }
    }catch(e){}
    await sleep(2000);
  }
  return { ids: ids.size, kept, got, miss: need.length - got };
}

/* 앱(m.comic HTML): nclk_v2(event,'lst.list','id','rank') → {r,id} (제목 등은 프론트에서 lookup) */
function parseMobile(html, startMarker){
  const s = startMarker ? html.slice(Math.max(0, html.indexOf(startMarker))) : html;
  const seen = new Set(), out = [];
  for (const m of s.matchAll(/nclk_v2\(event,\s*'lst\.list',\s*'(\d+)',\s*'(\d+)'\)/g)){
    const id = Number(m[1]), r = Number(m[2]);
    if (seen.has(id)) continue; seen.add(id);
    out.push({ r, id });
  }
  return out.sort((a,b)=>a.r-b.r);
}
async function appWeekday(){ const o={}; for(const w of WEEKDAYS){ try{ const h=await getText(`https://m.comic.naver.com/webtoon/weekday?week=${w}`,UA_M,"https://m.comic.naver.com/webtoon/weekday"); o[w]=parseMobile(h,"section_list_toon"); }catch(e){o[w]=[];console.error("appWeekday",w,e.message);} await sleep(120);} return o; }
async function appGenre(){ const o={}; for(const g of GENRES){ try{ const h=await getText(`https://m.comic.naver.com/webtoon/genre?genre=${g}`,UA_M,"https://m.comic.naver.com/webtoon/genre"); o[g]=parseMobile(h,"lst_genre"); }catch(e){o[g]=[];console.error("appGenre",g,e.message);} await sleep(120);} return o; }

/* 시리즈 카테고리(장르) 코드→이름. 웹툰/웹소설 목록 다름 */
const SERIES_CATS = {
  comic: [["ALL","전체장르"],["90","소년"],["99","순정"],["93","드라마"],["88","무협"],["107","BL"]],
  novel: [["ALL","전체장르"],["201","로맨스"],["202","판타지"],["203","미스터리"],["205","라이트노벨"],["206","무협"],["207","로판"],["208","현판"],["209","BL"]]
};
function seriesBadges(it){ // 완결/무료 뱃지 (신규 상승/하락은 별도)
  const b=[]; const info=(it.match(/info comic_wt"[\s\S]*?<\/p>/)||[""])[0]||it;
  if(/완결/.test(info) && !/미완결/.test(info)) b.push("완결");
  const free=(it.match(/free_info[\s\S]*?<span>\s*([^<]*?무료)\s*<\/span>/)||it.match(/(\d+[화권]\s*무료)/)||[])[1];
  if(free) b.push(free.trim());
  return b;
}
/* PC 웹(series.naver HTML): {r,t,a,m,id,th,b} */
function parseSeries(html, kind, baseRank){
  const items = html.split(/<li>/).filter(x => new RegExp(kind+"\\/detail\\.series\\?productNo=").test(x) && /<em class="no/.test(x));
  const out = [];
  items.forEach((it,i)=>{
    const idM = it.match(/productNo=(\d+)"\s+class="pic/);
    const tM = it.match(/class="pic[^"]*"[\s\S]*?alt="([^"]*)"/);
    const thM = it.match(/class="pic[^"]*"[\s\S]*?<img\s+src="([^"]+)"/);
    const au = [...it.matchAll(/<span class="author">([^<]+)<\/span>/g)].map(m=>m[1].trim());
    let m=0; const mv=it.match(/comic_ico (up|down)[^>]*>[^<]*<\/em><em class="comic_no">(\d+)/); if(mv) m=mv[1]==="up"?Number(mv[2]):-Number(mv[2]);
    const b=seriesBadges(it); if(/comic_ico new/.test(it)) b.unshift("신규");
    if(idM&&tM) out.push({ r:baseRank+i+1, t:tM[1].trim(), a:au.join(" / "), m, id:Number(idM[1]), th:thM?thM[1]:"", b });
  });
  return out;
}
/* 모바일 웹(m.series HTML): {r,t,a,m,id,th,b} — 순위 PC와 다름 */
function parseSeriesMobile(html, kind, baseRank){
  const items = html.split(/<li class="lst">/).filter(x => new RegExp(kind+"\\/detail\\.series\\?productNo=").test(x) && /top_num/.test(x));
  const out=[];
  items.forEach((it,i)=>{
    const idM = it.match(/detail\.series\?productNo=(\d+)/);
    const tM = it.match(/class="tit comic_tit">\s*([^<]+?)\s*</) || it.match(/alt="([^"]*)"/);
    const thM = it.match(/comic_top_bok[\s\S]*?<img\s+src="([^"]+)"/);
    const au = [...it.matchAll(/<span class="author">([^<]+)<\/span>/g)].map(m=>m[1].trim());
    let m=0; const mv=it.match(/comic_ico (up|down)"[^>]*>[^<]*<\/em>\s*<em class="comic_no">(\d+)/); if(mv) m=mv[1]==="up"?+mv[2]:-(+mv[2]);
    const uds=(it.match(/top_uds"[\s\S]*?<\/span>/)||[""])[0];
    const b=seriesBadges(it); if(/comic_ico new/.test(uds)) b.unshift("신규");
    if(idM&&tM) out.push({ r:baseRank+i+1, t:tM[1].trim(), a:au.join(" / "), m, id:Number(idM[1]), th:thM?thM[1]:"", b });
  });
  return out;
}
/* 통합: 웹툰/웹소설 × 웹/모바일 × 카테고리 × 일/주/월 */
async function seriesAll(kind){
  const out = { web:{}, mobile:{} };
  for(const [code,name] of SERIES_CATS[kind]){
    out.web[name]={}; out.mobile[name]={};
    for(const p of PERIODS){
      let wall=[];
      for(let page=1;page<=5;page++){ try{ const h=await getText(`https://series.naver.com/${kind}/top100List.series?rankingTypeCode=${p}&categoryCode=${code}&page=${page}`,UA_PC,"https://series.naver.com/"); const rows=parseSeries(h,kind,wall.length); if(!rows.length)break; wall=wall.concat(rows);}catch(e){console.error("series web",kind,name,p,page,e.message);break;} await sleep(130); }
      out.web[name][p]=wall.slice(0,100);
      let mall=[];
      for(let page=1;page<=6;page++){ try{ const h=await getText(`https://m.series.naver.com/${kind}/top100List.series?rankingTypeCode=${p}&categoryCode=${code}&page=${page}`,UA_M,"https://m.series.naver.com/"); const rows=parseSeriesMobile(h,kind,mall.length); if(!rows.length)break; mall=mall.concat(rows);}catch(e){console.error("series mobile",kind,name,p,page,e.message);break;} await sleep(130); }
      out.mobile[name][p]=mall.slice(0,100);
    }
  }
  return out;
}

/* 시리즈 프로모션(무료·이벤트): 오늘부터무료/타임딜/매일무료 — m.series 큐레이션 목록 */
function parsePromo(html, kind){
  const items = html.split(/<li class="lst">/).filter(x => new RegExp(kind+"\\/detail\\.series\\?productNo=").test(x));
  const out=[];
  items.forEach((it,i)=>{
    const idM = it.match(/detail\.series\?productNo=(\d+)/);
    let t=""; const tb=it.match(/<h5 class="tit">([\s\S]*?)<\/h5>/); if(tb) t=tb[1].replace(/<span class="u_hc">[\s\S]*?<\/span>/g,"").replace(/<[^>]+>/g,"").replace(/&nbsp;/g," ").replace(/\s+/g," ").trim();
    if(!t){ const al=it.match(/alt="([^"]*)"/); t=al?al[1].trim():""; }
    const thM = it.match(/thmb_list_img[\s\S]*?<img[^>]*\ssrc="([^"]+)"/);
    const au = [...it.matchAll(/<span class="author">([^<]+)<\/span>/g)].map(m=>m[1].trim()).join(" / ");
    const catM = it.match(/info_writer">\s*([^<|&]+?)\s*(?:&nbsp;|\||<)/);
    const remain = (it.match(/date_remain">\s*([^<]+?)\s*</)||[])[1] || "";
    const free = (it.match(/free_info[\s\S]*?<span>\s*([^<]*?무료)\s*<\/span>/)||[])[1] || "";
    const b=[]; if(/<span class="new2">/.test(it))b.push("신규"); if(/adult2/.test(it))b.push("19금"); if(/ico_onlyfree/.test(it))b.push("매일무료"); if(/ico_edition/.test(it))b.push("에디션"); if(/완결/.test(it)&&!/미완결/.test(it))b.push("완결"); if(free)b.push(free.trim()); if(remain)b.push(remain.trim());
    if(idM&&t) out.push({ r:i+1, t, a:au, cat:catM?catM[1].trim():"", th:thM?thM[1]:"", id:Number(idM[1]), m:0, b });
  });
  return out;
}
async function collectPromo(){
  const TYPES=[["freeFromToday","freeFromTodayList"],["timeDeal","timeDealList"],["hourlyFree","hourlyFreeList"]];
  const out={};
  for(const kind of ["comic","novel"]){
    out[kind]={};
    for(const [key,page] of TYPES){
      try{ const h=await getText(`https://m.series.naver.com/${kind}/${page}.series`,UA_M,"https://m.series.naver.com/"); out[kind][key]=parsePromo(h,kind); }
      catch(e){ out[kind][key]=[]; console.error("promo",kind,key,e.message); }
      await sleep(120);
    }
  }
  return out;
}

/* 시리즈 작품 상세: detail.series의 og:description(회차·장르·키워드·줄거리) + 본문(다운수·평점·댓글수) */
function parseSeriesDetail(html){
  const ogm = html.match(/<meta property="og:description" content="([^"]*)"/);
  const desc = (ogm ? ogm[1] : "").replace(/&#034;/g,'"').replace(/&quot;/g,'"').replace(/&amp;/g,"&").replace(/&#039;/g,"'");
  const parts = desc.split(/줄거리\s*:/);
  const meta = parts[0] || "", syn = (parts[1] || "").trim();
  const epm = meta.match(/(\d+)\s*화\s*(연재중|완결)?/);
  const ep = epm ? Number(epm[1]) : 0, status = epm && epm[2] ? epm[2] : "";
  const tags = [...meta.matchAll(/#([^\s,#]+)/g)].map(m => m[1]);   // [SERVICE, 장르, kw...]
  const g = tags[1] || "", k = tags.slice(2);
  const dl = (html.match(/btn_download"><span>([^<]+)</) || [])[1] || "";
  const star = (html.match(/score_area[\s\S]*?<em>([^<]+)</) || [])[1] || "";
  const cmt = (html.match(/commentCount">([^<]+)</) || [])[1] || "";
  return { g, k, dl, star, cmt, ep, status, syn };
}
/* 시리즈 회차별 대여/소장 쿠키 → 대표 단가 등급. volumeList.series(JSON) 사용.
   최신화(DESC)는 대여 미개방(lendPassCount=0)일 수 있어 → 대여·소장 둘 다 있는 회차의 최빈값을 대표로.
   그런 회차가 없으면 소장 최빈값에서 대여=소장−2 추정(관측된 표준등급: 3/5, 2/4). 성인작은 로그아웃 차단(JSON 아님)이라 null → CDP에서 수집. */
function _mode(arr, key){ const c={}; arr.forEach(v=>{ const k=key(v); c[k]=(c[k]||0)+1; }); return Object.entries(c).sort((a,b)=>b[1]-a[1])[0][0]; }
async function fetchVolumePrice(pn, kind){
  try{
    const b = await getText(`https://series.naver.com/${kind}/volumeList.series?productNo=${pn}&sortOrder=DESC&totalCount=30`, UA_PC, "https://series.naver.com/");
    const j = JSON.parse(b); const vols = j.resultData||[];
    const paid = vols.filter(v=>v.lendPassCount>0 && v.buyPassCount>0);
    if(paid.length){ const [rent,own] = _mode(paid, v=>v.lendPassCount+"/"+v.buyPassCount).split("/").map(Number); return {rent, own}; }
    const buyOnly = vols.filter(v=>v.buyPassCount>0);
    if(buyOnly.length){ const own = Number(_mode(buyOnly, v=>String(v.buyPassCount))); return {rent:Math.max(0, own-2), own}; }
    return null;
  }catch(e){ return null; }
}
/* 판매중지 상품: 상세 주소가 /error/stopSale.series로 넘어감(로그인 불필요, 성인작도 같음 — 2026-10-30 확인). 회차 목록이 비어 단가를 못 읽고 다운수도 안 나옴.
   찾으면 series_details에 stop(확인일)을 남겨 단가·다운수 재시도에서 뺌. 판매 재개 대비 30일마다 다시 확인, 그 뒤 다운수를 다시 긁으면(at이 더 새로우면) 해제 */
async function isStopSale(pn, kind){
  try{ const r = await fetch(`https://series.naver.com/${kind||"comic"}/detail.series?productNo=${pn}`, { redirect:"manual", headers:{ "User-Agent":UA_PC, "Referer":"https://series.naver.com/" } }); return /\/error\/stopSale/.test(r.headers.get("location")||""); }catch(e){ return false; }
}
const STOP_RECHECK_DAYS = 30;
function stopSkip(d){
  if(!d || !d.stop || String(d.at||"") > String(d.stop)) return false;
  return (Date.parse(runDate()) - Date.parse(d.stop)) / 864e5 < STOP_RECHECK_DAYS;
}
/* 코믹 시리즈 단가(대여/소장 쿠키)를 없는 것부터 채움. 가격은 거의 안 변해 1회 수집으로 충분 → own 있으면 스킵. 성인은 제외(CDP). 판매중지는 스킵 */
async function fillVolumePrices(sd, extra, cap){
  cap = cap || 500;
  const adult = new Set(((extra&&extra.adult)||[]).map(String));
  let n=0, got=0, stopped=0;
  for(const pn in sd){
    if(n>=cap) break;
    const d=sd[pn];
    if(!d || d.kind!=="comic" || !d.dl || d.own) continue;
    if(adult.has(String(pn)) || stopSkip(d)) continue;
    n++;
    const p = await fetchVolumePrice(pn, "comic");
    if(p){ d.rent=p.rent; d.own=p.own; got++; }
    else if(await isStopSale(pn, "comic")){ d.stop=runDate(); stopped++; }
    await sleep(250);
  }
  if(stopped) console.log("단가: 판매중지 " + stopped + "개 표시(30일간 스킵)");
  return got;
}
async function collectSeriesDetails(seriesData, existing){
  const det = existing || {};
  const seen = new Set(), order = [];
  for(const kind of ["comic","novel"]) for(const pf of ["web","mobile"]) for(const cat in (seriesData[kind]||{})[pf]||{}) for(const p in seriesData[kind][pf][cat]) for(const it of seriesData[kind][pf][cat][p]){ if(!seen.has(it.id)){ seen.add(it.id); order.push([it.id, kind]); } }
  const rankedN = order.length;
  // ★랭킹 밖 '검색연동' 작품(신작 등)도 매일 갱신 — 랭킹에만 의존하면 랭킹 밖 작품 다운수가 안 바뀌던 사각지대 해소
  let adultSet = new Set();
  try{ const se = JSON.parse(fs.readFileSync(path.join(OUT, "series_extra.json"), "utf8"));
    if(se.map) for(const nm in se.map) for(const e of (se.map[nm]||[])){ if(e && e.pn!=null && !seen.has(e.pn)){ seen.add(e.pn); order.push([e.pn, e.kind||"comic"]); } }
    adultSet = new Set((se.adult||[]).map(String));
  }catch(e){}
  // 매일 전체 재수집(갱신) — 다운수가 새벽 4시(KST)에 바뀌므로. 실패/빈응답이면 기존값 유지.
  const CAP = 4000; let done = 0, refreshed = 0, dlFresh = 0, dlKnown = 0;
  for(const [id, kind] of order){
    if(done >= CAP) break;
    let fresh = false;
    try{ const h = await getText(`https://series.naver.com/${kind}/detail.series?productNo=${id}`, UA_PC, "https://series.naver.com/"); const pd = parseSeriesDetail(h); pd.kind = kind; fresh = !!pd.dl;
      if(pd.dl||pd.g||pd.ep||pd.syn){ det[id] = mergeDetail(det[id], pd, kind); refreshed++; }   // 로그아웃 재수집이 19금/검색작의 기존 dl을 지우지 않도록 병합(빈값이면 기존 유지)
      else if(!det[id]){ det[id] = pd; } }
    catch(e){ /* 기존값 유지 */ }
    if(!adultSet.has(String(id)) && det[id] && det[id].dl){ dlKnown++; if(fresh) dlFresh++; }   // 정상 판정용: 다운수가 있어야 할 비성인 작품 중 이번에 실제로 긁은 수
    done++; await sleep(80);
  }
  collectSeriesDetails.stats = { dlFresh, dlKnown, done, order: order.length };
  console.log("series details:", refreshed, "갱신 / 시도", done, "/ 대상", order.length, "(랭킹", rankedN, "+ 연동", order.length - rankedN, ") / 총", Object.keys(det).length, "/ 다운수 새로 긁음", dlFresh, "/", dlKnown);
  return det;
}

// 검색연동: 시리즈 미연동 웹툰을 '시리즈 통합검색'(로그아웃 공개, 클라우드 가능)으로 찾아 series_extra.map에 연결.
// 랭킹에 없는 신작도 연결 → collectSeriesDetails가 매일 다운수 갱신. map 키=normName(프론트 연동키와 동일).
const _normName  = s => String(s||"").replace(/\s*\[[^\]]*\]\s*$/, "").replace(/\s+/g, "");
// 문장부호는 빼고 비교 — 시리즈 제목에만 「!」가 붙은 무조건 이혼한다(시리즈 「무조건 이혼한다! [독점]」)가 매일 검색만 하고 연결이 안 됐음(2026-12-16). 다른 판본·동명 작품은 pickSeriesHit 회차수 비교가 걸러 줌
const _normMatch = s => { s=String(s||""); let p; do{ p=s; s=s.replace(/\s*[\[(<][^\])>]*[\])>]\s*$/, ""); }while(s!==p); return s.replace(/[\s!?！？.,·:;~～…'"‘’“”]+/g,"").toLowerCase(); };
/* 시리즈 판본 고르기: 같은 이름 코믹이 여러 개(단행본·세트·[웹툰]·[컬러웹툰]·동명 다른 작품)면 회차수가 웹툰 총화와 가장 가까운 것.
   예전엔 이름 같은 첫 결과 → 기생수가 64화 판본, 하울링이 동명 다른 작품(56화)에 연결돼 총회차수·회차당 거래액이 틀렸음.
   회차수가 웹툰 총화의 0.8~1.25배(또는 ±3화) 밖이면 다른 판본으로 보고 연결 안 함(시리즈 없음이 틀린 연결보다 나음). */
const epFits = (sEp, wEp) => !(wEp > 0 && sEp > 0) || Math.abs(sEp - wEp) <= 3 || (sEp >= wEp * 0.8 && sEp <= wEp * 1.25);   // 맞게 연결된 1,090작은 전부 0.95~1.05배(2026-10-09 실측)
const _searchTotal = t => { const m = String(t||"").match(/\(총\s*(\d+)\s*(화|권)/); return { n: m ? +m[1] : 0, vol: m ? m[2] === "권" : /단행본|세트/.test(String(t||"")) }; };
function pickSeriesHit(res, name, wEp){
  const nm = _normMatch(name);
  let hits = res.filter(r => r.kind === "comic" && _normMatch(r.title) === nm).map(r => Object.assign({}, r, { tot: _searchTotal(r.title) }));
  if(hits.some(h => !h.tot.vol)) hits = hits.filter(h => !h.tot.vol);   // 화 단위 판본이 있으면 권(단행본·세트) 제외
  if(!hits.length) return null;
  if(!(wEp > 0)) return hits[0];
  if(hits[0].tot.vol) return null;   // 웹툰은 화 단위로 팔림 — 권 단위(단행본·세트)만 있으면 권수가 우연히 화수와 비슷해도 연결 안 함
  const dist = h => h.tot.n > 0 ? Math.abs(h.tot.n - wEp) : Infinity;
  hits.sort((a, b) => dist(a) - dist(b));
  return epFits(hits[0].tot.n, wEp) ? hits[0] : null;
}
/* 이미 아는 후보(랭킹 + 검색연동) 중 웹툰에 맞는 시리즈 pn. null=후보 없음(다운수 있는 코믹 없음), 0=후보는 있는데 맞는 판본 없음 */
function bestSeriesLink(cands, sd, wEp){
  const ok = cands.filter(c => c.kind === "comic" && sd[c.pn] && sd[c.pn].dl && sd[c.pn].ep);
  if(!ok.length) return null;
  if(!(wEp > 0)) return ok[0].pn;
  const dist = c => Math.abs(Number(sd[c.pn].ep) - wEp);
  const best = ok.slice().sort((a, b) => dist(a) - dist(b))[0];
  return epFits(Number(sd[best.pn].ep), wEp) ? best.pn : 0;
}
const seriesIndex = seriesData => { const idx = {}; for(const kind of ["comic","novel"]) for(const pf of ["web","mobile"]) for(const c in (seriesData[kind]||{})[pf]||{}) for(const p in seriesData[kind][pf][c]) for(const it of seriesData[kind][pf][c][p]){ const n=_normName(it.t); (idx[n]||(idx[n]=[])).push({pn:it.id,kind}); } return idx; };
/* 웹툰 이름(normName) → 고른 시리즈 pn(0=맞는 판본 없음)을 extra.link에 저장 → 프론트 revenueFor가 이걸 씀. 랭킹·연동·다운수가 바뀔 때마다(클라우드·로컬·성인 수집 끝) 다시 계산 */
function refreshSeriesLinks(extra, sd, seriesData, lookupId, details){
  const idx = seriesIndex(seriesData), link = {};
  for(const id in lookupId){ const name = Array.isArray(lookupId[id]) ? lookupId[id][0] : (lookupId[id] && lookupId[id].name); if(!name) continue;
    const key = _normName(name); if(key in link) continue;
    const pn = bestSeriesLink([...(idx[key]||[]), ...((extra.map||{})[key]||[])], sd, ((details||{})[id]||{}).ep || 0);
    if(pn !== null) link[key] = pn; }
  extra.link = link;
  return { linked: Object.values(link).filter(Boolean).length, none: Object.values(link).filter(v => v === 0).length };
}
async function searchLinkWebtoons(seriesData, sd, extra, cap=400, details={}){
  extra.map = extra.map || {}; extra.owned = extra.owned || [];
  const ownedSet = new Set(extra.owned);
  const idx = seriesIndex(seriesData);
  const hasComic = (n, wEp) => !!bestSeriesLink([...(idx[n]||[]), ...(extra.map[n]||[])], sd, wEp);   // 회차수가 맞는 코믹 시리즈가 이미 연결됨(틀린 판본만 있으면 다시 검색)
  const src = Object.keys(idL).length ? idL : (()=>{ try{ return JSON.parse(fs.readFileSync(path.join(OUT,"lookup.json"),"utf8")).id||{}; }catch(e){ return {}; } })();
  const wt = Object.entries(src).map(([id,v])=>({id:+id, name:Array.isArray(v)?v[0]:(v&&v.name)})).filter(x=>x.name);
  let searched=0, found=0;
  for(const w of wt){
    if(searched>=cap) break;
    const key=_normName(w.name), wEp=(details[w.id]||{}).ep||0;
    if(hasComic(key, wEp)) continue;   // 맞는 코믹 연결 완료 → 스킵. 미연결·틀린 판본만 있으면 맞는 코믹 나올 때까지 매일 재검색
    searched++;
    try{
      const h=await getText(`https://series.naver.com/search/search.series?t=all&q=${encodeURIComponent(w.name)}`, UA_PC, "https://series.naver.com/");
      const res=parseSeriesSearch(h);
      const hit=pickSeriesHit(res, w.name, wEp);   // 웹툰은 코믹만 연결(웹소설 오연결 방지) · 같은 이름 여럿이면 회차수 가장 가까운 판본
      if(hit){
        try{ const dh=await getText(`https://series.naver.com/${hit.kind}/detail.series?productNo=${hit.pn}`, UA_PC, "https://series.naver.com/"); const pd=parseSeriesDetail(dh); pd.kind=hit.kind; if(pd.dl||pd.g||pd.ep||pd.syn){ sd[hit.pn]=mergeDetail(sd[hit.pn], pd, hit.kind); if(pd.dl) found++; } }catch(e){}
        const a=extra.map[key]||(extra.map[key]=[]);
        if(!a.some(x=>x.pn===hit.pn)) a.push({pn:hit.pn, kind:hit.kind});
        ownedSet.add(hit.pn);
      }
    }catch(e){}
    await sleep(120);
  }
  extra.owned=[...ownedSet]; extra.updated=new Date().toISOString();
  console.log("검색연동:", searched, "건 검색 /", found, "신규 다운수 연동");
  return { searched, found };
}

/* 작품 상세(장르·키워드·제작사·관심수·연령·요일·줄거리) — 신규 titleId만 증분 수집 */
async function collectDetails(existing){
  const details = existing || {};
  const ids = Object.keys(idL).map(Number);
  const todo = ids.filter(id => !details[id] || details[id].ep === undefined || details[id].launch === undefined); // 신규 or 스키마 미충족
  console.log("details:", todo.length, "신규 / ", ids.length, "전체");
  const CONC = 4;
  // 성인작 런칭일: article/list(1화 날짜)는 로그인 필요라 비어 있었음 → 1화 가장 오래된 댓글 시각(adultLaunch). 비었거나 추정값이면 매일 다시
  const NT = (()=>{ try{ return JSON.parse(fs.readFileSync(path.join(OUT,"app_weekday_newtrack.json"),"utf8")); }catch(e){ return null; } })();
  let aln = 0;
  // 추정값(launchEst "seen"=앱 신작 탭 첫 등장−1 / "cmt"=첫 댓글 시각)은 정확한 값이나 더 나은 근거(cmt→seen)로만 바꿈 — 매일 하루씩 흔들리지 않게
  const setAdultLaunch = async (id, info) => { const o = details[id]; if(o.launch && !o.launchEst) return;
    try{ const r = await adultLaunch(id, info, NT); if(!r) return;
      if(o.launch && r.est && !(o.launchEst === "cmt" && r.est === "seen")) return;
      if(o.launch !== r.launch || o.launchEst !== (r.est || undefined)){ o.launch = r.launch; if(r.est) o.launchEst = r.est; else delete o.launchEst; o.infoAt = runDate(); aln++; } }catch(e){} };
  for(let i=0;i<todo.length;i+=CONC){
    await Promise.all(todo.slice(i,i+CONC).map(async id=>{
      try{
        const d = await getJSON(`https://comic.naver.com/api/article/list/info?titleId=${id}`, `https://comic.naver.com/webtoon/list?titleId=${id}`);
        const tags = d.curationTagList || [];
        const cpName = (d.gfpAdCustomParam||{}).cpName || "";
        let ep = 0, launch = "", listErr = "";
        try { const al = await getJSON(`https://comic.naver.com/api/article/list?titleId=${id}&page=1&sort=ASC`, `https://comic.naver.com/webtoon/list?titleId=${id}`); ep = al.totalCount || 0; const first = (al.articleList||[])[0]; launch = first ? (first.serviceDateDescription||"") : ""; } catch(e){ listErr = e.message || ""; }
        details[id] = {
          g: (tags.find(t=>/GENRE/.test(t.curationType))||{}).tagName || "",
          k: tags.filter(t=>t.curationType==="CUSTOM_TAG").map(t=>t.tagName),
          cp: (function(){ const p = cpName.includes("_") ? cpName.split("_")[0] : cpName; return p==="다중" ? "여러 제작사" : p; })(),
          age: (d.age&&d.age.description) || "",
          day: d.publishDescription || "",
          fav: d.favoriteCount || 0, favAt: runDate(),
          ep, launch,
          dailyplus: ((d.gfpAdCustomParam||{}).dailyPlusYn === "Y"),
          syn: (d.synopsis||"").replace(/\s+/g," ").trim().slice(0,220),
          novel: tags.some(t=>t.curationType==="NOVEL_ORIGIN")
        };
        if(!launch) await setAdultLaunch(id, d);   // 1화 목록이 막힌 성인 신작은 첫날부터 댓글로 런칭일
        /* 성인 신작은 첫날부터 성인 표시. 예전엔 다음 날 갱신(refresh)에서야 붙어서, 아침 성인 수집(성인 표시 작품만 돎)이 신작을 이틀 놓침(2026-12-28 밸런스 게임).
           1화 목록 401/403 = 성인(404 = 내려간 작품이라 제외) 또는 18세 이용가. 회차수는 갱신 때처럼 댓글로 추정 */
        if((/ 40\d$/.test(listErr) && !/ 404$/.test(listErr)) || /18/.test(details[id].age)){ details[id].adult = true;
          try{ const pe = await probeEpByComments(id); if(pe){ details[id].ep = adultEp(details[id], pe); details[id].cmtNo = pe; } }catch(_){} }
      }catch(e){ /* skip */ }
    }));
    await sleep(50);
  }
  // 기존 작품 회차수(ep) 매일 갱신 — article/list totalCount("총 N화"). 랭킹에서 빠진 작품·검색전용 작품까지 details 전체 갱신(회차당 매출 기준값이라 최신 유지).
  const todoSet = new Set(todo);
  /* info API(관심수 때문에 매일 부름)로 연재 상태·이름도 같이 갱신. day는 처음 수집 때만 저장돼 완결작이 「화요웹툰」으로 남았고,
     lookup은 그날 요일·장르 목록으로만 새로 만들어 목록에서 빠진 완결작은 이름이 사라졌음(2026-12-16). 이름·표지는 lookup.keep에 따로 둠 —
     lookup.id에 넣으면 로컬 검색연동(collect_local.js)이 lookup.id 전체를 매일 시리즈에서 검색해 요청이 늘어남. 사이트가 keep을 id에 합쳐 씀 */
  const keep = collectDetails.keep = {};
  const applyInfo = (id, info) => { if(!info) return;
    if(info.favoriteCount!=null){ details[id].fav = info.favoriteCount; details[id].favAt = runDate(); }
    const pd = info.publishDescription;
    if(pd && pd !== details[id].day){ if(/완결/.test(pd) && details[id].day && !/완결/.test(details[id].day)) details[id].dayWas = details[id].day; details[id].day = pd; details[id].infoAt = runDate(); }   // 완결 전 마지막 연재 표기(「화요웹툰」「목, 일 연재」「매월 5일…」)는 dayWas로 남김(사이트 주간 거래액 주 구간 유지). infoAt = 병합(merge_remote)용 도장
    if(info.titleName) keep[id] = [info.titleName, info.thumbnailUrl||"", (info.communityArtists||[]).map(a=>a.name).filter(Boolean).join(" / ")];
  };
  const refresh = Object.keys(details).map(Number).filter(id => !todoSet.has(id));
  let rf = 0, rfa = 0;
  for(let i=0;i<refresh.length;i+=CONC){
    await Promise.all(refresh.slice(i,i+CONC).map(async id=>{
      try{
        const al = await getJSON(`https://comic.naver.com/api/article/list?titleId=${id}&page=1&sort=DESC`, `https://comic.naver.com/webtoon/list?titleId=${id}`);   // DESC: 총화 + 최신공개화 + charge(유료) 한 번에
        details[id].adult = false; delete details[id].gone;   // article/list 열림 = 비성인(내려갔던 작품이 돌아오면 표시 해제)
        if(al.totalCount){ details[id].ep = al.totalCount; rf++;
          const sp = await episodeSplit(al, p => getJSON(`https://comic.naver.com/api/article/list?titleId=${id}&page=${p}&sort=DESC`, `https://comic.naver.com/webtoon/list?titleId=${id}`));   // 번호 빠짐(결번) 있어도 맞는 무료/유료
          details[id].paid = sp.paid; details[id].free = sp.free; details[id].epAt = runDate();   // 오늘 긁음 스탬프
          if(!details[id].launch || details[id].launchEst){ try{ const a1 = await getJSON(`https://comic.naver.com/api/article/list?titleId=${id}&page=1&sort=ASC`, `https://comic.naver.com/webtoon/list?titleId=${id}`); const f1 = (a1.articleList||[])[0]; if(f1 && f1.serviceDateDescription){ details[id].launch = f1.serviceDateDescription; delete details[id].launchEst; details[id].infoAt = runDate(); } }catch(e){} }   // 첫 수집 때 1화 목록이 한 번 실패한 비성인작(댓글로 추정됐거나 비어 있음)
          try{ const info = await getJSON(`https://comic.naver.com/api/article/list/info?titleId=${id}`, `https://comic.naver.com/webtoon/list?titleId=${id}`); applyInfo(id, info); }catch(e){}  // 관심수 매일 갱신(fav_history 추이용)
        }
        else { details[id].adult = true; let info = null; try{ info = await getJSON(`https://comic.naver.com/api/article/list/info?titleId=${id}`, `https://comic.naver.com/webtoon/list?titleId=${id}`); applyInfo(id, info); }catch(_){}  await setAdultLaunch(id, info);  const ep = await probeEpByComments(id); if(ep){ details[id].ep = adultEp(details[id], ep); details[id].cmtNo = ep; rfa++; } }
      }catch(e){ if(/ 404$/.test(e.message)){ details[id].gone = details[id].gone || runDate(); if(!/18/.test(details[id].age||"")) details[id].adult = false; return; }   // 404 = 네이버웹툰에서 내려간 작품(로그인해도 404, 시리즈 판매와는 별개 — 성인작은 401). 예전엔 40x를 전부 성인으로 봐서 15세 작품이 성인으로 잡힘(2026-11-01)
        if(/ 40\d/.test(e.message)){ delete details[id].gone; details[id].adult = true; let info = null; try{ info = await getJSON(`https://comic.naver.com/api/article/list/info?titleId=${id}`, `https://comic.naver.com/webtoon/list?titleId=${id}`); applyInfo(id, info); }catch(_){}  await setAdultLaunch(id, info);  try{ const ep = await probeEpByComments(id); if(ep){ details[id].ep = adultEp(details[id], ep); details[id].cmtNo = ep; rfa++; } }catch(_){} } }   // 401/403 = 성인/차단 웹툰: article/list는 막혀도 info(관심수)·댓글API(회차수)는 로그아웃으로 열림 → fav 매일 갱신
    }));
    await sleep(50);
  }
  console.log("details ep 갱신:", rf, "일반 +", rfa, "성인(댓글API) /", refresh.length, "· 성인 런칭일(1화 댓글):", aln);
  return details;
}

/* 회차 구성: 총화(미리보기 포함)·유료·무료·공개 최신 번호·결번 수. 회차 번호가 1부터 빠짐없이 이어진다고 가정하지 않음
   (예: 울어봐 54번 결번 → 최신 88화가 no=89). 미리보기 = 총화 − 공개 회차수(pageInfo.totalRows), 유료 = 미리보기 + 공개목록 중 charge(기다무 등).
   최신 페이지(20개)가 전부 유료면 다음 페이지까지 셈(완결 후 유료화 작품 — 예전엔 20화에서 잘림, 최대 80페이지). fetchPage(p) = 같은 작품 DESC p페이지 JSON(로그아웃 getJSON / 성인은 CDP fetch). */
async function episodeSplit(al, fetchPage){
  const T = al.totalCount || 0, pi = al.pageInfo || {}, folder = al.chargeFolderArticleList || [];
  const previews = Math.max(0, pi.totalRows != null ? T - pi.totalRows : folder.length);
  let list = al.articleList || [], pubPaid = list.filter(a => a.charge).length;
  for(let p = 2; list.length && list.every(a => a.charge) && p <= Math.min(pi.totalPages || 1, 80); p++){
    let nx = null; try{ nx = await fetchPage(p); }catch(e){}
    list = (nx && nx.articleList) || []; pubPaid += list.filter(a => a.charge).length;
  }
  const paid = Math.min(T, previews + pubPaid);
  const pubNo = ((al.articleList || [])[0] || {}).no || 0;
  const maxNo = Math.max(pubNo, ...folder.map(a => a.no || 0));
  return { T, paid, free: T - paid, pubNo, gap: Math.max(0, maxNo - T) };
}
/* 성인작 총화(로그아웃): 댓글 추정치는 '댓글 달린 최대 번호'라 결번이면 +1, 최신 유료화에 댓글 없으면 −1로 틀림.
   성인 수집(CDP 로그인)이 매일 넣는 실제 총화(ep)·결번 수(epGap)를 기준으로 두고, 결번만큼 뺀 추정치가 더 클 때만(새 회차) 올림. 다음 CDP 수집이 다시 실제값으로 맞춤.
   평균 댓글(collectComments)은 예전처럼 댓글 추정 번호(cmtNo) 기준 최근 5화. */
function adultEp(det, probe){ const est = probe - (det.epGap || 0); return Math.max(det.ep || 0, est); }
/* 성인/차단 웹툰 회차수: article/list가 막혔을 때 댓글 count API로 최대 회차 추정(로그아웃 공개). 미리보기 제외 공개회차 기준. */
/* 성인작 런칭일(로그아웃 공개 API만): 1화(info.firstArticle.no) 가장 오래된 댓글 10개 — 커서를 0번 댓글에 두고 그 뒤(prevSize)를 받음.
   2026-12-16 검증(런칭일 아는 비성인 87작): 촘촘(3번째 댓글이 첫 댓글 15분 안)하면 첫 댓글 한국 날짜 = 런칭일(22시 공개·자정 공개 모두).
   댓글이 듬성하면(첫 댓글이 다음 날 늦게 달리기도 함) 앱 신작 탭 첫 등장일−1(est "seen"), 그것도 없으면 첫 댓글이 21시 전이면 전날(est "cmt").
   댓글 없음·실패면 null(비워 두고 다음 날 다시). 반환 {launch:"YY.MM.DD", est:false|"seen"|"cmt"} */
async function adultLaunch(id, info, nt){
  const no = (info && info.firstArticle && info.firstArticle.no) || 1, pid = `webtoon_${id}_${no}`;
  const r = await fetch(`https://comic.naver.com/comment/api/community/v2/posts?pageId=${pid}&prevSize=10&nextSize=0&cursor=${encodeURIComponent(`KW-comic_webtoon:0-${pid}-0`)}`, { headers:{ "User-Agent":UA_PC, "Service-Ticket-Id":"comic_webtoon", "Referer":"https://comic.naver.com/" } });
  if(!r.ok) return null;
  const d = await r.json();
  const ts = (((d && d.result) || {}).posts || []).map(p => Number(p.createdAt)).filter(t => t > 0).sort((a, b) => a - b);
  if(!ts.length) return null;
  const kst = t => new Date(t + 9*3600e3).toISOString();   // UTC 표기를 9시간 밀어 한국 시각 문자열로
  const k0 = kst(ts[0]), day0 = k0.slice(0, 10);
  const back1 = iso => new Date(Date.parse(iso + "T00:00:00Z") - 864e5).toISOString().slice(0, 10);
  let iso, est = false;
  if(ts.length >= 3 && ts[2] - ts[0] <= 15*60e3) iso = day0;   // 촘촘: 공개 직후 댓글
  else {
    const seen = nt && nt.src && nt.src[id] === "seen" && nt.first && nt.first[id], t0 = nt && nt.dates && nt.dates[0];
    const byCmt = +k0.slice(11, 13) >= 21 ? day0 : back1(day0);
    if(seen && t0 && seen > t0 && back1(seen) <= day0){ iso = back1(seen); est = "seen"; }   // 첫 댓글보다 늦은 공개일은 불가능 — 폰 수집이 며칠 빠져 첫 등장이 늦게 잡힌 경우 제외
    else { iso = byCmt; est = "cmt"; }
  }
  return { launch: iso.slice(2).replace(/-/g, "."), est };
}
async function probeEpByComments(id){
  let maxNo=0;
  for(let s=1;s<=500;s+=30){
    const pageIds=[]; for(let n=s;n<=s+29;n++) pageIds.push(`webtoon_${id}_${n}`);
    const qs=pageIds.map(p=>"pageIds="+p).join("&");
    let list=[];
    try{ const r=await fetch(`https://comic.naver.com/comment/api/community/v1/pages/activity/count/?${qs}`, { headers:{ "User-Agent":UA_PC, "Service-Ticket-Id":"comic_webtoon", "Referer":"https://comic.naver.com/" } }); const d=await r.json(); list=(d.result&&d.result.countList)||[]; }catch(e){ break; }
    let batchMax=0; for(const c of list){ const m=String(c.pageId).match(/_(\d+)$/); if(m && (c.activePostCount||0)>0){ const no=+m[1]; if(no>maxNo) maxNo=no; if(no>batchMax) batchMax=no; } }
    if(batchMax===0) break;   // 이 배치에 활동 회차 없음 → 최신회차 지났으니 종료
    await sleep(120);
  }
  return maxNo;
}
/* 평균 댓글수: 각 작품 최근 5회차 댓글수(activePostCount) 평균 — wcc 배치 API. 매일 갱신 */
async function collectComments(details){
  const ids = Object.keys(details).filter(id => details[id].ep > 0).map(Number);
  const B = 10; // 작품 10개 = pageId 50개/배치
  let done = 0;
  for(let i=0;i<ids.length;i+=B){
    const batch = ids.slice(i,i+B);
    const pageIds = [];
    for(const id of batch){ const ep = (details[id].adult && details[id].cmtNo) || details[id].ep; for(let no=Math.max(1,ep-4); no<=ep; no++) pageIds.push(`webtoon_${id}_${no}`); }
    const qs = pageIds.map(p=>"pageIds="+p).join("&");
    try{
      const r = await fetch(`https://comic.naver.com/comment/api/community/v1/pages/activity/count/?${qs}`, { headers:{ "User-Agent":UA_PC, "Service-Ticket-Id":"comic_webtoon", "Referer":"https://comic.naver.com/" } });
      const d = await r.json();
      const byId = {};
      for(const c of ((d.result&&d.result.countList)||[])){ const m = c.pageId.match(/webtoon_(\d+)_/); if(m){ (byId[m[1]]||(byId[m[1]]=[])).push(c.activePostCount||0); } }
      for(const id of batch){ const arr = byId[id]||[]; details[id].cmt = arr.length ? Math.round(arr.reduce((a,b)=>a+b,0)/arr.length) : 0; }
    }catch(e){ /* skip batch */ }
    done += batch.length;
    await sleep(120);
  }
  console.log("comments:", done, "작품 평균댓글 수집");
}

/* 회차별 댓글수·별점 전수 수집(백필): 하루 N작품씩 회전. article/list(별점·날짜) + wcc(댓글수).
   episodes/{titleId}.json = {id,name,updated,eps:[{no,sub,star,cmt,date,charge}]} (최근 최대 600화) */
async function collectEpisodes(details, updated){
  const EP_TITLES_PER_RUN = 150, EP_MAXPAGES = 30; // 최근 600화
  const EPDIR = path.join(OUT, "episodes");
  fs.mkdirSync(EPDIR, { recursive:true });
  let idx = {}; try { idx = JSON.parse(fs.readFileSync(path.join(OUT,"episodes_index.json"),"utf8")); } catch(e){}
  // 성인작은 목록이 로그인 필요(401)라 제외 — 예전엔 늘 실패해 '안 된 것 먼저' 맨 앞을 차지하며 하루 몫을 다 써서 다른 작품이 한 달 넘게 갱신 안 됐음(2026-10-11). 성인작 댓글 수는 collectEpCounts가 매일 셈
  const ids = Object.keys(details).filter(id => details[id].ep > 0 && !details[id].adult).map(Number);
  ids.sort((a,b) => ((idx[a]&&idx[a].u)||0) - ((idx[b]&&idx[b].u)||0)); // 안 된/오래된 것 먼저
  const todo = ids.slice(0, EP_TITLES_PER_RUN);
  for(const id of todo){
    try{
      const pages = Math.min(Math.ceil(details[id].ep/20), EP_MAXPAGES);
      const eps = [];
      for(let p=1; p<=pages; p++){
        const al = await getJSON(`https://comic.naver.com/api/article/list?titleId=${id}&page=${p}&sort=DESC`, `https://comic.naver.com/webtoon/list?titleId=${id}`);
        for(const a of (al.articleList||[])) eps.push({ no:a.no, sub:a.subtitle||"", star:Math.round((a.starScore||0)*100)/100, date:a.serviceDateDescription||"", charge:!!a.charge });
        await sleep(70);
      }
      const nos = eps.map(e=>e.no);
      for(let i=0; i<nos.length; i+=50){
        const qs = nos.slice(i,i+50).map(no=>"pageIds=webtoon_"+id+"_"+no).join("&");
        try{
          const r = await fetch(`https://comic.naver.com/comment/api/community/v1/pages/activity/count/?${qs}`, { headers:{ "User-Agent":UA_PC, "Service-Ticket-Id":"comic_webtoon", "Referer":"https://comic.naver.com/" } });
          const d = await r.json();
          const cm = {}; for(const c of ((d.result&&d.result.countList)||[])){ const m = c.pageId.match(/_(\d+)$/); if(m) cm[+m[1]] = c.activePostCount||0; }
          for(const e of eps){ if(e.no in cm) e.cmt = cm[e.no]; }
        }catch(e){}
        await sleep(90);
      }
      const uniq = [...new Map(eps.map(e=>[e.no,e])).values()];   // 마지막 쪽이 범위를 넘으면 같은 회차가 다시 와서 중복됐음
      uniq.sort((a,b)=>a.no-b.no);
      fs.writeFileSync(path.join(EPDIR, id+".json"), JSON.stringify({ id, name:(idL[id]&&idL[id][0])||"", updated, eps:uniq }));
      idx[id] = { u: Date.now(), n: uniq.length };
    }catch(e){ console.error("episodes", id, e.message); idx[id] = { u: Date.now(), n: (idx[id]&&idx[id].n)||0, err: 1 }; }   // 실패해도 순번은 넘김(다음 회전 때 다시)
  }
  fs.writeFileSync(path.join(OUT,"episodes_index.json"), JSON.stringify(idx));
  console.log("episodes:", todo.length, "작품 처리 · 누적", Object.keys(idx).length, "/", ids.length);
}

/* 순위 추이 누적: history.json = {dates:[...], series:{basisKey:{id:[rank aligned to dates]}}} (최근 45일) */
function buildTodayBases(web_wd, app_wd, s_comic, s_novel){
  const b = {}, put = (key, arr) => { b[key] = Object.fromEntries((arr||[]).map(r => [r.id, r.r])); };
  for(const w of WEEKDAYS){ put("wd_web_"+w, web_wd[w]); put("wd_app_"+w, app_wd[w]); }   // app_wd는 이제 비어 있음 → 옛 모바일웹 기록은 빈 칸으로 날짜만 맞춰 가다 45일 뒤 사라짐
  for(const p of PERIODS){
    put("series_comic_web_"+p, s_comic.web["전체장르"]&&s_comic.web["전체장르"][p]);
    put("series_comic_mobile_"+p, s_comic.mobile["전체장르"]&&s_comic.mobile["전체장르"][p]);
    put("series_novel_web_"+p, s_novel.web["전체장르"]&&s_novel.web["전체장르"][p]);
    put("series_novel_mobile_"+p, s_novel.mobile["전체장르"]&&s_novel.mobile["전체장르"][p]);
  }
  return b;
}
function updateHistory(hist, date, todayBases){
  if(!hist || !Array.isArray(hist.dates)) hist = { dates:[], series:{} };
  if(hist.dates[hist.dates.length-1] === date){ // 같은 날 재실행 → 마지막 덮어쓰기
    hist.dates.pop();
    for(const bk in hist.series) for(const id in hist.series[bk]) hist.series[bk][id].pop();
  }
  hist.dates.push(date); const di = hist.dates.length - 1;
  for(const [bk, ranks] of Object.entries(todayBases)){
    const S = hist.series[bk] || (hist.series[bk] = {});
    for(const id in S){ while(S[id].length < di) S[id].push(null); }
    for(const [id, rank] of Object.entries(ranks)){ if(!S[id]) S[id] = new Array(di).fill(null); S[id][di] = rank; }
    for(const id in S){ if(S[id].length <= di) S[id].push(null); }
  }
  const MAX = 45;
  if(hist.dates.length > MAX){ const cut = hist.dates.length - MAX; hist.dates.splice(0, cut); for(const bk in hist.series) for(const id in hist.series[bk]) hist.series[bk][id].splice(0, cut); }
  return hist;
}

function isoDate(){ return new Date(Date.now()+9*3600*1000).toISOString().slice(0,10); }
/* 데이터 날짜: 네이버 다운수는 새벽 4시(KST)에 전날분까지 갱신되므로 00:00~03:59 실행은 아직 전날 데이터 → 전날 날짜로 기록(KST−4시간 = UTC+5) */
const dataDate = ms => new Date(ms + 5*3600*1000).toISOString().slice(0,10);
/* 이번 실행의 히스토리 기준 날짜 — 프로세스당 1회 고정. 수집 스탬프(at/favAt/epAt)와 히스토리 기록 날짜를 같은 값으로 맞춤(실행 중 자정을 넘겨도 어긋나지 않게) */
let _runDate = null;
function runDate(){ return _runDate || (_runDate = dataDate(Date.now())); }
/* 클라우드 본수집이 정상인지: 시리즈 상세에서 다운수를 새로 긁은 비율(성인 제외)이 절반 이상일 때만 그 날짜를 '완료'로 표시 */
const fullRunOK = st => !!(st && st.dlKnown > 0 && st.dlFresh >= st.dlKnown * 0.5);
function parseDlNum(s){ if(!s) return 0; s=String(s).replace(/,/g,""); let n=0,m; if(m=s.match(/([\d.]+)\s*억/)) n+=parseFloat(m[1])*1e8; if(m=s.match(/([\d.]+)\s*만/)) n+=parseFloat(m[1])*1e4; if(m=s.match(/([\d.]+)\s*천/)) n+=parseFloat(m[1])*1e3; if(!n) n=parseFloat(s)||0; return Math.round(n); }
/* 히스토리 파일 읽기: 없으면 빈 구조. 있는데 못 읽으면(병합 충돌 표시 등) 예외 → 호출측이 덮어쓰지 않음(빈 기록으로 수백 일치를 날리는 사고 방지) */
function readHistory(fp){
  if(!fs.existsSync(fp)) return { dates:[], works:{} };
  const h = JSON.parse(fs.readFileSync(fp, "utf8"));
  if(!h || typeof h!=="object" || !Array.isArray(h.dates) || !h.works) throw new Error(fp+" 형식 이상 — 덮어쓰지 않음");
  return h;
}
// 매출 누적 히스토리: 시리즈 productNo 기준 dl(다운수)+ep(회차수)만 저장 → 총매출/회차당은 클라에서 계산
// ★오늘 실제로 새로 긁은 작품(series_details.at === date)만 기록. 안 긁은 작품에 전날 값을 베껴 쓰지 않고 칸을 비워 둠
//   → 프론트가 앞뒤 실제 수집값으로 보간하거나, 뒤쪽 값이 아직 없으면 그 주를 미완성으로 처리(오전 부분수집 착시·수집공백 계단 방지)
// opts.full: 클라우드 본수집이 정상 완료(fullRunOK) — 이 날짜를 rh.lastFull로 표시(프론트 주 선택 목록 기준)
function updateRevenueHistory(dir, date, opts){
  opts = opts || {};
  let sd={}; try{ sd=JSON.parse(fs.readFileSync(path.join(dir,"series_details.json"),"utf8")); }catch(e){ return null; }
  const rh = readHistory(path.join(dir,"revenue_history.json"));   // 파일이 깨져 있으면 예외 → 덮어쓰지 않음(150일치 유실 방지)
  if(!rh.dates) rh.dates=[]; if(!rh.works) rh.works={};
  if(!rh.dates.includes(date)) rh.dates.push(date);
  const di=rh.dates.indexOf(date);
  let wrote=0;
  for(const pn in sd){ const d=sd[pn], dl=parseDlNum(d.dl), ep=d.ep; if(!dl||!ep) continue;
    if(d.at!==date) continue;   // 오늘 안 긁은 작품 → 기록 안 함(베껴 쓰기 금지)
    const w=rh.works[pn]||(rh.works[pn]={dl:[],ep:[]});
    while(w.dl.length<di){ w.dl.push(null); w.ep.push(null); }
    w.dl[di]=dl; w.ep[di]=ep; wrote++;
  }
  for(const pn in rh.works){ const w=rh.works[pn]; while(w.dl.length<=di){ w.dl.push(null); w.ep.push(null); } }
  if(opts.full && wrote>0){ if(!rh.lastFull || date>rh.lastFull) rh.lastFull=date; }   // 정상 판정은 호출측(main: fullRunOK — 이번 실행이 실제로 긁은 비율)에서
  const RMAX=150; if(rh.dates.length>RMAX){ const cut=rh.dates.length-RMAX; rh.dates.splice(0,cut); for(const pn in rh.works){ rh.works[pn].dl.splice(0,cut); rh.works[pn].ep.splice(0,cut); } }
  fs.writeFileSync(path.join(dir,"revenue_history.json"), JSON.stringify(rh));
  return { dates:rh.dates.length, works:Object.keys(rh.works).length, wrote, lastFull:rh.lastFull||null };
}
/* 신작 론칭 주차별 다운로드 → launch_weeks.json {since, updated, works:{titleId:{t, L, pn, w:[1주차 다운 증가, 2주차, …최대 13(약 3달)]}}}
 * revenue_history는 150일만 남아서, 신작 월별 비교(사이트 '신작 월별')가 오래 가도록 주차 값만 따로 영구 보관.
 * N주차 = 론칭 다음날 L1(첫 연재요일)부터 7일씩, 다운 = D(L1+7N) − D(L1+7(N−1)) (수집일 값 = 전날까지 누적) — 사이트 연재요일 주간 거래액과 같은 구간. 신작 시리즈는 론칭 1~3일 뒤 첫 기록이라
 * 첫 기록이 론칭 뒤 7일 안이면 론칭일 누적 = 0. 빈 칸은 앞뒤 실제값 보간(프론트 dlAt과 같음). 다시 계산되면 새 값, 기록이 지워진 옛 주차는 저장값 유지.
 * 판본(pn) = series_extra.link(웹툰 총화로 고른 판본) → 없으면 검색연동 map의 코믹 중 다운수 있는 것 */
function updateLaunchWeeks(dir, details, idMap){
  const read=(f,d)=>{ try{ return JSON.parse(fs.readFileSync(path.join(dir,f),"utf8")); }catch(e){ return d; } };
  let lw=read("launch_weeks.json",{v:2,since:"2026-09-02",works:{}}); if(lw.v!==2) lw={v:2,since:lw.since||"2026-09-02",works:{}};   // v2 = 연재요일 주(론칭 다음날 시작)로 맞춤 — 옛 값(론칭일 시작)은 버림
  const rh=read("revenue_history.json",null), sd=read("series_details.json",{}), extra=read("series_extra.json",{}), sIdx=seriesIndex(read("series.json",{}));
  if(!rh||!rh.dates) return null;
  const dates=rh.dates, idx={}; dates.forEach((x,i)=>idx[x]=i);
  const dayN=s=>{ const p=s.split("-").map(Number); return Date.UTC(p[0],p[1]-1,p[2])/864e5; };
  const addD=(s,n)=>new Date(Date.UTC(...s.split("-").map((v,i)=>i===1?v-1:+v))+n*864e5).toISOString().slice(0,10);
  const dlAt=(w,i)=>{ if(w.dl[i]!=null) return w.dl[i]; let a=i-1; while(a>=0&&w.dl[a]==null) a--; let b=i+1; while(b<dates.length&&w.dl[b]==null) b++; if(a<0||b>=dates.length) return null; return Math.round(w.dl[a]+(w.dl[b]-w.dl[a])*(dayN(dates[i])-dayN(dates[a]))/((dayN(dates[b])-dayN(dates[a]))||1)); };
  let updated=0, skipped=0;
  for(const id in details){
    const m=String(details[id].launch||"").match(/(\d{2})\.(\d{2})\.(\d{2})/); if(!m) continue;
    const L=`20${m[1]}-${m[2]}-${m[3]}`; if(L<lw.since) continue;
    const name=(idMap[id]&&idMap[id][0])||(lw.works[id]&&lw.works[id].t); if(!name) continue;   // idMap = lookup.id + keep(목록에서 빠진 완결·휴재작)
    const nn=_normName(name);
    // 판본은 작품마다 그 작품 총화로 확인 — link는 이름(normName) 키라 이름이 같은 두 작품이 한 판본을 같이 씀
    // (2026-12-16: 위 아 애니멀스 [Original] 69화가 리메이크 「위 아 애니멀스」 27화 판본 다운수로 잡혔음 → 69화 판본으로 다시 고름)
    const wEp=Number(details[id].ep)||0, cands=[...(sIdx[nn]||[]), ...((extra.map||{})[nn]||[])];   // 후보 = 시리즈 랭킹 + 검색연동(refreshSeriesLinks와 같음)
    const fitsW=p=>!(wEp>0)||!(sd[p]&&Number(sd[p].ep)>0)||epFits(Number(sd[p].ep), wEp);
    let pn=extra.link&&extra.link[nn];
    if(pn===0&&wEp>0) pn=bestSeriesLink(cands, sd, wEp)||0;   // link 0은 이름 같은 첫 작품 기준 — 이 작품 총화로 다시
    else if(pn&&!fitsW(pn)) pn=bestSeriesLink(cands, sd, wEp)||0;   // 이름 같은 다른 작품 판본 → 이 작품 총화에 맞는 것(없으면 0)
    if(pn==null) pn=bestSeriesLink(cands, sd, wEp);   // link 없음(목록에서 빠진 작품 등) → 후보 중 총화에 맞는 것
    const old0=lw.works[id]; if(old0&&String(old0.pn)!==String(pn||"")&&!fitsW(old0.pn)){ delete lw.works[id]; }   // 예전에 다른 판본으로 저장된 값(총화가 안 맞음)은 지움
    if(!pn){ skipped++; continue; }
    const w=rh.works[pn]; if(!w){ skipped++; continue; }
    const fi=w.dl.findIndex(v=>v!=null); if(fi<0) continue;
    const lag=dayN(dates[fi])-dayN(L), fresh=lag>0&&lag<=8;   // 첫 기록이 1주차 끝(L1+7 = 론칭+8일) 안이면 론칭 누적 = 0. 주 시작을 L1로 옮길 때(16c3936d) 7로 남아 론칭 8일 뒤 첫 기록(메모리 다이버)이 빠졌음
    const L1=addD(L,1);   // 론칭은 연재요일 하루 전 밤 → N주차 = 론칭 다음날(첫 연재요일)부터 7일씩 = 사이트 연재요일 주와 같은 구간
    const at=dt=>{ if(fresh&&dt<=L1) return 0; const i=idx[dt]; if(i==null||i<fi) return null; return dlAt(w,i); };   // 데뷔 주 시작 = 0(론칭 밤 다운로드도 1주차에 넣음)
    const old=(lw.works[id]&&String(lw.works[id].pn)===String(pn))?lw.works[id].w:[], wk=[];
    for(let k=1;k<=13;k++){ const a=at(addD(L1,7*(k-1))), b=at(addD(L1,7*k)); const v=(a!=null&&b!=null)?b-a:(old[k-1]!=null?old[k-1]:null); if(v==null) break; wk.push(v); }
    if(!wk.length) continue;
    lw.works[id]={t:name, L, pn:+pn, w:wk}; updated++;
  }
  lw.updated=dates[dates.length-1];
  fs.writeFileSync(path.join(dir,"launch_weeks.json"), JSON.stringify(lw));
  return { works:Object.keys(lw.works).length, updated, skipped };
}
/* 웹툰 무료/유료 회차수 날짜별 기록 → ep_history.json {dates:[], works:{titleId:{f:[무료],p:[유료]}}}. 매출 엑셀 Sheet1의 무료/유료 열용. 오늘부터 누적(성인작은 article/list 막혀 제외) */
function updateEpHistory(dir, date, details){
  if(!details){ try{ details=JSON.parse(fs.readFileSync(path.join(dir,"details.json"),"utf8")); }catch(e){ return null; } }
  const eh = readHistory(path.join(dir,"ep_history.json"));   // 깨져 있으면 예외 → 덮어쓰지 않음
  if(!eh.dates) eh.dates=[]; if(!eh.works) eh.works={};
  if(!eh.dates.includes(date)) eh.dates.push(date);
  const di=eh.dates.indexOf(date);
  for(const id in details){ const d=details[id]; if(d.free==null && d.paid==null) continue;
    if(d.epAt!==date) continue;   // 오늘 무료/유료를 새로 긁은 작품만 기록(베껴 쓰기 금지)
    const w=eh.works[id]||(eh.works[id]={f:[],p:[]});
    while(w.f.length<di){ w.f.push(null); w.p.push(null); }
    w.f[di]=d.free!=null?d.free:null; w.p[di]=d.paid!=null?d.paid:null;
  }
  for(const id in eh.works){ const w=eh.works[id]; while(w.f.length<=di){ w.f.push(null); w.p.push(null); } }
  const RMAX=150; if(eh.dates.length>RMAX){ const cut=eh.dates.length-RMAX; eh.dates.splice(0,cut); for(const id in eh.works){ eh.works[id].f.splice(0,cut); eh.works[id].p.splice(0,cut); } }
  fs.writeFileSync(path.join(dir,"ep_history.json"), JSON.stringify(eh));
  return { dates:eh.dates.length, works:Object.keys(eh.works).length };
}
/* 관심수(favoriteCount) 날짜별 이력 → fav_history.json {dates:[], works:{titleId:{v:[관심수]}}}. 오늘부터 누적(다운수처럼 매일 증가 추이) */
function updateFavHistory(dir, date, details){
  if(!details){ try{ details=JSON.parse(fs.readFileSync(path.join(dir,"details.json"),"utf8")); }catch(e){ return null; } }
  const fh = readHistory(path.join(dir,"fav_history.json"));   // 깨져 있으면 예외 → 덮어쓰지 않음
  if(!fh.dates) fh.dates=[]; if(!fh.works) fh.works={};
  if(!fh.dates.includes(date)) fh.dates.push(date);
  const di=fh.dates.indexOf(date);
  for(const id in details){ const fav=details[id].fav; if(fav==null) continue;
    if(details[id].favAt!==date) continue;   // 오늘 관심수를 새로 긁은 작품만 기록(베껴 쓰기 금지)
    const w=fh.works[id]||(fh.works[id]={v:[]});
    while(w.v.length<di) w.v.push(null);
    w.v[di]=fav;
  }
  for(const id in fh.works){ const w=fh.works[id]; while(w.v.length<=di) w.v.push(null); }
  const RMAX=150; if(fh.dates.length>RMAX){ const cut=fh.dates.length-RMAX; fh.dates.splice(0,cut); for(const id in fh.works) fh.works[id].v.splice(0,cut); }
  fs.writeFileSync(path.join(dir,"fav_history.json"), JSON.stringify(fh));
  return { dates:fh.dates.length, works:Object.keys(fh.works).length };
}

/* 회차별 댓글 수 매일 갱신 — 전 작품(성인 포함: 댓글 수 API는 로그인 불필요). 네이버 화면의 '댓글 N'(답글 포함, activePostCount).
   최근 50칸은 매일(끝 칸에도 댓글이 있으면 50칸 더), 그 앞 회차는 처음 한 번 + 작품마다 7일에 한 번(번호로 요일 분산).
   ep_counts/{titleId%16}.json = {date, works:{id:{s:첫 번호, c:[번호 s부터 댓글 수(0=결번·미공개)], at:갱신일, full:앞 회차까지 셈}}}
   cmt_history.json = 작품별 전체 댓글 수의 날짜별 누적({dates, works:{id:{v:[]}}}, 최근 150일, 오늘 센 작품만 기록 — 베껴 쓰기 금지) */
const EPC_SHARDS = 16;
async function epCountBatch(id, nos){
  const qs = nos.map(no=>"pageIds=webtoon_"+id+"_"+no).join("&");
  const r = await fetch(`https://comic.naver.com/comment/api/community/v1/pages/activity/count/?${qs}`, { headers:{ "User-Agent":UA_PC, "Service-Ticket-Id":"comic_webtoon", "Referer":"https://comic.naver.com/" } });
  if(!r.ok) throw new Error("count "+r.status);
  const d = await r.json(), out = {};
  for(const c of ((d.result&&d.result.countList)||[])){ const m = String(c.pageId).match(/_(\d+)$/); if(m) out[+m[1]] = c.activePostCount||0; }
  return out;
}
async function collectEpCounts(details, date, dir){
  dir = dir || OUT;
  const DIR = path.join(dir, "ep_counts"); fs.mkdirSync(DIR, { recursive:true });
  const shards = [];
  for(let k=0;k<EPC_SHARDS;k++){ try{ shards[k]=JSON.parse(fs.readFileSync(path.join(DIR,k+".json"),"utf8")); }catch(e){ shards[k]={}; } if(!shards[k].works) shards[k].works={}; }
  const day = Math.floor(Date.parse(date)/864e5);
  const totals = {}; let ok=0, fail=0, calls=0, fails=0;
  for(const sid of Object.keys(details)){
    const det = details[sid], id = +sid;
    const base = Math.max(det.ep||0, det.adult ? (det.cmtNo||0) : 0) + (det.epGap||0);
    if(!base) continue;
    const sh = shards[id % EPC_SHARDS], prev = sh.works[sid];
    const prevMax = prev ? prev.s + prev.c.length - 1 : 0, top = Math.max(base, prevMax) + 10;
    const cnt = {};
    if(prev) prev.c.forEach((v,i)=>{ cnt[prev.s+i] = v; });
    try{
      let lo = Math.max(1, top-49), hi = top;
      for(let g=0; g<6; g++){
        const nos=[]; for(let no=lo; no<=hi; no++) nos.push(no);
        const got = await epCountBatch(id, nos); calls++; await sleep(100);
        for(const no of nos) cnt[no] = got[no]||0;
        if((got[hi]||0) > 0){ lo = hi+1; hi += 50; } else break;
      }
      const recentLo = Math.max(1, top-49);
      let full = !!(prev && prev.full);
      if(recentLo > 1 && (!full || (id + day) % 7 === 0)){
        for(let a=1; a<recentLo; a+=50){ const nos=[]; for(let no=a; no<Math.min(recentLo, a+50); no++) nos.push(no); const got = await epCountBatch(id, nos); calls++; await sleep(100); for(const no of nos) cnt[no] = got[no]||0; }
      }
      full = true;
      const pos = Object.keys(cnt).map(Number).filter(no=>cnt[no]>0);
      if(!pos.length){ continue; }
      const s0 = Math.min(...pos), e0 = Math.max(...pos), c = [];
      for(let no=s0; no<=e0; no++) c.push(cnt[no]||0);
      sh.works[sid] = { s:s0, c, at:date, full };
      totals[sid] = c.reduce((t,v)=>t+v, 0); ok++; fails=0;
    }catch(e){ fail++; if(++fails>=20){ console.error("ep counts: 20번 연속 실패 — 중단", e.message); break; } }
  }
  for(let k=0;k<EPC_SHARDS;k++){ shards[k].date = date; fs.writeFileSync(path.join(DIR,k+".json"), JSON.stringify(shards[k])); }
  const h = updateCmtHistory(dir, date, totals);
  return { ok, fail, calls, history: h };
}
function updateCmtHistory(dir, date, totals){
  const fp = path.join(dir,"cmt_history.json");
  const h = readHistory(fp);   // 깨져 있으면 예외 → 덮어쓰지 않음
  if(!h.dates.includes(date)) h.dates.push(date);
  const di = h.dates.indexOf(date);
  for(const id in totals){ const w=h.works[id]||(h.works[id]={v:[]}); while(w.v.length<di) w.v.push(null); w.v[di]=totals[id]; }
  for(const id in h.works){ const w=h.works[id]; while(w.v.length<=di) w.v.push(null); }
  const RMAX=150; if(h.dates.length>RMAX){ const cut=h.dates.length-RMAX; h.dates.splice(0,cut); for(const id in h.works) h.works[id].v.splice(0,cut); }
  fs.writeFileSync(fp, JSON.stringify(h));
  return { dates:h.dates.length, works:Object.keys(h.works).length };
}

// 재수집 병합: 빈값이면 기존 유지(로그아웃이 19금/검색작 dl 안 지움)
function mergeDetail(old, pd, kind){ old=old||{}; const m={ g:pd.g||old.g||"", k:(pd.k&&pd.k.length)?pd.k:(old.k||[]), dl:pd.dl||old.dl||"", star:pd.star||old.star||"", cmt:pd.cmt||old.cmt||"", ep:pd.ep||old.ep||0, status:pd.status||old.status||"", syn:pd.syn||old.syn||"", kind:kind||pd.kind||old.kind };
  const rent=(pd.rent!=null)?pd.rent:old.rent; if(rent!=null) m.rent=rent;   // 단가(대여/소장 쿠키) 보존 — 재수집 때 지우지 않음
  const own=(pd.own!=null)?pd.own:old.own; if(own!=null) m.own=own;
  const at = pd.dl ? runDate() : old.at; if(at) m.at=at;   // 다운수를 이번에 새로 긁었으면 "오늘 긁음" 스탬프 — updateRevenueHistory는 스탬프가 오늘인 작품만 기록
  if(!pd.dl && old.stop) m.stop=old.stop;   // 판매중지 확인일 보존 — 다운수를 새로 긁었으면 판매 재개로 보고 지움
  return m; }
// 시리즈 통합검색 결과 파싱 → [{pn, kind, title}]
function parseSeriesSearch(html){
  const out=[], re=/<a href="\/(comic|novel)\/detail\.series\?productNo=(\d+)" class="N=a:(?:com|nov)\.title">([\s\S]*?)<\/a>/g;
  let m; while(m=re.exec(html)){ const kind=m[1], pn=Number(m[2]); const title=m[3].replace(/<[^>]*>/g,"").replace(/\s+/g," ").trim(); if(title) out.push({pn, kind, title}); }
  return out;
}
module.exports = { seriesAll, parseSeries, parseSeriesMobile, SERIES_CATS, collectPromo, parsePromo, parseSeriesDetail, collectSeriesDetails, searchLinkWebtoons, parseDlNum, updateRevenueHistory, updateLaunchWeeks, updateEpHistory, updateFavHistory, isoDate, runDate, dataDate, fullRunOK, readHistory, mergeDetail, episodeSplit, fillMissingTitles, keepAppRankTitles, pickSeriesHit, bestSeriesLink, refreshSeriesLinks, epFits, adultEp, parseSeriesSearch, probeEpByComments, adultLaunch, fetchVolumePrice, fillVolumePrices, isStopSale, stopSkip, collectEpCounts, updateCmtHistory };
if (require.main === module) (async ()=>{
  const updated=new Date().toISOString(), date=isoDate();   // 랭킹·요일·장르 기록 날짜(기존 그대로)
  const hdate=runDate();   // 다운수·관심수·무료유료 히스토리 날짜(새벽 4시 전 실행이면 전날) — 수집 스탬프와 같은 값
  console.log("collecting", date, "…");
  // 웹 먼저(lookup 채움) → 앱은 lookup 참조
  const web_wd = await webWeekday();
  // 장르 순위는 2026-10-20부터 저장 안 함(사이트는 앱 장르 주간으로 대체). 목록 요청은 남김 — 요일 목록에 없는 작품(완결 직후·시즌 휴재 ~30개)의 이름·썸네일·별점이 lookup·details에서 빠지지 않게
  await webGenre();
  // 요일별 m.comic(모바일 웹) 순위는 2026-10-18부터 안 받음 — 실제 앱 순위와 달라서, 사이트 요일별 › 앱은 폰 수집(collect_app_weekday.js)
  const app_wd = {};
  const [s_comic, s_novel] = await Promise.all([seriesAll("comic"), seriesAll("novel")]);
  await fillMissingTitles([...Object.values(app_wd)]);   // 앱 랭킹에만 있는 작품 이름·썸네일

  let existingDetails = {};
  try { existingDetails = JSON.parse(fs.readFileSync(path.join(OUT,"details.json"),"utf8")); } catch(e){}
  const details = await collectDetails(existingDetails);
  for(const id in stars){ if(details[id]) details[id].star = stars[id]; } // 평균별점 매일 갱신
  await collectComments(details); // 평균댓글수 매일 갱신

  let hist = {};
  try { hist = JSON.parse(fs.readFileSync(path.join(OUT,"history.json"),"utf8")); } catch(e){}
  for(const bk in (hist.series||{})) if(bk.startsWith("gn_")) delete hist.series[bk];   // 옛 장르 순위 기록 정리
  hist = updateHistory(hist, date, buildTodayBases(web_wd, app_wd, s_comic, s_novel));

  fs.writeFileSync(path.join(OUT,"weekday.json"), JSON.stringify({ updated, date, web:web_wd, app:app_wd }));
  fs.writeFileSync(path.join(OUT,"series.json"), JSON.stringify({ updated, date, comic:s_comic, novel:s_novel }));
  try { const promo = await collectPromo(); fs.writeFileSync(path.join(OUT,"promo.json"), JSON.stringify({ updated, date, comic:promo.comic, novel:promo.novel })); } catch(e){ console.error("promo failed:", e.message); }
  // 앱 장르 주간랭킹 1~45위(검색 위젯) — 같은 주에 폰 수집(100위+순위변동)이 있으면 그걸 유지. scripts/lib/app_genre.cjs
  try { console.log("app genre (widget):", JSON.stringify(await require("./lib/app_genre.cjs").collectWidgetAll(OUT, date))); } catch(e){ console.error("app genre failed:", e.message); }
  // 검색연동(신작 등 미연동 웹툰을 시리즈에 연결) → collectSeriesDetails가 이어서 다운수 갱신. PC 없이 클라우드에서 매일.
  try {
    let sd={}; try{ sd=JSON.parse(fs.readFileSync(path.join(OUT,"series_details.json"),"utf8")); }catch(e){}
    let extra={updated:"",map:{},owned:[]}; try{ extra=JSON.parse(fs.readFileSync(path.join(OUT,"series_extra.json"),"utf8")); }catch(e){}
    await searchLinkWebtoons({comic:s_comic, novel:s_novel}, sd, extra, 400, details);
    fs.writeFileSync(path.join(OUT,"series_details.json"), JSON.stringify(sd));
    fs.writeFileSync(path.join(OUT,"series_extra.json"), JSON.stringify(extra));
  } catch(e){ console.error("search-link failed:", e.message); }
  try {
    let sd={}; try{ sd=JSON.parse(fs.readFileSync(path.join(OUT,"series_details.json"),"utf8")); }catch(e){}
    sd=await collectSeriesDetails({comic:s_comic, novel:s_novel}, sd);
    // 단가(대여/소장 쿠키) — 없는 코믹부터 매일 일부 채움(비성인; 성인은 CDP). 가격은 거의 안 변해 1회로 충분.
    try{ let extra={}; try{ extra=JSON.parse(fs.readFileSync(path.join(OUT,"series_extra.json"),"utf8")); }catch(e){} const got=await fillVolumePrices(sd, extra, 500); if(got) console.log("단가(쿠키) 신규 수집:", got); }catch(e){ console.error("price fill failed:", e.message); }
    fs.writeFileSync(path.join(OUT,"series_details.json"), JSON.stringify(sd));
    try{ const extra=JSON.parse(fs.readFileSync(path.join(OUT,"series_extra.json"),"utf8")); const lr=refreshSeriesLinks(extra, sd, {comic:s_comic, novel:s_novel}, idL, details); fs.writeFileSync(path.join(OUT,"series_extra.json"), JSON.stringify(extra)); console.log("시리즈 판본 연결:", JSON.stringify(lr)); }catch(e){ console.error("series links failed:", e.message); }   // 웹툰↔시리즈 판본(회차수 기준) 다시 고름
  } catch(e){ console.error("series details failed:", e.message); }
  try { const full = fullRunOK(collectSeriesDetails.stats);   // 본수집 정상 여부 = 이번 실행이 비성인 다운수를 절반 이상 실제로 긁었는지
    const rh = updateRevenueHistory(OUT, hdate, {full}); if(rh) console.log("revenue history:", JSON.stringify(rh), "full:", full, JSON.stringify(collectSeriesDetails.stats||null)); } catch(e){ console.error("revenue history failed:", e.message); }   // 오늘 긁은 작품만 기록 + 정상이면 완료 날짜(lastFull) 표시
  try { console.log("앱 장르 주간 전용 작품(완결작 등) 표지:", JSON.stringify(await keepAppRankTitles(OUT, idL, nameL))); } catch(e){ console.error("app-rank titles failed:", e.message); }   // 덮어쓰기 전에 지난 lookup에서 이어 씀
  // 그날 목록에 없는 details 작품(완결·휴재)의 이름·표지 — 오늘 info로 받은 것, 못 받았으면 어제 lookup(id·keep)에서 이어 씀
  const keepOut = {}; { let prev = {}; try{ const p = JSON.parse(fs.readFileSync(path.join(OUT,"lookup.json"),"utf8")); prev = Object.assign({}, p.keep||{}, p.id||{}); }catch(e){}
    for(const id in details){ if(idL[id] || details[id].gone) continue; const v = (collectDetails.keep||{})[id] || prev[id]; if(v && v[0]) keepOut[id] = v; }   // 네이버에서 내려간 작품(gone)은 빼서 예전처럼 목록에서 사라짐
    console.log("목록에 없는 작품(완결·휴재) 이름 보관(lookup.keep):", Object.keys(keepOut).length); }
  fs.writeFileSync(path.join(OUT,"lookup.json"), JSON.stringify({ id:idL, name:nameL, keep:keepOut }));
  fs.writeFileSync(path.join(OUT,"details.json"), JSON.stringify(details));
  try { const lw = updateLaunchWeeks(OUT, details, Object.assign({}, keepOut, idL)); if(lw) console.log("launch weeks(신작 론칭 주차):", JSON.stringify(lw)); } catch(e){ console.error("launch weeks failed:", e.message); }   // 사이트 '신작 월별' — 150일 넘어도 남게 따로 보관
  try { const eh = updateEpHistory(OUT, hdate, details); if(eh) console.log("ep(무료/유료) history:", JSON.stringify(eh)); } catch(e){ console.error("ep history failed:", e.message); }
  try { const fh = updateFavHistory(OUT, hdate, details); if(fh) console.log("fav(관심수) history:", JSON.stringify(fh)); } catch(e){ console.error("fav history failed:", e.message); }
  fs.writeFileSync(path.join(OUT,"history.json"), JSON.stringify(hist));

  try { await collectEpisodes(details, updated); } catch(e){ console.error("episodes failed:", e.message); } // best-effort 백필
  try { const ec = await collectEpCounts(details, hdate); console.log("ep counts(회차별 댓글 수):", JSON.stringify(ec)); } catch(e){ console.error("ep counts failed:", e.message); }   // 매일 전 작품 회차별 댓글 수 + 누적

  const c=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,v.length]));
  const sc=s=>{let n=0,items=0;for(const pf of["web","mobile"])for(const cat in s[pf])for(const p in s[pf][cat]){n++;items+=s[pf][cat][p].length;}return{rankings:n,items};};
  console.log("done:", JSON.stringify({ web_wd:c(web_wd), app_wd:c(app_wd), comic:sc(s_comic), novel:sc(s_novel), details:Object.keys(details).length, histDates:hist.dates.length, histBases:Object.keys(hist.series).length }));
})().catch(e=>{ console.error("FAILED:",e); process.exit(1); });
