import { loadMany, build, byDay, addDays, FIELD_LABEL, OrderFileError } from "./engine.js";
import { sampleCsv } from "./sample.js";

const $ = id => document.getElementById(id);
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; };
const won = n => `${Math.round(n).toLocaleString("ko-KR")}원`;
const short = n => (Math.abs(n) >= 1e8 ? `${+(n / 1e8).toFixed(1)}억` : Math.abs(n) >= 1e5 ? `${Math.round(n / 1e4).toLocaleString("ko-KR")}만` : Math.abs(n) >= 1e4 ? `${+(n / 1e4).toFixed(1)}만` : `${Math.round(n)}`);
const pctText = p => (p === null ? "비교할 값 없음" : `${p > 0 ? "+" : ""}${Math.round(p)}%`);
const dayName = d => { const t = new Date(d + "T00:00:00"); return `${t.getFullYear()}년 ${t.getMonth() + 1}월 ${t.getDate()}일 ${"일월화수목금토"[t.getDay()]}요일`; };
const md = d => `${+d.slice(5, 7)}/${+d.slice(8)}`;
const localToday = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; };

let files = [], data = null, days = null, current = null, demo = false, mapIndex = 0, pending = []; // pending: 열을 고르는 중인 파일 묶음

function count(name) { // 이름만 센다. 파일 이름이나 금액은 보내지 않는다
  try { window.goatcounter?.count?.({ path: name, title: name, event: true }); } catch { /* 집계가 막혀도 기능은 그대로 */ }
}
function say(msg) { $("status").textContent = msg || ""; }
function show(id) { for (const k of ["start", "mapping", "report"]) $(k).hidden = k !== id; }

// ---------- 파일 ----------
async function addFiles(list) {
  const picked = [...list];
  if (!picked.length) return;
  say("파일을 읽고 있습니다.");
  const before = demo ? [] : files;
  const added = [];
  for (const f of picked) added.push({ name: f.name, buf: await f.arrayBuffer(), override: null });
  await run([...before, ...added], false);
}

async function run(next, isDemo) {
  try {
    const d = await loadMany(next);
    files = next; data = d; demo = isDemo; days = byDay(d.rows);
    const all = [...days.keys()].sort(), today = localToday();
    let target = d.lastCommon;
    if (target >= today) target = all.filter(x => x < today).at(-1) || target; // 오늘은 아직 끝나지 않았다
    say("");
    askSame(isDemo);
    show("report"); // 먼저 보여야 그래프 폭을 잴 수 있다
    render(target);
    $("r-title").focus({ preventScroll: true });
    scrollTo(0, 0);
    count(isDemo ? "report-demo" : "report-made");
  } catch (err) {
    if (!(err instanceof OrderFileError)) console.error(err);
    if (err.detail) { say(""); openMapping(next, err.fileIndex ?? 0, err.detail, err.message); return; }
    say(err instanceof OrderFileError ? err.message : "파일을 읽지 못했습니다. 다른 파일로 시도해 주세요.");
    $("status").scrollIntoView({ block: "center" });
  }
}

function openMapping(list, i, d, why) {
  pending = list; mapIndex = i;
  $("map-why").textContent = (list.length > 1 ? `${list[i].name}: ` : "") + why;
  const box = $("map-fields");
  box.replaceChildren();
  for (const key of Object.keys(FIELD_LABEL)) {
    const need = ["date", "product", "amount"].includes(key);
    const label = el("label", "", FIELD_LABEL[key] + (need ? "" : " (없으면 비워 두세요)"));
    const s = el("select"); s.dataset.key = key;
    s.append(new Option(need ? "골라 주세요" : "없음", ""));
    d.header.forEach((h, k) => { if (h) s.append(new Option(h, k)); });
    const guess = d.cols[key] ?? (key === "amount" && d.orderLevel?.length ? d.header.indexOf(d.orderLevel[0]) : undefined);
    if (guess !== undefined) s.value = String(guess);
    label.append(s); box.append(label);
  }
  if (d.orderLevel?.length) $("map-why").textContent += ` "${d.orderLevel[0]}"이 주문 전체 금액이면 상품이 여러 개인 주문이 여러 번 더해집니다. 상품 줄마다의 금액인지 확인해 주세요.`;
  show("mapping");
  $("map-title").focus();
}

