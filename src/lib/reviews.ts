import postgres from 'postgres';

// ---- DB ulanish (DigitalOcean + pgBouncer, transaction mode → prepare:false) ----
let _sql: ReturnType<typeof postgres> | null = null;
function getSQL() {
  if (_sql) return _sql;
  const url = import.meta.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  _sql = postgres(url, { prepare: false });
  return _sql;
}

export type ReviewStatus = 'pending' | 'approved' | 'rejected';

export interface Review {
  id: string;
  product: string;
  author_name: string;
  rating: number;
  body: string;
  status: ReviewStatus;
  created_at: string;
}

let dbReady = false;
export async function initReviewsDB() {
  if (dbReady) return;
  const sql = getSQL();
  await sql`
    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY,
      product TEXT NOT NULL DEFAULT 'premium',
      author_name TEXT NOT NULL,
      rating INTEGER NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      ip TEXT DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_reviews_product_status ON reviews(product, status)`;
  dbReady = true;
}

// ---- Public: sharh yuborish (pending) ----
export interface SubmitInput {
  product: string;
  author_name: string;
  rating: number;
  body: string;
  ip: string;
}

const MAX_PER_IP_PER_DAY = 2;

// Kod/HTML/havola belgilari: bunday sharh saqlanmaydi (XSS va spam himoyasi)
const CODE_RE = /[<>{}`\\]|&#|javascript:|data:|on[a-z]+\s*=|script|alert\s*\(|eval\s*\(|document\.|window\.|https?:\/\/|www\./i;
export function looksLikeCode(s: string): boolean {
  return CODE_RE.test(s);
}

// Faqat shu mahsulotlar uchun sharh qabul qilinadi (forma hozir faqat 'premium' yuboradi)
const ALLOWED_PRODUCTS = new Set(['premium']);

// SQL injection va avtomat skaner izlari (02.12.2026 dagi hujumdan olingan): jimgina tashlanadi
const PROBE_RE = /'\s*(?:or|and)\s|pg_sleep|sleep\s*\(|benchmark\s*\(|\bunion\s+(?:all\s+)?select\b|\bselect\s+(?:pg_|sleep|version|\*|@@)|\bversion\s*\(\)|--\s*-?$|;\s*--|\|\||\[object object\]|(?<rep>.)\k<rep>{9,}/i;
export function looksLikeProbe(s: string): boolean {
  return PROBE_RE.test(s);
}

// Ko'rsatishda qo'shimcha qatlam: eski yozuvlarda ham burchak qavslar chiqmasin
function cleanText(s: string): string {
  return String(s || '').replace(/[<>]/g, '');
}

export async function submitReview(input: SubmitInput): Promise<{ ok: boolean; error?: string; saved?: { name: string; rating: number; body: string } }> {
  const name = input.author_name.trim().slice(0, 60);
  const body = input.body.trim().slice(0, 600);
  const rating = Math.round(Number(input.rating));
  const product = (input.product || 'premium').trim().slice(0, 40);

  if (!name || name.length < 2) return { ok: false, error: 'Ism kiriting' };
  if (!(rating >= 1 && rating <= 5)) return { ok: false, error: "Reyting 1-5 bo'lishi kerak" };
  if (body.length < 3) return { ok: false, error: 'Izoh juda qisqa' };
  // Kod yoki havola bo'lsa jimgina tashlaymiz (yuboruvchi farqini bilmasin)
  if (looksLikeCode(name) || looksLikeCode(body) || looksLikeCode(product)) return { ok: true };
  if (looksLikeProbe(name) || looksLikeProbe(body) || looksLikeProbe(product)) return { ok: true };
  if (!ALLOWED_PRODUCTS.has(product)) return { ok: true };

  const sql = getSQL();
  await initReviewsDB();

  // IP bo'yicha kunlik limit (spam himoyasi)
  if (input.ip) {
    const rows = await sql`
      SELECT COUNT(*)::int AS n FROM reviews
      WHERE ip = ${input.ip}
        AND created_at > NOW() - INTERVAL '1 day'
    ` as { n: number }[];
    if (rows[0]?.n >= MAX_PER_IP_PER_DAY) {
      return { ok: false, error: 'Bugun limit tugadi, ertaga urinib ko\'ring' };
    }
  }

  const id = 'rv-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  await sql`
    INSERT INTO reviews (id, product, author_name, rating, body, status, ip)
    VALUES (${id}, ${product}, ${name}, ${rating}, ${body}, 'pending', ${input.ip || ''})
  `;
  return { ok: true, saved: { name, rating, body } };
}

// ---- Ko'rsatish: tasdiqlangan sharhlar (TTL kesh) ----
interface CacheEntry { data: Review[]; expires: number; }
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 daqiqa
const cache = new Map<string, CacheEntry>();

export async function getApprovedReviews(product = 'premium'): Promise<Review[]> {
  const now = Date.now();
  const hit = cache.get(product);
  if (hit && hit.expires > now) return hit.data;

  try {
    const sql = getSQL();
    await initReviewsDB();
    const rows = await sql`
      SELECT id, product, author_name, rating, body, status, created_at
      FROM reviews
      WHERE product = ${product} AND status = 'approved'
      ORDER BY created_at DESC
      LIMIT 200
    ` as Review[];
    const clean = rows
      .filter((r) => !looksLikeCode(r.author_name) && !looksLikeCode(r.body))
      .map((r) => ({ ...r, author_name: cleanText(r.author_name), body: cleanText(r.body) }));
    cache.set(product, { data: clean, expires: now + CACHE_TTL_MS });
    return clean;
    return rows;
  } catch (e) {
    // DB xato bo'lsa — sahifa buzilmasin, bo'sh qaytaramiz
    if (hit) return hit.data;
    return [];
  }
}

export interface Aggregate { ratingValue: number; reviewCount: number; }

export function aggregateOf(reviews: Review[]): Aggregate {
  if (!reviews.length) return { ratingValue: 0, reviewCount: 0 };
  const sum = reviews.reduce((s, r) => s + r.rating, 0);
  return { ratingValue: Math.round((sum / reviews.length) * 10) / 10, reviewCount: reviews.length };
}

// Sharh yuborilgan sana (created_at) - moderatsiya sanasi EMAS, chunki setReviewStatus
// faqat status'ni yangilaydi, created_at'ga tegmaydi. Driver Date obyekt qaytaradi,
// shuning uchun har doim new Date(...) bilan o'raymiz.
export function formatReviewDate(createdAt: string | Date | null | undefined): string {
  if (!createdAt) return '';
  return new Date(createdAt).toISOString().slice(0, 10);
}

// Keshni majburan tozalash (moderatsiyadan keyin darrov ko'rinishi uchun)
export function clearReviewsCache(product?: string) {
  if (product) cache.delete(product);
  else cache.clear();
}

// ---- Admin: moderatsiya ----
export async function getPendingReviews(): Promise<Review[]> {
  const sql = getSQL();
  await initReviewsDB();
  return await sql`
    SELECT id, product, author_name, rating, body, status, created_at
    FROM reviews WHERE status = 'pending'
    ORDER BY created_at ASC LIMIT 200
  ` as Review[];
}

export async function getAllReviews(): Promise<Review[]> {
  const sql = getSQL();
  await initReviewsDB();
  return await sql`
    SELECT id, product, author_name, rating, body, status, created_at
    FROM reviews ORDER BY created_at DESC LIMIT 500
  ` as Review[];
}

export async function setReviewStatus(id: string, status: ReviewStatus): Promise<void> {
  const sql = getSQL();
  await initReviewsDB();
  await sql`UPDATE reviews SET status = ${status} WHERE id = ${id}`;
  clearReviewsCache(); // tasdiq/rad qilingach kesh yangilansin
}

// Bir nechta sharhni birdan tasdiqlash/rad etish (modad'dagi ommaviy amal)
export async function setReviewsStatus(ids: string[], status: ReviewStatus): Promise<number> {
  const clean = Array.from(new Set(ids.map(String).filter((x) => /^rv-[a-z0-9]{6,40}$/.test(x)))).slice(0, 500);
  if (!clean.length) return 0;
  const sql = getSQL();
  await initReviewsDB();
  const rows = await sql`UPDATE reviews SET status = ${status} WHERE id IN ${sql(clean)} RETURNING id`;
  clearReviewsCache();
  return rows.length;
}

// ---- Yangi sharh haqida Telegram xabari ----
// Vercel env: REVIEW_TG_BOT_TOKEN va REVIEW_TG_CHAT_ID. Ikkalasi bo'lmasa — hech narsa qilmaydi.
// Xato yoki sekin javob sharh yuborishni to'xtatmaydi (2.5s timeout).
export async function notifyNewReview(r: { name: string; rating: number; body: string }): Promise<void> {
  const token = import.meta.env.REVIEW_TG_BOT_TOKEN;
  const chatId = import.meta.env.REVIEW_TG_CHAT_ID;
  if (!token || !chatId) return;
  const stars = '★'.repeat(r.rating) + '☆'.repeat(5 - r.rating);
  const text = `Yangi sharh tekshiruvni kutyapti\n\n${stars}  ${r.name}\n${r.body}\n\nTasdiqlash: https://starsjoy.uz/modad`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2500);
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: ctrl.signal,
    });
  } catch (e) {
    console.error('Review notify error:', (e as Error).message);
  } finally {
    clearTimeout(timer);
  }
}
