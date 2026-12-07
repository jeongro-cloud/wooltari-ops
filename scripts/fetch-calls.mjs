// 기업마당 접수 중 지원사업 · 행사 → support/calls.json
// GitHub Actions(.github/workflows/support-calls.yml)가 하루 여러 번 돌려 커밋한다. 의존성 없음(Node 20 fetch).
// 지역 · 적합도는 규칙으로만 정한다(AI 없음). 공개 공고만 다루고 내부 집행 정보는 넣지 않는다.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "support", "calls.json");
const UA = "Mozilla/5.0 (compatible; wooltari-ops support-calls)";
const PAGES = Number(process.env.PAGES || 20);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SIDO = ["서울", "부산", "대구", "인천", "광주", "대전", "울산", "세종", "경기", "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주"];
const SIDO_FULL = [
  ["서울특별시", "서울"], ["부산광역시", "부산"], ["대구광역시", "대구"], ["인천광역시", "인천"], ["광주광역시", "광주"], ["대전광역시", "대전"],
  ["울산광역시", "울산"], ["세종특별자치시", "세종"], ["경기도", "경기"], ["강원특별자치도", "강원"], ["강원도", "강원"], ["충청북도", "충북"],
  ["충청남도", "충남"], ["전북특별자치도", "전북"], ["전라북도", "전북"], ["전라남도", "전남"], ["경상북도", "경북"], ["경상남도", "경남"],
  ["제주특별자치도", "제주"], ["제주도", "제주"],
];
const SIDO_CODE = { "11": "서울", "21": "부산", "22": "대구", "23": "인천", "24": "광주", "25": "대전", "26": "울산", "29": "세종", "31": "경기", "32": "강원", "33": "충북", "34": "충남", "35": "전북", "36": "전남", "37": "경북", "38": "경남", "39": "제주" };

// 시군구 이름(지도와 같은 이름, 일반시의 구는 시로) → 시도
const topo = JSON.parse(fs.readFileSync(path.join(ROOT, "support", "municipalities.json"), "utf8"));
const MUNI = [];
for (const g of topo.objects[Object.keys(topo.objects)[0]].geometries) {
  const sido = SIDO_CODE[g.properties.code.slice(0, 2)];
  const name = g.properties.name.replace(/^(.+시).+구$/, "$1");
  if (sido && !MUNI.some((m) => m.sido === sido && m.name === name)) MUNI.push({ sido, name });
}

