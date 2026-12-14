// 예시 화면용 가상 주문. 실제 가게나 손님과 관계없다.
import { addDays } from "./engine.js";

const GOODS = [["원두 200g", 13000, 9], ["드립백 10개입", 11000, 7], ["머그컵", 15000, 4], ["콜드브루 500ml", 9000, 5], ["선물 세트", 38000, 2]];
const CHANNELS = ["자사몰", "자사몰", "오픈마켓", "오픈마켓", "소셜 스토어"];

export function sampleCsv(last) {
  let seed = 20261214;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const out = ["주문번호,주문상태,결제일,상품명,수량,상품별 총 주문금액,판매채널"];
  let n = 1000;
  for (let k = 34; k >= 0; k--) {
    const day = addDays(last, -k), wd = new Date(day + "T00:00:00Z").getUTCDay();
    for (const [name, price, base] of GOODS) {
      let cnt = Math.round(base * (wd === 0 || wd === 6 ? 0.75 : 1.05) * (0.75 + rnd() * 0.5));
      if (k === 0 && name === "드립백 10개입") cnt = 2;
      if (k === 0 && name === "선물 세트") cnt = 6;
      for (let i = 0; i < cnt; i++) {
        const qty = rnd() < 0.2 ? 2 : 1, state = rnd() < 0.04 ? "취소완료" : "배송완료";
        out.push([`S${++n}`, state, day, name, qty, qty * price, CHANNELS[Math.floor(rnd() * CHANNELS.length)]].join(","));
        if (rnd() < 0.12) out.push([`S${n}`, state, day, "종이 필터", 1, 4000, "자사몰"].join(","));
      }
    }
  }
  return out.join("\n");
}
