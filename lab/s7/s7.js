/* S7 AI 오답 점검 랜딩, 한국어와 영어가 함께 쓴다 */

const lang = document.documentElement.lang === "en" ? "en" : "ko";
const T = {
  ko: {
    all: (w, q) => `사실 ${q}개 중 ${w}개에서 틀린 답이 나왔습니다. 칸 하나가 답변 한 번이고, 채워진 칸이 틀린 답입니다.`,
    one: (k, h, q, w) => `${k}번째 답만 봤다면 틀린 사실을 ${h}개만 찾았을 겁니다. 10번 물으면 ${w}개가 나옵니다.`,
    cell: (h) => `10번 중 ${h}번 틀림`,
  },
  en: {
    all: (w, q) => `AI got ${w} of ${q} facts wrong at least once. Each cell is one answer. A filled cell is a wrong one.`,
    one: (k, h, q, w) => `If you had only seen answer ${k}, you'd have caught ${h} wrong ${h === 1 ? "fact" : "facts"}. Ten tries found ${w}.`,
    cell: (h) => `${h} of 10 answers were wrong`,
  },
}[lang];

// 방문·클릭 집계 (쿠키 없음). 로컬에서는 GoatCounter가 스스로 집계하지 않는다.
const track = (name) => window.goatcounter?.count?.({ path: `s7-${lang}-${name}`, event: true });

/* 1. 반복 측정표 */
const runs = document.querySelector(".runs");
const rows = [...runs.querySelectorAll("li")].map((li) => {
  const bits = [...li.dataset.runs].map(Number);
  const hits = bits.reduce((a, b) => a + b, 0);
  const cells = document.createElement("div");
  cells.className = "cells";
  cells.setAttribute("role", "img");
  cells.setAttribute("aria-label", T.cell(hits));
  bits.forEach((b) => {
    const i = document.createElement("i");
    if (b) i.className = "hit";
    cells.append(i);
  });
  li.append(cells);
  return { bits, hits, cells };
});
const say = document.getElementById("say");
const wrong = rows.filter((r) => r.hits).length;
let last = -1;

function showAll() {
  runs.classList.remove("single");
  rows.forEach((r) => [...r.cells.children].forEach((c) => c.classList.remove("on")));
  say.textContent = T.all(wrong, rows.length);
}
function showOne() {
  let k;
  do k = Math.floor(Math.random() * 10); while (k === last);
  last = k;
  runs.classList.add("single");
  rows.forEach((r) => [...r.cells.children].forEach((c, i) => c.classList.toggle("on", i === k)));
  say.textContent = T.one(k + 1, rows.filter((r) => r.bits[k]).length, rows.length, wrong);
}
document.getElementById("one").addEventListener("click", () => { showOne(); track("demo"); });
document.getElementById("all").addEventListener("click", showAll);
showAll();

/* 2. 대기 신청: 폼은 Tally가 운영한다. 여기서는 신청 완료 횟수만 세고 답변 내용은 읽지 않는다. */
const wait = document.getElementById("wait");
addEventListener("message", (e) => {
  if (e.origin !== "https://tally.so" || e.source !== wait.contentWindow) return;
  if (!String(e.data).includes("Tally.FormSubmitted")) return;
  track("signup");
  wait.classList.add("sent");
});