const stripTags = (s) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const iso = (s) => { const m = String(s ?? "").match(/(20\d{2})[.\-/]\s?(\d{1,2})[.\-/]\s?(\d{1,2})/); return m ? `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : null; };
const dates = (s) => { const all = [...String(s ?? "").matchAll(/20\d{2}[.\-/]\s?\d{1,2}[.\-/]\s?\d{1,2}/g)].map((m) => iso(m[0])); return { start: all[0] ?? null, end: all[1] ?? all[0] ?? null }; };

// ── 적합도 규칙(국내 · 수출 판로가 필요한 식품 제조사 기준) ──
const NOISE = /채용|공무직|기간제|직원\s*모집|인사발령|입찰|낙찰|개찰|매각|공매|임대|토지|건축|시험\s*(시행|합격)|합격자|면접|선정\s*결과|결과\s*(공고|발표|안내)|심사\s*결과|최종\s*선정|취소\s*공고|교육생|수강생|장학|주택|출산|양육/;
const FOOD = /식품|농식품|농산|수산|축산|가공|김치|장류|전통주|주류|음료|간편식|HMR|K-?푸드|케이푸드|먹거리|로컬푸드|6차\s*산업|농수산|농어업|어업|임산물|특산/;
const MARKET = /판로|유통|입점|박람회|전시회|판촉|마케팅|홍보|바이어|상담회|수출|해외|온라인\s*(몰|쇼핑|판매|입점)|라이브\s*커머스|홈쇼핑|팝업|바우처|브랜드|디자인|포장|패키지|인증|HACCP|물류/;
const NONFOOD = /의료기기|반도체|ICT|SW|소프트웨어|모빌리티|자동차|조선|기계|소재|부품|에너지|원전|방산|게임|콘텐츠|웹툰|섬유|의류|화장품|뷰티|바이오(?!.*식품)/i;

function fitOf(text, field) {
  if (NOISE.test(text)) return null;
  const food = FOOD.test(text), market = MARKET.test(text) || /내수|수출/.test(field ?? "");
  if (NONFOOD.test(text) && !food) return null;
  if (food && market) return "상";
  // 해외 특판 · 판촉 · 박람회 · 상담회 · 입점 지원은 품목을 안 밝혀도 식품 제조사가 바로 쓸 수 있다(식품 외 산업 전용은 위에서 이미 제외)
  if (/특판|판촉|박람회|전시회|상담회|입점/.test(text) && /해외|수출|미국|글로벌/.test(text)) return "상";
  if (market || food) return "중";
  if (/경영|기타/.test(field ?? "")) return "하";
  return null;
}

function regionOf(title, agency) {
  let sido = null;
  const pre = title.match(/^\s*[\[【(<]\s*([가-힣]{2,4})\s*[\]】)>]/);
  if (pre) sido = SIDO.find((s) => pre[1].startsWith(s)) ?? SIDO_FULL.find(([f]) => f.startsWith(pre[1]))?.[1] ?? null;
  const hay = `${title} ${agency ?? ""}`;
  if (!sido) for (const [full, s] of SIDO_FULL) if (hay.includes(full)) { sido = s; break; }
  if (!sido) for (const s of SIDO) if (new RegExp(`(^|[^가-힣])${s}(테크노파크|TP|경제진흥원|경제통상진흥원|창조경제혁신센터|도|시)?([^가-힣]|$)`).test(agency ?? "")) { sido = s; break; }
  let sigungu = null;
  const cands = MUNI.filter((m) => (!sido || m.sido === sido) && m.name.length >= 3 && hay.includes(m.name));
  if (cands.length === 1 || (cands.length > 1 && new Set(cands.map((c) => c.sido)).size === 1)) { sigungu = cands[0].name; sido = sido ?? cands[0].sido; }
  return { sido, sigungu };
}

async function get(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "ko" } });
      if (r.ok) return await r.text();
    } catch {}
    await sleep(1500);
  }
  throw new Error("fetch failed " + url);
}

const calls = new Map();
// 지원사업 목록 — 칸: 번호 · 분야 · 사업명 · 신청기간 · 소관부처 · 수행기관 · 등록일 · 조회수
for (let p = 1; p <= PAGES; p++) {
  const html = await get(`https://www.bizinfo.go.kr/sii/siia/selectSIIA200View.do?schEndAt=N&cpage=${p}`);
  const rows = html.match(/<tr>[\s\S]*?<\/tr>/gi) ?? [];
  let n = 0;
  for (const tr of rows) {
    const id = tr.match(/pblancId=(PBLN_\d+)/)?.[1];
    if (!id || calls.has(id)) continue;
    const tds = (tr.match(/<td[^>]*>[\s\S]*?<\/td>/gi) ?? []).map(stripTags);
    const title = stripTags(tr.match(/<a[^>]*>([\s\S]*?)<\/a>/i)?.[1] ?? "");
    if (!title) continue;
    n++;
    const field = tds[1] ?? "";
    const agency = [tds[4], tds[5]].filter((x) => x && x !== "-").join(" / ");
    const fit = fitOf(`${title} ${agency}`, field);
    if (!fit) continue;
    const d = dates(tds[3]);
    calls.set(id, { id, kind: "공고", title, field, agency, start: d.start, end: d.end, period: tds[3] ?? "", posted: iso(tds[6]), url: `https://www.bizinfo.go.kr/web/lay1/bbs/S1T122C128/AS/74/view.do?pblancId=${id}`, fit, ...regionOf(title, agency) });
  }
  if (!n) break;
  await sleep(700);
}
// 행사 목록 — 박람회 · 설명회 · 상담회
for (let p = 1; p <= 5; p++) {
  const html = await get(`https://www.bizinfo.go.kr/sie/siea/selectSIEA430View.do?cpage=${p}`);
  const rows = html.match(/<tr>[\s\S]*?<\/tr>/gi) ?? [];
  let n = 0;
  for (const tr of rows) {
    const id = tr.match(/eventInfoId=(EVEN_\d+)/)?.[1];
    if (!id || calls.has(id)) continue;
    const title = stripTags(tr.match(/<a[^>]*>([\s\S]*?)<\/a>/i)?.[1] ?? "");
    if (!title) continue;
    n++;
    const text = stripTags(tr);
    const fit = fitOf(text, "");
    if (!fit) continue;
    const d = dates(text.replace(title, " "));
    calls.set(id, { id, kind: "행사", title, field: "행사", agency: "", start: d.start, end: d.end, period: "", posted: null, url: `https://www.bizinfo.go.kr/sie/siea/selectSIEA430Detail.do?eventInfoId=${id}`, fit, ...regionOf(title, "") });
  }
  if (!n) break;
  await sleep(700);
}

