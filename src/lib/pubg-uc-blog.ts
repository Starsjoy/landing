/**
 * "Eng arzon PUBG UC" maqolasi (uz/ru/en) uchun hisob. Narxlar jonli donat katalogidan
 * (fetchDonatCatalog), hech narsa qotirilmaydi. Katalog javob bermasa ready=false va
 * maqola raqamsiz umumiy matnni ko'rsatadi.
 */
import { fetchDonatCatalog, fmtSum, type DonatCatalog } from './donat';

export interface UcRow { uc: number; name: string; price: number; perUc: number }

export interface UcCalc {
  ready: boolean;
  rows: UcRow[];
  best?: UcRow; // 1 UC eng arzon paket
  worst?: UcRow; // 1 UC eng qimmat paket
  savePct: number;
  small?: { times: number; uc: number; many: number; one: number; diff: number }; // 60 UC x11 va 660 UC
  combo?: { a: { uc: number; sum: number; per: number; label: string }; b: { uc: number; sum: number; per: number; label: string } };
  payMin: number;
  fmt: (n: number) => string;
}

export async function pubgUcCalc(): Promise<UcCalc> {
  const cat: DonatCatalog | null = await fetchDonatCatalog();
  const g = cat?.games.find((x) => x.slug === 'pubg-mobile');
  const rows: UcRow[] = (g?.items || [])
    .map((i) => ({ m: /^(\d+)\s*UC$/i.exec(i.name.trim()), i }))
    .filter((x) => x.m && x.i.price > 0)
    .map(({ m, i }) => {
      const uc = Number(m![1]);
      return { uc, name: `${uc} UC`, price: i.price, perUc: i.price / uc };
    })
    .sort((a, b) => a.uc - b.uc);
  const out: UcCalc = { ready: rows.length >= 3, rows, savePct: 0, payMin: cat?.pay_window_min || 8, fmt: (n) => fmtSum(Math.round(n)) };
  if (!out.ready) return out;

  out.best = rows.reduce((a, b) => (b.perUc < a.perUc ? b : a));
  out.worst = rows.reduce((a, b) => (b.perUc > a.perUc ? b : a));
  out.savePct = Math.round((1 - out.best.perUc / out.worst.perUc) * 100);

  const by = (uc: number) => rows.find((r) => r.uc === uc);
  const p60 = by(60), p325 = by(325), p660 = by(660), p1800 = by(1800);
  if (p60 && p660) {
    const many = p60.price * 11;
    if (many > p660.price) out.small = { times: 11, uc: 660, many, one: p660.price, diff: many - p660.price };
  }
  if (p60 && p325 && p660 && p1800) {
    const a = { uc: 2125, sum: p1800.price + p325.price, label: '1800 + 325 UC' };
    const b = { uc: 2040, sum: p660.price * 3 + p60.price, label: '3 × 660 + 60 UC' };
    const pa = a.sum / a.uc, pb = b.sum / b.uc;
    // Xulosa faqat hisob tasdiqlasa ko'rsatiladi
    if (pa < pb) out.combo = { a: { ...a, per: pa }, b: { ...b, per: pb } };
  }
  return out;
}

/** "22.11.2026" (Toshkent) */
export const todayTashkent = () =>
  new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());