$("map-go").onclick = () => {
  const o = {};
  for (const s of $("map-fields").querySelectorAll("select")) o[s.dataset.key] = s.value === "" ? null : +s.value;
  const miss = ["date", "product"].filter(k => o[k] === null);
  if (miss.length) { say(`${miss.map(k => FIELD_LABEL[k]).join(", ")} 열을 골라 주세요.`); return; }
  run(pending.map((f, i) => (i === mapIndex ? { ...f, override: o } : f)), false);
};
$("map-cancel").onclick = () => { say(""); if (data) show("report"); else reset(); };

// ---------- 리포트 ----------
const change = (p, label) => {
  const s = el("span", "", `${label} `);
  s.append(el("span", p === null || Math.round(p) === 0 ? "" : p > 0 ? "up" : "down", p === null ? "비교할 값 없음" : `${p > 0 ? "▲" : p < 0 ? "▼" : ""} ${Math.abs(Math.round(p))}%`));
  return s;
};

function render(target) {
  current = build(days, target);
  const s = current, avg = `최근 ${s.weekDays || 7}일 평균보다`;
  $("demo").hidden = !demo;
  $("r-title").textContent = `${dayName(s.date)} 매출`;
  const notes = [];
  if (s.date >= localToday()) notes.push("오늘 주문은 아직 다 들어오지 않았을 수 있습니다.");
  if (s.weekDays < 7) notes.push(`비교할 날이 ${s.weekDays}일뿐입니다. 8일 이상의 주문을 올리면 더 정확합니다.`);
  if (data.warnings.length) notes.push(`이 파일에서 확인할 점이 ${data.warnings.length}개 있습니다. 맨 아래를 봐 주세요.`);
  $("r-note").textContent = notes.join(" "); $("r-note").hidden = !notes.length;

  const sel = $("day");
  sel.replaceChildren(...[...days.keys()].sort().reverse().map(d => new Option(dayName(d), d)));
  sel.value = s.date;

  const head = $("head"); head.replaceChildren();
  const cell = (k, v, cls) => { const d = el("div", cls); d.append(el("span", "k", k), el("span", "v", v)); head.append(d); return d; };
  const m = cell("매출", won(s.sales), "main"), c = el("span", "c");
  c.append(change(s.vsPrev, "전날보다"), change(s.vsWeek, avg)); m.append(c);
  cell("주문", `${s.orders.toLocaleString("ko-KR")}건`);
  cell("객단가", won(s.aov));

  const al = $("alerts"); al.replaceChildren();
  if (!s.weekDays) al.append(el("p", "rest", "지난 주문이 없어 비교하지 못했습니다."));
  else if (!s.alerts.length) al.append(el("p", "rest", "평소와 크게 다른 상품이나 채널이 없습니다."));
  for (const a of s.alerts.slice(0, 8)) {
    const r = el("div", "alert");
    r.append(el("span", a.type === "drop" ? "down" : "up", `${a.type === "drop" ? "▼" : "▲"} ${Math.abs(Math.round(a.change))}%`),
      el("span", "", a.kind === "채널" ? `${a.name} 채널` : a.name), el("small", "", `이날 ${won(a.today)} · 평소 하루 ${won(a.avg7)}`));
    al.append(r);
  }
  if (s.alerts.length > 8) al.append(el("p", "rest", `변화가 큰 8개만 보여 줍니다. 모두 ${s.alerts.length}개입니다.`));

  bars($("products"), s.products, 5, s.sales); bars($("channels"), s.channels, 5, s.sales);
  chart(s.trend);

  const ws = [...data.warnings];
  const cancelled = data.infos.reduce((a, i) => a + i.cancelled, 0);
  if (cancelled) ws.unshift(`파일 전체에서 취소와 반품으로 표시된 ${cancelled.toLocaleString("ko-KR")}줄을 매출에서 뺐습니다.`);
  ws.push("쇼핑몰 화면의 같은 날 매출과 맞는지 한 번 비교해 보세요.");
  $("warns").replaceChildren(...ws.map(w => el("li", "", w)));
  const cols = $("columns"); cols.replaceChildren();
  data.infos.forEach((info, i) => {
    const p = el("p", "", `${files.length > 1 ? files[i].name + " · " : ""}읽은 열: ${Object.entries(FIELD_LABEL).filter(([k]) => info.columns[k]).map(([k, l]) => `${l} = ${info.columns[k]}`).join(", ")}  `);
    if (!demo) { const b = el("button", "no-print", "열 바꾸기"); b.type = "button"; b.onclick = () => openMapping(files, i, { header: info.header, cols: info.cols }, "지금 쓰는 열입니다. 다르면 바꿔 주세요."); p.append(b); }
    cols.append(p);
  });
}