// ── 올해 마감된 공고(지난 공고) — 마감 최근 순으로 넘기다 올해 1/1 이전이 나오면 멈춘다 ──
const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const yearStart = today.slice(0, 4) + "-01-01";
const past = new Map();
// 한 번에 PAST_PAR 쪽씩 나란히 받는다(한 해 치가 수백 쪽이라 한 쪽씩이면 Actions 제한 시간을 넘는다)
const PAST_MAX = Number(process.env.PAST_PAGES || 400), PAST_PAR = 6;
let pastDone = false;
for (let p0 = 1; p0 <= PAST_MAX && !pastDone; p0 += PAST_PAR) {
 const pages = await Promise.all(Array.from({ length: Math.min(PAST_PAR, PAST_MAX - p0 + 1) }, (_, i) =>
   get(`https://www.bizinfo.go.kr/sii/siia/selectSIIA200View.do?schEndAt=Y&cpage=${p0 + i}`).catch(() => "")));
 for (const html of pages) {
  if (!html) continue; // 받지 못한 쪽은 건너뛴다(끝으로 보지 않음)
  const rows = html.match(/<tr>[\s\S]*?<\/tr>/gi) ?? [];
  let n = 0, older = 0;
  for (const tr of rows) {
    const id = tr.match(/pblancId=(PBLN_\d+)/)?.[1];
    if (!id) continue;
    n++;
    const tds = (tr.match(/<td[^>]*>[\s\S]*?<\/td>/gi) ?? []).map(stripTags);
    const title = stripTags(tr.match(/<a[^>]*>([\s\S]*?)<\/a>/i)?.[1] ?? "");
    const d = dates(tds[3]);
    if (d.end && d.end < yearStart) { older++; continue; }
    if (!title || calls.has(id) || past.has(id)) continue;
    const field = tds[1] ?? "";
    const agency = [tds[4], tds[5]].filter((x) => x && x !== "-").join(" / ");
    const fit = fitOf(`${title} ${agency}`, field);
    if (!fit || fit === "하") continue;
    past.set(id, { id, kind: "공고", title, field, agency, start: d.start, end: d.end, period: tds[3] ?? "", posted: iso(tds[6]), url: `https://www.bizinfo.go.kr/web/lay1/bbs/S1T122C128/AS/74/view.do?pblancId=${id}`, fit, ...regionOf(title, agency) });
  }
  if (!n || older >= n) { pastDone = true; break; }
 }
 await sleep(500);
}

const list = [...calls.values()].filter((c) => !c.end || c.end >= today);
const pastList = [...past.values(), ...[...calls.values()].filter((c) => c.end && c.end < today && c.end >= yearStart)].sort((a, b) => (b.end || "").localeCompare(a.end || ""));
const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : null;
const prevIds = new Set((prev?.calls ?? []).map((c) => c.id));
const weekAgo = new Date(Date.now() + 9 * 3600e3 - 7 * 864e5).toISOString().slice(0, 10);
for (const c of list) c.isNew = !!((c.posted && c.posted >= weekAgo) || (prev ? !prevIds.has(c.id) : false));

