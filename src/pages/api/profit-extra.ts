export const prerender = false;

import type { APIRoute } from 'astro';
import { getRole, getSince, getProjectProfit } from '../../lib/analytics';

// modad "Foyda" sahifasi uchun qo'shimcha ma'lumot:
//  - prev:   oldingi teng davrdagi foyda (loyihalar kesimida) — solishtirish uchun
//  - series: oxirgi 7 kunlik kunlik foyda — kartalardagi kichik grafik uchun
const DAY = 24 * 60 * 60 * 1000;
const PERIOD_DAYS: Record<string, number> = { today: 1, week: 7, month: 30, '3months': 90, '6months': 180, '12months': 365 };
const PREV_LABEL: Record<string, string> = {
  today: 'kecha shu vaqtgacha', week: 'oldingi 7 kun', month: 'oldingi 30 kun',
  '3months': 'oldingi 90 kun', '6months': 'oldingi 180 kun', '12months': 'oldingi 365 kun',
};
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

export const GET: APIRoute = async ({ request, cookies }) => {
  if (await getRole(cookies.get('moda_token')?.value || '') !== 'owner') return new Response('unauthorized', { status: 401 });

  const url = new URL(request.url);
  const period = url.searchParams.get('period') || 'today';
  const from = url.searchParams.get('salesFrom') || '';
  const to = url.searchParams.get('salesTo') || from;

  let prevSince: string, prevUntil: string, prevLabel: string;
  if (from && isDate(from) && isDate(to)) {
    // Tanlangan sanalar: xuddi shuncha kunlik oldingi oraliq
    const f = new Date(from + 'T00:00:00+05:00').getTime();
    const t = new Date(to + 'T23:59:59.999+05:00').getTime();
    const len = Math.round((t + 1 - f) / DAY) * DAY;
    prevSince = new Date(f - len).toISOString();
    prevUntil = new Date(t - len).toISOString();
    const days = Math.round(len / DAY);
    prevLabel = days === 1 ? 'oldingi kun' : `oldingi ${days} kun`;
  } else {
    // Davr: xuddi shu soatgacha, N kun oldingi oyna (bugun 15:30 ↔ kecha 15:30)
    const n = PERIOD_DAYS[period] || 1;
    const since = new Date(getSince(period)).getTime();
    const now = Date.now();
    prevSince = new Date(since - n * DAY).toISOString();
    prevUntil = new Date(now - n * DAY).toISOString();
    prevLabel = PREV_LABEL[period] || 'oldingi davr';
  }

  const todayStart = new Date(getSince('today')).getTime();
  const [prevRows, seriesRows] = await Promise.all([
    getProjectProfit(prevSince, prevUntil, false),
    getProjectProfit(new Date(todayStart - 6 * DAY).toISOString(), new Date().toISOString(), true),
  ]);

  const zero = { sj: 0, uz: 0, ps: 0, p24: 0, ud: 0, jami: 0 };
  const pick = (x: any) => ({ sj: x.sj, uz: x.uz, ps: x.ps, p24: x.p24, ud: x.ud, jami: x.jami, d: x.d });
  const prev = prevRows[0] ? pick(prevRows[0]) : zero;
  // 7 kun to'liq bo'lsin (sotuv bo'lmagan kun ham 0 bilan)
  const byD = new Map(seriesRows.map((r) => [r.d, r]));
  const series = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(todayStart - i * DAY + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const r = byD.get(d);
    series.push(r ? pick(r) : { d, ...zero });
  }
  return json({ ok: true, prev, prevLabel, series });
};