function bars(box, list, n, sum) {
  box.replaceChildren();
  const max = Math.max(...list.map(x => x[1]), 1);
  for (const [name, v] of list.slice(0, n)) {
    const r = el("div", "item"), num = el("span", "n", won(v));
    num.append(el("span", "share", sum > 0 ? `${Math.round((v / sum) * 100)}%` : ""));
    const t = el("span", "track"), f = el("span", "fill"); f.style.width = `${Math.max(0, (v / max) * 100)}%`; t.append(f);
    r.append(el("span", "", name), num, t); box.append(r);
  }
  if (list.length > n) box.append(el("p", "rest", `그 밖에 ${list.length - n}개 ${won(list.slice(n).reduce((a, x) => a + x[1], 0))}`));
}

function nice(max) { // 눈금 3칸이 딱 떨어지는 최댓값
  const raw = Math.max(max, 1) / 3, p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map(k => k * p).find(k => k >= raw) * 3;
}

function chart(trend) {
  const box = $("chart"), NS = "http://www.w3.org/2000/svg";
  const W = Math.max(280, box.clientWidth || 780), H = W < 520 ? 190 : 230, L = 52, R = 14, T = 22, B = 26;
  $("trend-title").textContent = `최근 ${trend.length}일 매출`;
  const top = nice(Math.max(...trend.map(p => p.sales))), low = Math.min(0, ...trend.map(p => p.sales));
  const x = i => (trend.length === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (trend.length - 1));
  const y = v => T + ((top - v) / (top - low)) * (H - T - B);
  const s = (n, a, t) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (t !== undefined) e.textContent = t; svg.append(e); return e; };
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.setAttribute("role", "img");
  const last = trend.at(-1);
  svg.setAttribute("aria-label", `${md(trend[0].date)}부터 ${md(last.date)}까지 하루 매출. 마지막 날 ${won(last.sales)}`);
  for (let k = 0; k <= 3; k++) { const v = (top * k) / 3; s("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: k ? "grid" : "base" }); s("text", { x: L - 8, y: y(v) + 4, "text-anchor": "end" }, k ? short(v) : "0"); }
  const ticks = W < 520 ? 3 : 5, idx = new Set(Array.from({ length: Math.min(ticks, trend.length) }, (_, k) => Math.round((k * (trend.length - 1)) / Math.max(1, Math.min(ticks, trend.length) - 1))));
  for (const i of idx) s("text", { x: x(i), y: H - 6, "text-anchor": trend.length > 1 && i === trend.length - 1 ? "end" : "middle" }, md(trend[i].date));
  s("polyline", { points: trend.map((p, i) => `${x(i).toFixed(1)},${y(p.sales).toFixed(1)}`).join(" "), class: "line" });
  const cross = s("line", { y1: T, y2: H - B, class: "cross", visibility: "hidden" });
  const dot = s("circle", { cx: x(trend.length - 1), cy: y(last.sales), r: 5, class: "dot" });
  s("text", { x: x(trend.length - 1), y: y(last.sales) - 11, "text-anchor": trend.length > 1 ? "end" : "middle", class: "end" }, short(last.sales) + "원");
  box.replaceChildren(svg);

  const tip = $("tip");
  let at = trend.length - 1;
  const point = i => {
    at = Math.max(0, Math.min(trend.length - 1, i));
    const p = trend[at], r = svg.getBoundingClientRect(), k = r.width / W;
    dot.setAttribute("cx", x(at)); dot.setAttribute("cy", y(p.sales));
    cross.setAttribute("x1", x(at)); cross.setAttribute("x2", x(at)); cross.setAttribute("visibility", "visible");
    tip.replaceChildren(el("b", "", won(p.sales)), dayName(p.date)); tip.hidden = false;
    const left = r.left + x(at) * k;
    tip.style.left = `${Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, left - tip.offsetWidth / 2)) + scrollX}px`;
    tip.style.top = `${r.top + y(p.sales) * k - tip.offsetHeight - 14 + scrollY}px`;
  };
  const off = () => { tip.hidden = true; cross.setAttribute("visibility", "hidden"); dot.setAttribute("cx", x(trend.length - 1)); dot.setAttribute("cy", y(last.sales)); at = trend.length - 1; };
  box.tabIndex = 0; box.setAttribute("aria-label", "하루 매출 그래프. 왼쪽과 오른쪽 화살표로 날짜를 옮깁니다.");
  box.setAttribute("role", "group");
  box.onpointermove = box.onpointerdown = e => { const r = svg.getBoundingClientRect(); point(Math.round((((e.clientX - r.left) / r.width) * W - L) / ((W - L - R) / Math.max(1, trend.length - 1)))); };
  box.onpointerleave = box.onblur = off;
  box.onkeydown = e => { if (e.key === "ArrowLeft") point(at - 1); else if (e.key === "ArrowRight") point(at + 1); else if (e.key === "Escape") off(); else return; e.preventDefault(); };

  const t = el("table"), h = el("tr"); h.append(el("th", "", "날짜"), el("th", "n", "매출")); t.append(h);
  for (const p of [...trend].reverse()) { const r = el("tr"); r.append(el("td", "", dayName(p.date)), el("td", "n", won(p.sales))); t.append(r); }
  $("trend-table").replaceChildren(t);
}

function summary() {
  const s = current, out = [`${dayName(s.date)} 매출 ${won(s.sales)}`, `전날보다 ${pctText(s.vsPrev)}, 최근 ${s.weekDays || 7}일 평균보다 ${pctText(s.vsWeek)}`, `주문 ${s.orders}건, 객단가 ${won(s.aov)}`];
  for (const a of s.alerts.slice(0, 3)) out.push(`${a.type === "drop" ? "▼" : "▲"} ${a.name}${a.kind === "채널" ? " 채널" : ""} ${pctText(a.change)} (이날 ${won(a.today)}, 평소 ${won(a.avg7)})`);
  if (s.products[0]) out.push(`가장 많이 팔린 상품: ${s.products[0][0]} ${won(s.products[0][1])}`);
  if (demo) out.push("(가상 데이터로 만든 예시)");
  return out.join("\n");
}

function reset() { files = []; data = days = current = null; demo = false; $("file").value = ""; say(""); show("start"); scrollTo(0, 0); }

// ---------- 연결 ----------
$("file").onchange = async e => { const f = [...e.target.files]; e.target.value = ""; await addFiles(f); };
$("try").onclick = () => run([{ name: "예시.csv", buf: new TextEncoder().encode(sampleCsv(addDays(localToday(), -1))).buffer, override: null }], true);
$("day").onchange = e => render(e.target.value);
$("add").onclick = () => $("file").click();
$("reset").onclick = reset;
$("print").onclick = () => print();
$("copy").onclick = async () => {
  const b = $("copy");
  try { await navigator.clipboard.writeText(summary()); b.textContent = "복사했습니다"; } catch { b.textContent = "복사하지 못했습니다"; }
  setTimeout(() => { b.textContent = "요약 복사"; }, 1800);
};
for (const b of document.querySelectorAll("[data-want]")) b.onclick = () => {
  if (b.getAttribute("aria-pressed") === "true") return;
  b.setAttribute("aria-pressed", "true"); count(`report-want-${b.dataset.want}`);
  $("want-done").textContent = "알려 주셔서 고맙습니다. 누른 횟수만 세고 다른 정보는 받지 않습니다.";
};
const SAME = {
  yes: "알려 주셔서 고맙습니다.",
  more: "알려 주셔서 고맙습니다. 주문 상태 열이 없는 파일이면 취소와 반품이 매출에 남아 있을 수 있습니다. 쇼핑몰 화면의 매출이 할인이나 배송비를 어떻게 계산하는지도 확인해 주세요.",
  less: "알려 주셔서 고맙습니다. 리포트는 취소와 반품을 뺀 금액입니다. 쇼핑몰 화면이 이를 포함하는지, 배송비를 더하는지, 날짜 기준이 주문일인지 결제일인지 확인해 주세요.",
};
const sameButtons = document.querySelectorAll("[data-same]");
function askSame(isDemo) { // 새 파일을 읽으면 다시 묻는다. 예시에는 묻지 않는다
  $("same").hidden = isDemo; $("same-done").textContent = "";
  for (const b of sameButtons) { b.setAttribute("aria-pressed", "false"); b.disabled = false; }
}
for (const b of sameButtons) b.onclick = () => {
  if (b.getAttribute("aria-pressed") === "true") return;
  b.setAttribute("aria-pressed", "true"); count(`report-same-${b.dataset.same}`);
  for (const other of sameButtons) other.disabled = other !== b;
  $("same-done").textContent = SAME[b.dataset.same];
};
let depth = 0;
addEventListener("dragenter", e => { e.preventDefault(); depth++; $("drop").classList.add("over"); });
addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; $("drop").classList.remove("over"); } });
addEventListener("dragover", e => e.preventDefault());
addEventListener("drop", e => { e.preventDefault(); depth = 0; $("drop").classList.remove("over"); addFiles(e.dataTransfer.files); });
let width = innerWidth;
addEventListener("resize", () => { if (innerWidth !== width) { width = innerWidth; if (current && !$("report").hidden) chart(current.trend); } });