// ── 공고 상세(상 · 중) — 사업개요 · 신청 방법 · 신청 사이트 · 문의처 · 해시태그 · 첨부. 받아 둔 것은 다시 받지 않는다 ──
const prevDetail = new Map([...(prev?.calls ?? []), ...(prev?.past ?? [])].filter((c) => c.detail).map((c) => [c.id, c.detail]));
const LABELS = ["소관부처·지자체", "사업수행기관", "신청기간", "사업개요", "사업신청 방법", "사업신청 사이트", "문의처"];
function parseDetail(html) {
  const body = html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "");
  const text = body.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|li|tr|div|dd|dt|h\d|th|td)>/gi, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n");
  const start = text.indexOf("소관부처·지자체");
  const end = text.indexOf("# 해시태그 목록", start);
  const seg = start >= 0 ? text.slice(start, end > 0 ? end : start + 6000) : "";
  const pick = (label) => {
    const i = seg.indexOf(label);
    if (i < 0) return "";
    let j = seg.length;
    for (const l of LABELS) { const k = seg.indexOf(l, i + label.length); if (k > 0 && k < j) j = k; }
    return seg.slice(i + label.length, j).replace(/\n/g, " \n").split("\n").map((s) => s.trim()).filter(Boolean).join("\n").trim();
  };
  const tagsSeg = end > 0 ? text.slice(end, text.indexOf("첨부파일", end) > 0 ? text.indexOf("첨부파일", end) : end + 800) : "";
  const tags = [...new Set((tagsSeg.match(/#([^\s#]+)/g) ?? []).map((t) => t.slice(1)).filter((t) => t !== "해시태그"))].slice(0, 20);
  const fileSeg = text.slice(text.indexOf("첨부파일"), text.indexOf("스크랩", text.indexOf("첨부파일")));
  const files = [...new Set((fileSeg.match(/[^\n]+\.(pdf|hwp|hwpx|docx?|xlsx?|zip)\b/gi) ?? []).map((s) => s.trim()))].slice(0, 8);
  const siteM = body.slice(body.indexOf("사업신청 사이트")).match(/href="(https?:\/\/[^"]+)"/i);
  return { overview: pick("사업개요").slice(0, 2500), how: pick("사업신청 방법").slice(0, 600), site: siteM ? siteM[1] : null, contact: pick("문의처").slice(0, 400), tags, files };
}
const needDetail = [...list, ...pastList].filter((c) => c.kind === "공고" && c.fit !== "하");
let fetched = 0;
for (const c of needDetail) {
  if (prevDetail.has(c.id)) { c.detail = prevDetail.get(c.id); continue; }
  if (!list.includes(c) && fetched > 150) continue; // 지난 공고는 여유가 있을 때만
  try { c.detail = parseDetail(await get(c.url)); fetched++; } catch { /* 다음 회에 */ }
  await sleep(400);
}

// ── AI 액션플랜 — ANTHROPIC_API_KEY 가 있을 때만(GitHub 저장소 비밀값). 접수 중 상 · 중 공고, 한 번에 최대 PLAN_MAX 건 ──
const PLANS = path.join(ROOT, "support", "plans.json");
const plans = fs.existsSync(PLANS) ? JSON.parse(fs.readFileSync(PLANS, "utf8")) : {};
let made = 0, planErr = null;
if (process.env.ANTHROPIC_API_KEY) {
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const client = new Anthropic();
  const PLAN_SCHEMA = {
    type: "object", additionalProperties: false,
    required: ["decision", "fit", "summary", "mainRisk", "applicant", "wooltariRole", "support", "timeline", "targets", "checks", "risks", "outreach"],
    properties: {
      decision: { type: "string", enum: ["추진", "조건부 추진", "보류", "제외"] },
      fit: { type: "string", enum: ["상", "중", "하"] },
      summary: { type: "string" }, mainRisk: { type: "string" },
      applicant: { type: "string", enum: ["울타리 직접", "제조사 신청 + 울타리 지원", "컨소시엄", "협·단체 경유"] },
      wooltariRole: { type: "string" },
      support: { type: "object", additionalProperties: false, required: ["rate", "max", "selfPay", "basis"], properties: { rate: { type: "string" }, max: { type: "string" }, selfPay: { type: "string" }, basis: { type: "string" } } },
      timeline: { type: "array", items: { type: "object", additionalProperties: false, required: ["date", "task", "owner"], properties: { date: { type: "string" }, task: { type: "string" }, owner: { type: "string" } } } },
      targets: { type: "array", items: { type: "object", additionalProperties: false, required: ["type", "why"], properties: { type: { type: "string" }, why: { type: "string" } } } },
      checks: { type: "array", items: { type: "string" } },
      risks: { type: "array", items: { type: "object", additionalProperties: false, required: ["level", "text"], properties: { level: { type: "string", enum: ["high", "warn"] }, text: { type: "string" } } } },
      outreach: { type: "object", additionalProperties: false, required: ["channel", "body"], properties: { channel: { type: "string", enum: ["카카오톡", "이메일"] }, body: { type: "string" } } },
    },
  };
  const SYSTEM = `너는 울타리(한국 식품 제조사의 상품을 국내 유통 채널과 미국으로 공급하는 소싱 회사)의 정부 · 지자체 지원사업 담당자다.
공고 하나를 읽고, 울타리와 협력 제조사가 이 공고로 무엇을 할지 실행 계획을 정해진 JSON 양식으로만 쓴다.
- decision: 추진(바로 진행) / 조건부 추진(자격 · 조건 확인 후) / 보류 / 제외.
- applicant: 누가 신청하는지. wooltariRole: 울타리가 맡을 일(판로 제공 · 서류 지원 · 판촉 운영 등).
- support: 지원율 · 업체당 한도 · 자부담 · 근거(공고 문장). 공고에 없으면 빈 글자 — 지어내지 않는다.
- timeline: 오늘부터 신청 마감까지 날짜(YYYY-MM-DD) · 할 일 · 담당(울타리 MD / 제조사 / 정산 담당). 3~6줄.
- targets: 이 공고를 알릴 제조사 유형(지역 · 품목 · 규모)과 이유. 특정 회사 이름은 쓰지 않는다. 1~4개.
- checks: 신청 전 확인할 자격 · 서류. risks: high = 놓치면 신청 불가, warn = 주의.
- outreach: 제조사에게 보낼 안내문 초안(5~7줄, 존댓말, 마감일 포함, 서명 「울타리 담당 MD 드림」).
문장은 짧고 명사형 · ~함 으로 끝낸다.`;
  const queue = list.filter((c) => c.kind === "공고" && c.fit !== "하" && !plans[c.id]).sort((a, b) => (a.fit === "상" ? 0 : 1) - (b.fit === "상" ? 0 : 1) || (a.end || "9999").localeCompare(b.end || "9999"));
  for (const c of queue.slice(0, Number(process.env.PLAN_MAX || 40))) {
    const d = c.detail || {};
    const text = [`오늘: ${today}`, `제목: ${c.title}`, `분야: ${c.field}`, `기관: ${c.agency}`, `지역: ${c.sido || "전국"} ${c.sigungu || ""}`, `신청기간: ${c.period || (c.start || "") + " ~ " + (c.end || "")}`,
      `사업개요:\n${d.overview || "(본문 없음)"}`, `신청 방법: ${d.how || ""}`, `문의처: ${d.contact || ""}`, `해시태그: ${(d.tags || []).join(", ")}`, `첨부: ${(d.files || []).join(", ")}`].join("\n");
    try {
      const r = await client.beta.messages.create({
        model: "claude-opus-5-5", max_tokens: 8000,
        betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
        output_config: { effort: "low", format: { type: "json_schema", schema: PLAN_SCHEMA } },
        system: SYSTEM, messages: [{ role: "user", content: text }],
      });
      if (r.stop_reason === "refusal") continue;
      const block = r.content.find((b) => b.type === "text");
      if (!block) continue;
      plans[c.id] = { plan: JSON.parse(block.text), model: r.model, at: new Date().toISOString() };
      made++;
    } catch (e) { planErr = e?.message || String(e); if (/rate|429|credit|auth|401|403/i.test(planErr)) break; }
  }
  const keep = new Set([...list, ...pastList].map((c) => c.id));
  for (const id of Object.keys(plans)) if (!keep.has(id)) delete plans[id];
  fs.writeFileSync(PLANS, JSON.stringify(plans));
}

const strip = (arr) => JSON.stringify(arr.map(({ isNew, ...c }) => c));
const same = prev && strip(prev.calls) === strip(list) && JSON.stringify(prev.past ?? []) === JSON.stringify(pastList);
const out = { updatedAt: same ? prev.updatedAt : new Date().toISOString(), source: "기업마당(bizinfo.go.kr) 지원사업 · 행사", count: list.length, calls: list, past: pastList };
fs.writeFileSync(OUT, JSON.stringify(out));
console.log(`접수 중 ${list.length}건 (상 ${list.filter((c) => c.fit === "상").length} · 중 ${list.filter((c) => c.fit === "중").length} · 하 ${list.filter((c) => c.fit === "하").length}) · 올해 지난 공고 ${pastList.length}건 · 상세 새로 ${fetched}건 · AI 플랜 새로 ${made}건${process.env.ANTHROPIC_API_KEY ? "" : "(키 없음 — 건너뜀)"}${planErr ? " · 오류: " + planErr : ""}${same ? " — 공고 변경 없음" : ""}`);
