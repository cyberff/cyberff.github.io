// 주문 파일 읽기와 매출 계산. 모두 브라우저 안에서 돈다. 네트워크를 쓰지 않는다.
// 계산 규칙은 products/b1-daily-report/orders_io.py, daily_report.py와 같다.
// 바꿀 때는 두 곳을 함께 바꾸고 products/b1-daily-report/web_parity.py로 비교한다.

export class OrderFileError extends Error {
  constructor(message, detail) { super(message); this.detail = detail || null; }
}

const ALIASES = {
  date: ["date", "결제일시", "결제일", "결제일자", "주문일시", "주문일", "주문일자", "주문시각", "판매일", "판매일자", "날짜", "일자"],
  order_id: ["order_id", "주문번호", "주문id", "묶음주문번호", "상품주문번호"],
  product: ["product", "상품명", "노출상품명", "등록상품명", "제품명", "품목명", "품명"],
  qty: ["qty", "수량", "주문수량", "구매수량", "판매수량", "구매수(수량)"],
  unit_price: ["unit_price", "단가", "판매단가", "상품단가", "개당판매가격"],
  amount: ["amount", "최종상품별총주문금액", "상품별총주문금액", "결제액", "상품결제금액", "판매금액", "매출액", "매출", "금액"],
  channel: ["channel", "판매채널", "채널", "쇼핑몰", "쇼핑몰명", "판매처", "마켓"],
  status: ["status", "주문상태", "상태"],
};
const ORDER_LEVEL = ["총결제금액", "결제금액", "총주문금액", "주문금액", "합계", "합계금액"];
const CANCEL = ["취소", "반품", "환불"];
const KEEP_WORD = ["철회", "거부", "거절"];
const KEEP = /(취소|반품|환불)(요청|신청|접수|처리)?(철회|거부|거절)/; // 취소 낱말 바로 뒤에 붙을 때만 살아 있는 주문
const DONE = /(취소|반품|환불)(처리)?완료(?!철회)/; // "반품완료(수취거부)"는 끝난 반품이다
const UNPAID = /^(?:(무통장)?(입금|결제)(전|대기|대기중|예정|확인중)|미(입금|결제)|unpaid|payment(waiting|pending)|(pending|awaiting)payment)$/; // 아직 돈을 받지 않은 주문
const EN_CANCEL = /cancel|refund|return/; // Cancelled, Refunded, CANCEL_REQUEST, RETURN_REJECT
const EN_KEEP = /^(not?|non|un)-?(cancel|refund|return)|^(?!.*(cancell?ed|refunded|returned)).*(reject|withdraw|denied|declined)/; // "cancelled (refund rejected)"는 취소다
const PARTIAL = /부분|일부|partial/; // 얼마를 돌려줬는지 알 수 없다
const SHORT_ID = /^\d(\.\d+)?e\+\d+$/i; // 엑셀이 줄여 버린 주문번호
const LONG_ID = /^[0-9]{16,}$/; // 엑셀은 숫자를 15자리까지만 지킨다. 그 뒤는 0이 된다
const LINE_ID = ["상품주문번호", "품목별주문번호", "상품별주문번호", "orderitemid"]; // 상품 줄마다 다른 번호
const SHORT_LINE = 8; // 이보다 짧은 줄 번호(1, 2, 3)는 주문마다 되풀이될 수 있어 줄을 빼는 근거로 쓰지 않는다
const EMPTY_ID = /^[-–—_.·*/0\s]*$/; // "-"나 0만 적힌 칸은 번호가 없는 것이다
const OPTION = ["옵션", "option", "sku", "상품코드", "상품번호", "품목코드", "바코드"]; // 이 값이 다르면 다른 상품이다
const KEEP_EXACT = new Set([
  ...CANCEL.flatMap(c => ["없음", "아님", "안함", "불가"].map(s => c + s)), ...CANCEL.map(c => "미" + c)]);
const YES = new Set(["y", "yes", "true", "1", "1.0", "예", "o"]);
const NO = new Set(["", "n", "no", "false", "0", "0.0", "아니오", "아니요", "x", "-", "정상", "해당없음", "없음"]);
const DROP = 0.5, SURGE = 1.8, OFTEN = 3; // OFTEN: 최근 7일 중 이만큼은 팔려야 상품의 변화를 알린다
const MAX_FILE = 30 * 1024 * 1024, MAX_INFLATED = 400 * 1024 * 1024;

export const FIELD_LABEL = {
  date: "날짜", product: "상품명", amount: "상품 줄마다의 금액", order_id: "주문번호", channel: "판매 채널", status: "주문 상태",
};

const text = v => (v === null || v === undefined ? "" : String(v));
export const norm = v => text(v).replace(/[\s_]+/g, "").toLowerCase();
const N_ALIASES = Object.fromEntries(Object.entries(ALIASES).map(([k, v]) => [k, v.map(norm)]));

