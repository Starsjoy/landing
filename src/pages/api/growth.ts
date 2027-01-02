export const prerender = false;

import type { APIRoute } from 'astro';
import { getRole, getSince, getProjectProfit, getFirstOrderDate } from '../../lib/analytics';

// modad "Analitika": loyihalar o'sishi — oylik / haftalik / kunlik
//   month: loyiha boshlanganidan beri, week: oxirgi 26 hafta, day: oxirgi 60 kun
// Har bucket: foyda (p), daromad (r), buyurtmalar (n) — har loyiha va jami.
const DAY = 24 * 60 * 60 * 1000;
const TZ = 5 * 60 * 60 * 1000;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}
// Chetki 10% (eng past va eng yuqori) kunlar tashlangan o'rtacha: bayram yoki yirik xarid prognozni buzmasin
function trimMean(a: number[]) {
  const s = [...a].sort((x, y) => x - y), c = Math.floor(s.length / 10);
  const t = s.slice(c, s.length - c);
  return t.length ? t.reduce((x, y) => x + y, 0) / t.length : 0;
}
const ymd = (ms: number) => new Date(ms + TZ).toISOString().slice(0, 10);

export const GET: APIRoute = async ({ request, cookies }) => {
  if (await getRole(cookies.get('moda_token')?.value || '') !== 'owner') return new Response('unauthorized', { status: 401 });
  const url = new URL(request.url);
  const gran = (['month', 'week', 'day'].includes(url.searchParams.get('gran') || '') ? url.searchParams.get('gran') : 'month') as 'month' | 'week' | 'day';

  const todayStart = new Date(getSince('today')).getTime(); // Toshkent 00:00 (UTC instant)
  const first = await getFirstOrderDate();
  let startMs: number;
  if (gran === 'month') {
    const f = first ? new Date(first + 'T00:00:00+05:00').getTime() : todayStart;
    const fd = new Date(f + TZ);
    startMs = Date.UTC(fd.getUTCFullYear(), fd.getUTCMonth(), 1) - TZ;
  } else if (gran === 'week') {
    const td = new Date(todayStart + TZ);
    const dow = (td.getUTCDay() + 6) % 7; // dushanba = 0
    startMs = todayStart - dow * DAY - 25 * 7 * DAY;
  } else {
    startMs = todayStart - 59 * DAY;
  }

  const rows = await getProjectProfit(new Date(startMs).toISOString(), new Date().toISOString(), gran);
  const byD = new Map(rows.map((r) => [r.d, r]));
  const zero = { sj: 0, uz: 0, ps: 0, p24: 0, ud: 0, jami: 0 };

  // Bo'sh davrlar ham 0 bilan chiqsin
  const keys: string[] = [];
  if (gran === 'month') {
    const s = new Date(startMs + TZ), e = new Date(todayStart + TZ);
    let y = s.getUTCFullYear(), m = s.getUTCMonth();
    while (y < e.getUTCFullYear() || (y === e.getUTCFullYear() && m <= e.getUTCMonth())) {
      keys.push(`${y}-${String(m + 1).padStart(2, '0')}-01`);
      m++; if (m > 11) { m = 0; y++; }
    }
  } else {
    const step = gran === 'week' ? 7 * DAY : DAY;
    for (let t = startMs; t <= todayStart; t += step) keys.push(ymd(t));
  }
  const buckets = keys.map((d) => {
    const r = byD.get(d);
    return r
      ? { d, p: { sj: r.sj, uz: r.uz, ps: r.ps, p24: r.p24, ud: r.ud, jami: r.jami }, r: r.r, n: r.n }
      : { d, p: zero, r: zero, n: zero };
  });

  // Oylik prognoz tayanchi: oxirgi 30 to'liq kundagi odatiy kunlik ko'rsatkich
  let base: Record<'p' | 'r' | 'n', typeof zero> | null = null;
  if (gran === 'month') {
    const dr = await getProjectProfit(new Date(todayStart - 30 * DAY).toISOString(), new Date(todayStart - 1).toISOString(), 'day');
    const dm = new Map(dr.map((r) => [r.d, r]));
    const days = Array.from({ length: 30 }, (_, i) => dm.get(ymd(todayStart - (i + 1) * DAY)));
    const pick = (f: (r: (typeof dr)[number]) => typeof zero) =>
      Object.fromEntries((Object.keys(zero) as Array<keyof typeof zero>).map((k) => [k, trimMean(days.map((r) => (r ? f(r)[k] : 0)))])) as typeof zero;
    base = { p: pick((r) => r), r: pick((r) => r.r), n: pick((r) => r.n) };
  }
  return json({ ok: true, gran, first, today: ymd(todayStart), buckets, base });
};