// ---------- 값 바꾸기 ----------
const pad = n => String(n).padStart(2, "0");
const iso = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
export const addDays = (s, n) => iso(new Date(Date.parse(s + "T00:00:00Z") + n * 864e5));

export function toDate(v, date1904 = false) {
  if (typeof v === "boolean") return null;
  if (typeof v === "number" && v >= 20000 && v < 80000) { // 엑셀 날짜는 날수로 저장된다
    const days = Math.floor(v + 1e-8) + (date1904 ? 1462 : 0);
    return iso(new Date(Date.UTC(1899, 11, 30) + days * 864e5));
  }
  const s = text(v).trim();
  const m = s.match(/^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})(?!\d)/) || s.match(/^(\d{4})(\d{2})(\d{2})(?:\d{6})?$/);
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return y >= 1000 && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? iso(t) : null;
}

export function toNum(v) {
  if (typeof v === "boolean") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = text(v).replace(/[,\s원₩개]/g, "");
  if (/^\(\d+(\.\d+)?\)$/.test(s)) s = "-" + s.slice(1, -1);
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

// ---------- 엑셀(.xlsx) ----------
async function inflate(bytes, limit) {
  if (typeof DecompressionStream === "undefined") throw new OrderFileError("이 브라우저는 엑셀을 열 수 없습니다. 최신 크롬, 엣지, 사파리를 쓰거나 CSV로 저장해 올려 주세요.");
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) { reader.cancel(); throw new OrderFileError("파일 안의 내용이 너무 큽니다. 기간을 나눠 올려 주세요."); }
    parts.push(value);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

async function unzip(buf) {
  const b = new Uint8Array(buf), dv = new DataView(buf);
  let e = b.length - 22;
  while (e >= 0 && e > b.length - 65558 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0 || dv.getUint32(e, true) !== 0x06054b50) throw new Error("zip end not found");
  const count = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  const files = new Map(), dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("zip entry broken");
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    files.set(dec.decode(b.subarray(p + 46, p + 46 + nl)).replace(/^\//, ""), { method, csize, off });
    p += 46 + nl + xl + cl;
  }
  return async name => {
    const f = files.get(name);
    if (!f) return null;
    const start = f.off + 30 + dv.getUint16(f.off + 26, true) + dv.getUint16(f.off + 28, true);
    const raw = b.subarray(start, start + f.csize);
    if (f.method !== 0 && f.method !== 8) throw new Error("zip method");
    return dec.decode(f.method === 0 ? raw : await inflate(raw, MAX_INFLATED));
  };
}

const ENT = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const unxml = s => s
  .replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => (h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(+d) : ENT[n] ?? m))
  .replace(/_x([0-9A-F]{4})_/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
const attr = (s, name) => { const m = s.match(new RegExp(`(?:^|\\s)(?:\\w+:)?${name}="([^"]*)"`)); return m ? unxml(m[1]) : null; };
const tText = s => [...s.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, "").matchAll(/<(?:\w+:)?t\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?t>)/g)].map(m => unxml(m[1] || "")).join("");

function colIndex(ref) {
  let n = 0;
  for (const c of ref) { const k = c.charCodeAt(0) - 64; if (k < 1 || k > 26) break; n = n * 26 + k; }
  return n - 1;
}

function parseSheet(xml, shared) {
  const rows = [], at = new Map(); // at: 엑셀 행 번호 → 배열 위치
  let num = 0;
  for (const r of xml.matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const row = [];
    let next = 0;
    for (const c of (r[2] || "").matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const ref = attr(c[1], "r"), t = attr(c[1], "t") || "n", body = c[2] || "";
      const i = ref ? colIndex(ref) : next;
      next = i + 1;
      let v = null;
      if (t === "inlineStr") v = tText(body);
      else {
        const m = body.match(/<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/);
        if (m) {
          const raw = unxml(m[1]);
          if (t === "s") v = shared[+raw] ?? null;
          else if (t === "b") v = raw === "1";
          else if (t === "n") { const n = Number(raw); v = Number.isFinite(n) && (!Number.isInteger(n) || Number.isSafeInteger(n)) ? n : raw; } // 긴 주문번호는 글자로 둔다
          else v = raw;
        }
      }
      while (row.length < i) row.push(null);
      row[i] = v;
    }
    num = Number(attr(r[1], "r")) || num + 1;
    at.set(num, rows.length);
    rows.push(row);
  }
  // 세로로 병합된 칸: 행 → (열 → 값이 들어 있는 맨 윗행)
  rows.merged = new Map();
  for (const m of xml.matchAll(/<(?:\w+:)?mergeCell\b[^>]*\bref="([A-Z]+)(\d+):[A-Z]+(\d+)"/g)) {
    const c = colIndex(m[1]), top = at.get(+m[2]);
    if (top === undefined) continue;
    for (let n = +m[2] + 1; n <= Math.min(+m[3], num); n++) {
      const i = at.get(n);
      if (i === undefined) continue;
      if (!rows.merged.has(i)) rows.merged.set(i, new Map());
      rows.merged.get(i).set(c, top);
    }
  }
  return rows;
}

async function readXlsx(buf) {
  let sheets = [], date1904 = false;
  try {
    const open = await unzip(buf);
    const wb = await open("xl/workbook.xml"), rels = await open("xl/_rels/workbook.xml.rels");
    if (!wb || !rels) throw new Error("not a workbook");
    date1904 = /date1904="(1|true)"/.test(wb);
    const target = new Map([...rels.matchAll(/<(?:\w+:)?Relationship\b([^>]*)>/g)].map(m => [attr(m[1], "Id"), attr(m[1], "Target")]));
    const path = t => (t.startsWith("/") ? t.slice(1) : "xl/" + t.replace(/^\.\//, ""));
    const ss = [...target.values()].find(t => /sharedStrings\.xml$/i.test(t));
    const ssXml = ss ? await open(path(ss)) : null;
    const shared = ssXml ? [...ssXml.matchAll(/<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)].map(m => tText(m[1] || "")) : [];
    for (const m of wb.matchAll(/<(?:\w+:)?sheet\b([^>]*)>/g)) {
      const t = target.get(attr(m[1], "id"));
      if (!t || !/worksheets\//i.test(t)) continue;
      const xml = await open(path(t));
      if (xml) sheets.push(parseSheet(xml, shared));
    }
  } catch (err) {
    if (err instanceof OrderFileError) throw err;
    throw new OrderFileError("엑셀 파일을 열 수 없습니다. 엑셀에서 열어 .xlsx로 다시 저장해 주세요.");
  }
  sheets = sheets.filter(s => s.length);
  if (!sheets.length) throw new OrderFileError("엑셀 파일에 내용이 없습니다.");
  let best = sheets[0], score = findHeader(best)[1];
  for (const s of sheets.slice(1)) { const k = findHeader(s)[1]; if (k > score) { best = s; score = k; } }
  return { table: best, date1904, merged: best.merged };
}

// ---------- CSV ----------
export function parseCsv(s, delim) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"' && cell === "") q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

async function readTable(buf) {
  const b = new Uint8Array(buf);
  if (b.length > MAX_FILE) throw new OrderFileError("파일이 30MB보다 큽니다. 기간을 나눠 올려 주세요.");
  if (b[0] === 0x50 && b[1] === 0x4b) return readXlsx(buf); // 이름이 아니라 내용으로 판단한다
  if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) throw new OrderFileError("암호가 걸린 엑셀이거나 옛 .xls 파일입니다. 엑셀에서 열어 암호를 풀고 .xlsx로 다시 저장해 주세요.");
  let s = null;
  for (const enc of ["utf-8", "euc-kr"]) { try { s = new TextDecoder(enc, { fatal: true }).decode(b); break; } catch { /* 다음 인코딩 */ } }
  if (s === null) throw new OrderFileError("글자를 읽을 수 없습니다. 엑셀에서 .xlsx로 다시 저장해 주세요.");
  s = s.replace(/^﻿/, "");
  if (/^\s*<(html|!doctype|table|meta)/i.test(s)) throw new OrderFileError("확장자만 엑셀인 웹 문서입니다. 엑셀에서 열어 .xlsx로 다시 저장해 주세요.");
  const first = s.split("\n", 1)[0];
  const delim = [",", "\t", ";"].reduce((a, d) => (first.split(d).length > first.split(a).length ? d : a));
  const table = parseCsv(s, delim);
  if (!table.length) throw new OrderFileError("파일에 내용이 없습니다.");
  return { table, date1904: false, merged: new Map() };
}

// ---------- 열 찾기 ----------
function findHeader(rows) {
  let best = 0, score = 0;
  rows.slice(0, 15).forEach((r, i) => {
    const cells = new Set(Array.from(r, norm));
    const n = Object.values(N_ALIASES).filter(al => al.some(a => cells.has(a))).length;
    if (n > score) { best = i; score = n; }
  });
  return [best, score];
}

function matchColumns(header, override) {
  const names = Array.from(header, norm), cols = {};
  for (const [key, al] of Object.entries(N_ALIASES)) { const a = al.find(x => names.includes(x)); if (a) cols[key] = names.indexOf(a); }
  for (const [key, i] of Object.entries(override || {})) { if (i === null) delete cols[key]; else cols[key] = i; }
  const missing = ["date", "product"].filter(k => !(k in cols));
  if (!("amount" in cols) && !("qty" in cols && "unit_price" in cols)) missing.push("amount");
  if (missing.length) {
    const hint = header.map(text).filter(h => ORDER_LEVEL.map(norm).includes(norm(h)));
    throw new OrderFileError(`${missing.map(k => FIELD_LABEL[k]).join(", ")} 열을 찾지 못했습니다. 아래에서 직접 골라 주세요.`,
      { header: Array.from(header, text), cols, missing, orderLevel: hint });
  }
  return cols;
}

function statusColumns(header) {
  const state = [], flag = [];
  header.forEach((h, i) => {
    const n = norm(h);
    if (n === "상품상태" || n.includes("가능")) return; // 새 상품인지, 반품할 수 있는지만 적는 열
    if (CANCEL.some(c => n.includes(c)) && /(여부|구분|유형|상태)$/.test(n)) flag.push(i); // 취소상태처럼 Y로도 적는 열
    else if (n.endsWith("status") || n.includes("상태") || n.includes("클레임")) state.push(i);
  });
  return [state, flag];
}

function readCancel(v) { // "cancel" 취소, "keep" 살아 있음, "unknown" 알 수 없음, "" 관계없는 값
  if (PARTIAL.test(v) && (CANCEL.some(c => v.includes(c)) || EN_CANCEL.test(v))) return "unknown";
  if (!CANCEL.some(c => v.includes(c))) return !EN_CANCEL.test(v) ? "" : EN_KEEP.test(v) ? "keep" : "cancel";
  if (DONE.test(v)) return "cancel";
  if (KEEP_EXACT.has(v) || KEEP.test(v)) return "keep";
  return KEEP_WORD.some(k => v.includes(k)) ? "unknown" : "cancel";
}

export function isCancelled(r, state, flag) {
  let unknown = false;
  for (const i of state) {
    const v = norm(r[i]), said = readCancel(v);
    if (said === "cancel") return [true, false];
    if (said === "unknown" || YES.has(v)) unknown = true; // 클레임여부=Y는 교환인지 반품인지 알 수 없다
  }
  for (const i of flag) {
    const v = norm(r[i]), said = readCancel(v);
    if (YES.has(v) || said === "cancel") return [true, false];
    if (!NO.has(v) && said !== "keep") unknown = true;
  }
  return [false, unknown];
}

// ---------- 주문 읽기 ----------
const idText = v => { const s = text(v).trim(); return EMPTY_ID.test(s) ? "" : s; };

/** 믿을 수 없는 번호인지 보는 함수. pairs는 [번호, 줄 내용], odd는 그 번호가 몇 번 이상하게 되풀이됐는지 센다.
 *  엑셀은 16자리부터 끝자리를 0으로 바꾼다. 원래 0으로 끝나는 번호는 열에 하나쯤이다.
 *  0으로 끝나는 번호가 너무 많거나, 되풀이된 번호가 0으로 끝나는 쪽에 몰려 있으면 0으로 끝나는 번호만 믿지 않는다. */
function badId(pairs, odd) {
  const by = new Map();
  for (const [v, line] of pairs) if (LONG_ID.test(v)) by.has(v) ? by.get(v).push(line) : by.set(v, [line]);
  let zero = 0, again = 0, rest = 0, mostAgain = 0, mostRest = 0;
  for (const [v, lines] of by) {
    const n = odd(lines);
    if (v.endsWith("0")) { zero++; if (n) { again++; mostAgain = Math.max(mostAgain, n); } }
    else if (n) { rest++; mostRest = Math.max(mostRest, n); }
  }
  const cut = (by.size >= 5 && zero * 5 > by.size * 2) || (again > 0 && (again * 3 > rest || mostAgain > mostRest));
  return v => SHORT_ID.test(v) || (cut && v.endsWith("0") && LONG_ID.test(v));
}

/** 한 주문에 똑같은 줄이 있거나 날짜가 여럿이면 그 줄 수 */
function oddOrder(lines) {
  const n = new Map(), dates = new Set();
  let most = 0;
  for (const { date, line } of lines) { dates.add(date); n.set(line, (n.get(line) || 0) + 1); most = Math.max(most, n.get(line)); }
  return most > 1 || dates.size > 1 ? most : 0;
}

/** 취소된 줄 c가 남은 줄 v의 일부만 취소한 것인지. 취소하면서 금액을 0으로 바꾸는 곳이 있다 */
function partCancel(c, v) {
  if (c.qty !== null && v.qty !== null) return c.qty > 0 && c.qty < v.qty;
  return c.amount !== null && v.amount !== null && c.amount > 0 && c.amount < v.amount;
}

/** 두 번 받은 파일을 이어 붙이면 같은 줄이 두 번 들어 있다. 줄의 순서에 따라 결과가 달라지지 않는다.
 *  줄마다 다른 번호가 같으면 한 번만 세고, 한 줄이라도 취소면 뺀다. 번호만 같고 내용이 다르면 남기고 센다.
 *  주문번호만 있으면 옵션만 다른 상품일 수 있어 빼지 않고 줄 수만 센다. */
function dropRepeated(rows, keys, gone, info) {
  const seen = new Map(), left = new Map(), extra = new Map();
  const kept = rows.filter((r, i) => {
    const { key, id, byLine, qty, amount } = keys[i];
    if (!key) return true;
    if (!seen.has(key)) seen.set(key, new Set());
    const before = seen.get(key), ends = gone.get(key) || [], value = JSON.stringify([qty, amount]), again = before.has(value);
    if (byLine) {
      if (again || ends.some(c => !partCancel(c, { qty, amount }))) { info.repeated++; return false; }
      left.set(id, (left.get(id) || 0) + 1);
    } else if (again || ends.length) extra.set(r.order_id, (extra.get(r.order_id) || 0) + 1);
    before.add(value);
    return true;
  });
  const ended = new Set([...gone.values()].map(a => a[0].id));
  let changed = 0;
  for (const [id, n] of left) changed += ended.has(id) ? n : n - 1;
  return [kept, extra, changed];
}

export async function loadOrders(buf, override) {
  const { table, date1904, merged } = await readTable(buf);
  const [hi] = findHeader(table);
  const header = Array.from(table[hi], v => v ?? null);
  const cols = matchColumns(header, override);
  const hasAmount = "amount" in cols;
  const [state, flag] = statusColumns(header);
  if (override && override.status != null && !state.includes(cols.status)) state.push(cols.status);
  const ids = new Map(), byOrder = new Map(), seen = new Map();
  let rows = [];
  const names = header.map(norm), lineName = LINE_ID.find(a => names.includes(a)), lineCol = lineName ? names.indexOf(lineName) : -1;
  const options = names.flatMap((n, i) => (i !== lineCol && OPTION.some(w => n.includes(w)) ? [i] : []));
  const keys = [], gone = new Map(), recs = []; // 한 파일 안에서 겹친 줄을 찾는 데 쓴다
  const fill = new Set([...["date", "order_id", "product", "channel", "status"].filter(k => k in cols).map(k => cols[k]), ...state, ...flag]); // 금액은 채우면 두 번 더해진다
  const info = { header: header.map(text), cols, columns: Object.fromEntries(Object.entries(cols).map(([k, i]) => [k, text(header[i])])), cancelled: 0, unpaid: 0, unknownFlag: 0, skipped: 0, continued: 0, repeated: 0, warnings: [] };
  const cell = (r, k) => (k in cols ? r[cols[k]] ?? null : null);

  const lineAmount = r => {
    if (hasAmount) return toNum(cell(r, "amount"));
    const price = toNum(cell(r, "unit_price")), qty = toNum(cell(r, "qty"));
    return price === null || qty === null ? null : qty * price;
  };

  for (let n = hi + 1; n < table.length; n++) {
    const r = Array.from(table[n]);
    if (Array.from(r).every(c => c === null || c === undefined || c === "")) continue;
    const up = new Set();
    for (const [c, t] of merged.get(n) || []) if (fill.has(c) && t > hi) { r[c] = table[t][c] ?? null; up.add(c); }
    if (up.size) info.continued++;
    const keyId = idText(cell(r, "order_id"));
    let lineId = lineCol >= 0 && !up.has(lineCol) ? idText(r[lineCol]) : "";
    if (lineId === keyId && lineCol !== cols.order_id) lineId = ""; // 줄 번호 칸에 주문번호를 그대로 적은 파일
    const date = toDate(cell(r, "date"), date1904), product = text(cell(r, "product")).trim(), channel = text(cell(r, "channel")).trim(), option = options.map(i => text(r[i]).trim());
    recs.push({ n, r, up: up.size > 0, keyId, lineId, date, product, channel, option, count: toNum(cell(r, "qty")), amount: lineAmount(r) });
  }

  const badOrder = badId(recs.map(x => [x.keyId, { date: x.date, line: JSON.stringify([x.date, x.product, x.channel, x.option, x.count, x.amount, x.lineId]) }]), oddOrder);
  const badLine = badId(recs.map(x => [x.lineId, null]), lines => (lines.length > 1 ? lines.length : 0));
  for (const { n, r, up, keyId, lineId, date, product, channel, option, count, amount } of recs) {
    const [cancelled, unknown] = isCancelled(r, state, flag);
    const byLine = lineId.length >= SHORT_LINE && !badLine(lineId);
    let id = null;
    if (byLine) id = JSON.stringify([true, lineId, keyId]);
    else if (keyId && !badOrder(keyId) && !up) id = JSON.stringify([false, keyId, badLine(lineId) ? "" : lineId]);
    const key = id && JSON.stringify([id, date, product, channel, option]);
    if (keyId && date && !badOrder(keyId)) {
      const line = JSON.stringify([date, product, channel, amount]);
      if (!seen.has(keyId)) seen.set(keyId, { lines: new Set(), gone: new Set() });
      seen.get(keyId).lines.add(line);
      if (cancelled) seen.get(keyId).gone.add(JSON.stringify([date, product, channel, option, count, amount, badLine(lineId) ? "" : lineId])); // 옵션이나 줄 번호만 다른 두 줄은 따로 센다
    }
    if (cancelled) { info.cancelled++; if (key) { if (!gone.has(key)) gone.set(key, []); gone.get(key).push({ id, qty: count, amount }); } continue; }
    if (state.some(i => UNPAID.test(norm(r[i])))) { info.unpaid++; continue; }
    if (unknown) info.unknownFlag++;
    if (!date || !product || amount === null) { info.skipped++; continue; }
    const raw = keyId || `row${n}`;
    if (!ids.has(raw)) ids.set(raw, ids.size + 1);
    const oid = ids.get(raw);
    keys.push({ key, id, byLine, qty: count, amount });
    rows.push({ date, order_id: oid, product, amount, channel: channel || "전체" });
  }
  let extra, changed;
  [rows, extra, changed] = dropRepeated(rows, keys, gone, info);
  const maybe = [...extra.values()].reduce((a, n) => a + n, 0);
  for (const r of rows) {
    if (!byOrder.has(r.order_id)) byOrder.set(r.order_id, []);
    byOrder.get(r.order_id).push(r.amount);
  }
  if (!rows.length) throw new OrderFileError("읽을 수 있는 주문이 없습니다. 날짜와 금액 열을 확인해 주세요.", { header: info.header, cols, missing: [], orderLevel: [] });

  const w = info.warnings, has = header.map(norm);
  if (info.repeated) w.push(`${info.header[lineCol]}가 같은 ${info.repeated}줄은 한 번만 셌습니다. 한 줄이라도 취소나 반품이면 매출에서 뺐습니다.`);
  if (changed) w.push(`${info.header[lineCol]}는 같고 상품명, 수량, 금액처럼 내용이 다른 ${changed}줄을 모두 매출에 넣었습니다. 같은 주문이면 매출이 실제보다 큽니다.`);
  if (maybe) w.push(`주문번호와 상품이 똑같은 줄이 ${maybe}개 더 있어 모두 매출에 넣었습니다. 받은 파일을 이어 붙였다면 매출이 실제보다 큽니다. 파일을 따로 올려 주세요.`);
  if (info.skipped) w.push(`날짜, 상품명, 금액 중 하나를 읽지 못한 ${info.skipped}줄은 뺐습니다. 합계 줄이 아니면 매출이 실제보다 적습니다.`);
  if (info.continued) w.push(`셀이 병합된 ${info.continued}줄은 윗줄과 같은 주문으로 셌습니다.`);
  if (info.unpaid) w.push(`입금대기처럼 결제 전으로 표시된 ${info.unpaid}줄은 뺐습니다.`);
  if (!state.length && !flag.length) w.push("주문 상태 열이 없어 취소와 반품을 빼지 못했습니다.");
  if (info.unknownFlag) w.push(`취소인지 알 수 없는 ${info.unknownFlag}줄을 매출에 넣었습니다.`);
  const used = new Set([...Object.values(cols), ...state, ...flag]);
  const unused = info.header.filter((h, i) => !used.has(i) && !norm(h).includes("가능") && (CANCEL.some(c => norm(h).includes(c)) || EN_CANCEL.test(norm(h))));
  if (unused.length) w.push(`취소나 반품과 관련된 열을 쓰지 않았습니다: ${unused.join(", ")}`);
  const same = info.header.filter(h => N_ALIASES.amount.includes(norm(h)));
  if (hasAmount && same.length > 1 && !(override && override.amount != null)) w.push(`금액 열이 여러 개(${same.join(", ")})라 "${info.columns.amount}"을 썼습니다. 다르면 아래에서 바꿔 주세요.`);
  if (!("order_id" in cols)) w.push("주문번호 열이 없어 한 줄을 주문 1건으로 셌습니다.");
  else if (has[cols.order_id] === "상품주문번호") w.push("상품주문번호만 있어 주문 수가 실제보다 많을 수 있습니다.");
  if ([...ids.keys()].some(k => SHORT_ID.test(k))) w.push("주문번호가 2.02E+15처럼 줄어 있어 주문 수와 객단가가 틀릴 수 있습니다. 엑셀에서 다시 저장한 파일 말고 쇼핑몰에서 받은 원본을 올려 주세요.");
  else if ([...ids.keys()].some(badOrder)) w.push("주문번호 끝자리가 0으로 바뀌어 있어 주문 수와 객단가가 틀릴 수 있습니다. 엑셀에서 다시 저장한 파일 말고 쇼핑몰에서 받은 원본을 올려 주세요.");
  const multi = [...byOrder.values()].filter(a => a.length > 1);
  if (hasAmount && multi.length >= 3 && multi.filter(a => new Set(a).size === 1).length / multi.length > 0.8) w.push("상품이 여러 개인 주문의 금액이 줄마다 같습니다. 주문 전체 금액이 반복된 것이면 매출이 실제보다 큽니다.");
  info.rows = rows.length;
  info.firstDate = rows.reduce((a, r) => (r.date < a ? r.date : a), rows[0].date);
  info.lastDate = rows.reduce((a, r) => (r.date > a ? r.date : a), rows[0].date);
  info.end = [...seen.values()].flatMap(one => [...one.lines].map(l => JSON.parse(l)[0])).reduce((a, d) => (d > a ? d : a), info.lastDate); // 취소된 줄까지 본 마지막 날
  info.seen = new Map([...seen].map(([k, one]) => [k, { oid: ids.get(k), extra: extra.get(ids.get(k)) || 0, ...one }]));
  info.blind = !("order_id" in cols) || [...ids.keys()].some(badOrder); // 겹친 주문을 찾을 수 없는 파일
  return { rows, info };
}

async function digest(buf) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", buf)), b => b.toString(16).padStart(2, "0")).join("");
}

/** 지난 기간만 담은 파일(예: 12월 파일과 함께 올린 11월 파일)을 뺀 나머지 */
const currentFiles = infos => infos.filter(i => !infos.some(o => o.firstDate > i.span[1]));

/** 같은 주문이 든 두 파일 가운데 a를 쓸지. 취소가 더 반영된 파일, 겹친 줄이 적은 파일, 줄이 더 많이 든 파일의 순서로 고른다 */
const better = (a, b) => (a.gone.size - b.gone.size || b.extra - a.extra || a.lines.size - b.lines.size) > 0;

/** files: [{name, buf, override}] → {rows, infos, warnings} */
export async function loadMany(files) {
  const digests = [];
  for (const f of files) {
    const h = await digest(f.buf);
    if (digests.includes(h)) throw new OrderFileError(`"${f.name}"과 똑같은 파일이 이미 있습니다. 매출이 두 배가 되므로 하나만 올려 주세요.`);
    digests.push(h);
  }
  let rows = [];
  const infos = [], warnings = [], top = [];
  for (const [k, f] of files.entries()) {
    let part;
    try { part = await loadOrders(f.buf, f.override); } catch (err) { err.fileIndex = k; throw err; }
    for (const r of part.rows) { r.order_id = `${k}:${r.order_id}`; rows.push(r); }
    infos.push(part.info);
    for (const w of part.info.warnings) warnings.push(files.length > 1 ? `${f.name}: ${w}` : w);
  }
  // 같은 주문이 여러 파일에 있으면 마지막 주문일이 가장 늦은 파일 것만 센다. 그날이 같으면 better로 고른다.
  // 그래도 같으면 파일 내용으로 정해, 올린 순서에 따라 결과가 달라지지 않게 한다.
  // 주문번호가 같아도 날짜, 상품명, 채널, 금액이 모두 같은 줄이 없으면 다른 주문으로 본다.
  const kept = new Map(), drop = new Set();
  // 주문번호만 같은 두 주문. 판매 채널이 서로 다르게 적혀 있으면 다른 쇼핑몰의 주문이다.
  const channelsOf = o => new Set([...o.lines].map(l => JSON.parse(l)[2]));
  const mayBeSame = (a, b) => { const x = channelsOf(a), y = channelsOf(b); return x.has("") || y.has("") || [...x].some(c => y.has(c)); };
  let dup = 0, near = 0, shop = infos.map((_, k) => k);
  const newest = infos.map((_, k) => k).sort((a, b) => (infos[a].end === infos[b].end ? (digests[a] < digests[b] ? 1 : -1) : infos[a].end < infos[b].end ? 1 : -1));
  for (const k of newest) {
    for (const [id, one] of infos[k].seen) {
      one.file = k;
      if (!kept.has(id)) kept.set(id, []);
      const others = kept.get(id), same = others.findIndex(o => [...one.lines].some(l => o.lines.has(l)));
      if (same >= 0) {
        const had = others[same], from = shop[k], to = shop[had.file];
        let old = one;
        dup++;
        shop = shop.map(s => (s === from ? to : s));
        if (infos[k].end === infos[had.file].end && better(one, had)) { others[same] = one; old = had; }
        drop.add(`${old.file}:${old.oid}`);
        continue;
      }
      if (others.some(o => mayBeSame(one, o))) near++;
      others.push(one);
    }
    delete infos[k].seen;
  }
  infos.forEach((info, k) => { // 같은 주문이 든 파일끼리는 한 쇼핑몰로 보고 기간을 합친다
    const mine = infos.filter((_, j) => shop[j] === shop[k]);
    info.span = [mine.map(i => i.firstDate).sort()[0], mine.map(i => i.lastDate).sort().at(-1)];
  });
  rows = rows.filter(r => !drop.has(r.order_id));
  if (dup) top.push(`여러 파일에 함께 있는 주문 ${dup.toLocaleString("ko-KR")}건은 한 번만 셌습니다.`);
  if (near) top.push(`여러 파일에서 주문번호는 같고 내용이 다른 주문 ${near.toLocaleString("ko-KR")}건을 모두 매출에 넣었습니다. 같은 주문이면 매출이 실제보다 큽니다.`);
  if (!rows.length) throw new OrderFileError("읽을 수 있는 주문이 없습니다. 날짜와 금액 열을 확인해 주세요.");
  if (infos.some((a, n) => infos.slice(n + 1).some(b => (a.blind || b.blind) && a.firstDate <= b.lastDate && b.firstDate <= a.lastDate))) top.push("주문번호가 없거나 줄어 있어 여러 파일에 겹친 주문을 찾지 못했습니다. 같은 쇼핑몰 파일이면 매출이 두 배가 될 수 있습니다.");
  const now = currentFiles(infos);
  if (now.length < infos.length) top.push(`${infos.filter(i => !now.includes(i)).map(i => i.lastDate).sort().at(-1)}까지만 있는 파일은 지난 기록으로만 썼습니다. 다른 쇼핑몰 파일이면 같은 기간으로 다시 받아 주세요.`);
  warnings.unshift(...top);
  const last = [...new Set(now.map(i => i.span[1]))].sort(), first = [...new Set(now.map(i => i.span[0]))].sort();
  if (last.length > 1) warnings.push(`파일마다 마지막 주문일이 다릅니다(${last[0]} ~ ${last.at(-1)}). 늦게 끝난 파일만 있는 날은 줄어든 것처럼 보일 수 있습니다.`);
  if (first.length > 1 && first.at(-1) > addDays(last[0], -7)) warnings.push(`파일마다 첫 주문일이 다릅니다(${first[0]} ~ ${first.at(-1)}). 늘어난 것처럼 보일 수 있으니 모두 8일 이상으로 받아 주세요.`);
  // 기준 날짜. 그날 주문이 모두 취소됐으면 주문이 남은 바로 앞 날이다
  const days = [...new Set(rows.map(r => r.date))].sort();
  return { rows, infos, warnings, lastCommon: days.filter(d => d <= last[0]).at(-1) ?? days[0] };
}

// ---------- 계산 ----------
const pct = (a, b) => (b ? ((a - b) / b) * 100 : null);
function sumBy(rows, key) { const m = new Map(); for (const r of rows) m.set(r[key], (m.get(r[key]) || 0) + r.amount); return m; }
const total = rows => rows.reduce((a, r) => a + r.amount, 0);

export function byDay(rows) { const m = new Map(); for (const r of rows) { if (!m.has(r.date)) m.set(r.date, []); m.get(r.date).push(r); } return m; }

export function build(days, target) {
  const all = [...days.keys()].sort(), get = d => days.get(d) || [];
  const week = [1, 2, 3, 4, 5, 6, 7].map(k => addDays(target, -k)).filter(d => d >= all[0]); // 데이터가 없던 날을 0원으로 세지 않는다
  const n = week.length || 1, today = get(target);
  const sales = total(today), orders = new Set(today.map(r => r.order_id)).size;
  const weekAvg = week.length ? week.reduce((a, d) => a + total(get(d)), 0) / week.length : 0;
  const alerts = [];
  const scan = (key, label) => {
    const now = sumBy(today, key), avg = new Map(), sold = new Map();
    for (const d of week) for (const [k, v] of sumBy(get(d), key)) { avg.set(k, (avg.get(k) || 0) + v / n); sold.set(k, (sold.get(k) || 0) + 1); }
    for (const [k, a] of avg) {
      if (key === "product" && sold.get(k) < Math.min(OFTEN, n)) continue; // 가끔 팔리는 상품은 하루 팔리고 안 팔리는 것이 평소 모습이다
      const t = now.get(k) || 0;
      const type = a && t < a * (1 - DROP) ? "drop" : a && t > a * SURGE ? "surge" : null;
      if (type) alerts.push({ type, kind: label, name: k, today: t, avg7: a, change: pct(t, a) });
    }
    return now;
  };
  const products = scan("product", "상품"), channels = scan("channel", "채널");
  const prev = addDays(target, -1), first = all[0];
  const trend = [];
  for (let k = 29; k >= 0; k--) { const d = addDays(target, -k); if (d >= first) trend.push({ date: d, sales: total(get(d)) }); }
  const desc = m => [...m].sort((a, b) => b[1] - a[1]);
  return {
    date: target, sales, orders, aov: orders ? sales / orders : 0,
    vsPrev: pct(sales, total(get(prev))), vsWeek: pct(sales, weekAvg), weekAvg, weekDays: week.length,
    products: desc(products), channels: desc(channels),
    alerts: alerts.sort((a, b) => Math.abs(b.change) - Math.abs(a.change)), trend,
  };
}
