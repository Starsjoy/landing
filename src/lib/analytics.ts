import postgres from 'postgres';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { detectBot, detectAiReferrer, botCategory, AI_BOT_PATTERNS, AI_REFERRERS, type BotCategory } from './bots';

// DigitalOcean Postgres + pgBouncer (transaction mode → prepare:false).
let _sql: ReturnType<typeof postgres> | null = null;
function getSQL() {
  if (_sql) return _sql;
  const url = import.meta.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  _sql = postgres(url, { prepare: false });
  return _sql;
}

export async function initDB() {
  const sql = getSQL();
  await sql`
    CREATE TABLE IF NOT EXISTS visits (
      id TEXT PRIMARY KEY,
      session_id TEXT DEFAULT '',
      path TEXT NOT NULL,
      user_agent TEXT DEFAULT '',
      ip TEXT DEFAULT '',
      country TEXT DEFAULT '',
      is_bot BOOLEAN DEFAULT false,
      bot_name TEXT DEFAULT '',
      timestamp TIMESTAMPTZ DEFAULT NOW(),
      referrer TEXT DEFAULT '',
      duration INTEGER DEFAULT 0
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_visits_timestamp ON visits(timestamp)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_visits_is_bot ON visits(is_bot)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_visits_path ON visits(path)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_visits_session ON visits(session_id)`;
  // AI havolasidan kelganlarni aniqlash uchun (ChatGPT ?utm_source=chatgpt.com qo'shadi)
  await sql`ALTER TABLE visits ADD COLUMN IF NOT EXISTS utm_source TEXT DEFAULT ''`;
  await sql`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS orders (
      id SERIAL PRIMARY KEY,
      order_number TEXT DEFAULT '',
      type TEXT NOT NULL,
      username TEXT DEFAULT '',
      amount TEXT DEFAULT '',
      price INTEGER DEFAULT 0,
      transaction_id TEXT DEFAULT '',
      status TEXT DEFAULT '',
      timestamp TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_orders_timestamp ON orders(timestamp)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_orders_type ON orders(type)`;
  // Telegram webhook retry'da bir xil xabar ikki marta yozilmasligi uchun
  await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS msg_key TEXT`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_msg_key ON orders(msg_key)`;
  // Aniq foyda (so'm): UDONAT donati kanal xabaridagi "📈 Foyda" qatoridan. Boshqa turlarda NULL (formula ishlatiladi)
  await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS profit INTEGER`;
  await sql`
    CREATE TABLE IF NOT EXISTS bonus_redemptions (
      id SERIAL PRIMARY KEY,
      order_number TEXT DEFAULT '',
      username TEXT DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'stars',
      stars INTEGER NOT NULL,
      cost INTEGER NOT NULL,
      timestamp TIMESTAMPTZ DEFAULT NOW(),
      msg_key TEXT UNIQUE
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_bonus_redemptions_ts ON bonus_redemptions(timestamp)`;
  await sql`ALTER TABLE bonus_redemptions ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'starsjoy'`;
  await sql`ALTER TABLE bonus_redemptions ADD COLUMN IF NOT EXISTS recipient TEXT NOT NULL DEFAULT ''`;
  await sql`ALTER TABLE bonus_redemptions ADD COLUMN IF NOT EXISTS history TEXT NOT NULL DEFAULT ''`;
}

export async function addVisit(params: {
  path: string;
  userAgent: string;
  ip: string;
  referrer: string;
  utmSource?: string;
  vid: string;
  sessionId: string;
}) {
  const sql = getSQL();
  const { isBot, botName } = detectBot(params.userAgent);

  await sql`
    INSERT INTO visits (id, session_id, path, user_agent, ip, is_bot, bot_name, referrer, utm_source)
    VALUES (${params.vid}, ${params.sessionId}, ${params.path}, ${params.userAgent}, ${params.ip}, ${isBot}, ${botName}, ${params.referrer}, ${params.utmSource || ''})
    ON CONFLICT (id) DO NOTHING
  `;

  resolveCountry(params.ip, params.vid).catch(() => {});
}

export async function updateDuration(vid: string, duration: number) {
  const sql = getSQL();
  const dur = Math.min(duration, 3600);
  await sql`UPDATE visits SET duration = ${dur} WHERE id = ${vid}`;
}

async function resolveCountry(ip: string, vid: string) {
  if (!ip || ip === '127.0.0.1' || ip === '::1') {
    await updateCountry(vid, 'Local');
    return;
  }
  try {
    const res = await fetch(`http://ip-api.com/json/${ip}?fields=countryCode`, {
      signal: AbortSignal.timeout(3000),
    });
    const json = await res.json();
    await updateCountry(vid, json.countryCode || '—');
  } catch {
    await updateCountry(vid, '—');
  }
}

async function updateCountry(vid: string, country: string) {
  const sql = getSQL();
  await sql`UPDATE visits SET country = ${country} WHERE id = ${vid}`;
}

const TZ = 'Asia/Tashkent';
const TZ_OFFSET = 5; // UTC+5

function nowTashkent(): Date {
  const utc = new Date();
  return new Date(utc.getTime() + TZ_OFFSET * 60 * 60 * 1000);
}

export function getSince(period: string): string {
  const now = nowTashkent();
  // Start of today in Tashkent
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - TZ_OFFSET * 60 * 60 * 1000);

  if (period === '12months') { todayStart.setUTCDate(todayStart.getUTCDate() - 365); }
  else if (period === '6months') { todayStart.setUTCDate(todayStart.getUTCDate() - 180); }
  else if (period === '3months') { todayStart.setUTCDate(todayStart.getUTCDate() - 90); }
  else if (period === 'month') { todayStart.setUTCDate(todayStart.getUTCDate() - 30); }
  else if (period === 'week') { todayStart.setUTCDate(todayStart.getUTCDate() - 7); }
  // 'today' = todayStart as-is (Tashkent 00:00)

  return todayStart.toISOString();
}

export async function getFilteredStats(period: string = 'today', from?: string, to?: string) {
  const sql = getSQL();
  const since = from ? new Date(from + 'T00:00:00+05:00').toISOString() : getSince(period);
  const until = to ? new Date(to + 'T23:59:59.999+05:00').toISOString() : new Date('2099-01-01').toISOString();

  // Overview for selected period
  const [overview] = await sql`
    SELECT COUNT(*) as views,
      COUNT(DISTINCT NULLIF(session_id, '')) as sessions,
      COUNT(*) FILTER (WHERE is_bot) as bot_views,
      COUNT(*) FILTER (WHERE NOT is_bot) as human_views,
      COUNT(DISTINCT NULLIF(session_id, '')) FILTER (WHERE is_bot) as bot_sessions,
      COUNT(DISTINCT NULLIF(session_id, '')) FILTER (WHERE NOT is_bot) as human_sessions
    FROM visits WHERE timestamp >= ${since} AND timestamp <= ${until}
  `;

  const botTraffic = await sql`
    SELECT bot_name as name,
      COUNT(*) as pages_crawled,
      COUNT(DISTINCT (ip || '-' || FLOOR(EXTRACT(EPOCH FROM timestamp) / 900)::text)) as sessions,
      MAX(timestamp) as last_seen,
      ARRAY_AGG(DISTINCT path) as pages,
      (ARRAY_AGG(user_agent ORDER BY timestamp DESC))[1] as sample_ua
    FROM visits
    WHERE is_bot = true AND bot_name != '' AND timestamp >= ${since} AND timestamp <= ${until}
    GROUP BY bot_name
    ORDER BY pages_crawled DESC
  `;

  const realUsers = await sql`
    SELECT id, path, ip, country, timestamp, referrer, duration, user_agent, session_id
    FROM visits
    WHERE is_bot = false AND timestamp >= ${since} AND timestamp <= ${until}
    ORDER BY timestamp DESC
    LIMIT 50
  `;

  const recent = await sql`
    SELECT id, path, ip, country, is_bot, bot_name, timestamp, referrer, duration, user_agent, session_id
    FROM visits
    WHERE timestamp >= ${since} AND timestamp <= ${until}
    ORDER BY timestamp DESC
    LIMIT 500
  `;

  const topPages = await sql`
    SELECT path, COUNT(*) as views,
      COUNT(DISTINCT NULLIF(session_id, '')) as sessions,
      COUNT(*) FILTER (WHERE is_bot) as bot_views,
      COUNT(*) FILTER (WHERE NOT is_bot) as human_views
    FROM visits
    WHERE timestamp >= ${since} AND timestamp <= ${until}
    GROUP BY path
    ORDER BY views DESC
    LIMIT 1000
  `;

  const countries = await sql`
    SELECT country, COUNT(DISTINCT NULLIF(session_id, '')) as sessions, COUNT(*) as views
    FROM visits
    WHERE NOT is_bot AND country != '' AND country != 'Local' AND country != '—' AND timestamp >= ${since} AND timestamp <= ${until}
    GROUP BY country
    ORDER BY sessions DESC
    LIMIT 15
  `;

  return {
    overview: {
      views: +overview.views,
      sessions: +overview.sessions,
      botViews: +overview.bot_views,
      humanViews: +overview.human_views,
      botSessions: +overview.bot_sessions,
      humanSessions: +overview.human_sessions,
    },
    botTraffic: botTraffic.map(b => ({ name: b.name, category: botCategory(b.name), pagesCrawled: +b.pages_crawled, sessions: +b.sessions, lastSeen: b.last_seen, pages: b.pages, sampleUA: b.sample_ua || '' })),
    realUsers: realUsers.map(r => ({
      id: r.id, path: r.path, ip: r.ip, country: r.country, sessionId: r.session_id,
      timestamp: r.timestamp, referrer: r.referrer, duration: +r.duration, userAgent: r.user_agent,
    })),
    recent: recent.map(r => ({
      id: r.id, path: r.path, ip: r.ip, country: r.country, sessionId: r.session_id,
      isBot: r.is_bot, botName: r.bot_name, timestamp: r.timestamp,
      referrer: r.referrer, duration: +r.duration, userAgent: r.user_agent,
    })),
    topPages: topPages.map(p => ({
      path: p.path, views: +p.views, sessions: +p.sessions,
      botViews: +p.bot_views, humanViews: +p.human_views,
    })),
    countries: countries.map(c => ({ country: c.country, sessions: +c.sessions, views: +c.views })),
  };
}

// ───── AI TRAFIK ─────
// Ikki xil signal:
//  1) AI botlar saytni o'qishi — User-Agent bo'yicha, so'rov vaqtida qayta tasniflanadi
//     (bots.ts'dagi yangi patternlar eski yozuvlarga ham qo'llanadi).
//  2) Odamlar AI javobidagi havolani bosib kirishi — referrer host'i yoki utm_source bo'yicha.

// SQL'da keng oldindan filtr (^/$ olib tashlanadi), aniq tekshiruv JS'da detectAiReferrer bilan
const AI_REF_PREFILTER_RE = AI_REFERRERS.map(r => r.pattern.source.replace(/[\^$]/g, '')).join('|');

function tashkentKey(d: Date, hourly: boolean): string {
  const t = new Date(d.getTime() + TZ_OFFSET * 60 * 60 * 1000).toISOString();
  return hourly ? t.slice(11, 13) : t.slice(0, 10);
}

export async function getAiStats(period: string = 'today', from?: string, to?: string) {
  const sql = getSQL();
  const since = from ? new Date(from + 'T00:00:00+05:00').toISOString() : getSince(period);
  const untilDate = to ? new Date(to + 'T23:59:59.999+05:00') : new Date();
  const until = untilDate.toISOString();
  const hourly = untilDate.getTime() - new Date(since).getTime() <= 24 * 60 * 60 * 1000;
  const bucketFmt = hourly ? 'HH24' : 'YYYY-MM-DD';

  // Botlarda xilma-xil User-Agent kam (yilda ~200 ta) — ularni bir marta JS'da tasniflab,
  // keyin SQL'da oddiy tenglik bilan join qilamiz (har bir qatorda regex ishlatish sekin).
  // AI botlar doim is_bot=true: ular JS ishlatmaydi va faqat middleware orqali yoziladi.
  const uaRows = await sql`
    SELECT DISTINCT user_agent FROM visits
    WHERE is_bot AND timestamp >= ${since} AND timestamp <= ${until}
  `;
  const uaList: string[] = [], uaNames: string[] = [], uaCats: string[] = [];
  for (const r of uaRows as any[]) {
    const bot = AI_BOT_PATTERNS.find(b => b.pattern.test(r.user_agent || ''));
    if (bot) { uaList.push(r.user_agent); uaNames.push(bot.name); uaCats.push(bot.category); }
  }

  const aiRows = `
    SELECT v.path, v.ip, v.timestamp, v.user_agent, m.ai_name, m.ai_cat
    FROM visits v
    JOIN unnest($3::text[], $4::text[], $5::text[]) AS m(user_agent, ai_name, ai_cat) ON m.user_agent = v.user_agent
    WHERE v.is_bot AND v.timestamp >= $1::timestamptz AND v.timestamp <= $2::timestamptz
  `;
  const params = [since, until, uaList, uaNames, uaCats];
  const none = Promise.resolve([] as any[]);

  const [botRows, pageRows, seriesRows, refRows] = await Promise.all([
    !uaList.length ? none : sql.unsafe(`
      WITH v AS (${aiRows})
      SELECT ai_name, ai_cat, COUNT(*) AS views,
        COUNT(DISTINCT (ip || '-' || FLOOR(EXTRACT(EPOCH FROM timestamp) / 900)::text)) AS sessions,
        MAX(timestamp) AS last_seen,
        (ARRAY_AGG(user_agent ORDER BY timestamp DESC))[1] AS sample_ua
      FROM v GROUP BY ai_name, ai_cat ORDER BY views DESC
    `, params as any),
    !uaList.length ? none : sql.unsafe(`
      WITH v AS (${aiRows})
      SELECT ai_name, ai_cat, path, COUNT(*) AS views FROM v GROUP BY ai_name, ai_cat, path
    `, params as any),
    !uaList.length ? none : sql.unsafe(`
      WITH v AS (${aiRows})
      SELECT TO_CHAR(timestamp AT TIME ZONE 'Asia/Tashkent', '${bucketFmt}') AS bucket,
        COUNT(*) FILTER (WHERE ai_cat = 'ai_user') AS ai_user,
        COUNT(*) FILTER (WHERE ai_cat <> 'ai_user') AS ai_crawl
      FROM v GROUP BY bucket
    `, params as any),
    sql`
      SELECT id, session_id, path, referrer, utm_source, country, timestamp, duration
      FROM visits
      WHERE NOT is_bot AND timestamp >= ${since} AND timestamp <= ${until}
        AND (referrer ~* ${AI_REF_PREFILTER_RE} OR utm_source ~* ${AI_REF_PREFILTER_RE})
      ORDER BY timestamp DESC
      LIMIT 5000
    `,
  ]);

  // ── JS ishlamagan so'rovlar ──
  // Middleware bot deb tanimagan har bir so'rovni request_log'ga yozadi. Agar o'sha IP+sahifa
  // uchun visits'da (JS orqali) yozuv bo'lmasa — so'rov sahifani ochgan, lekin JS ishlatmagan:
  // o'zini brauzer qilib ko'rsatgan fetcher (masalan Gemini) yoki JS yuklanmasdan yopgan odam.
  // Sec-Fetch-Mode header'ini zamonaviy brauzerlar doim yuboradi, fetcher'lar odatda yo'q.
  const noJs = await sql`
    SELECT r.user_agent,
      COUNT(*) AS views,
      MAX(r.timestamp) AS last_seen,
      (ARRAY_AGG(DISTINCT r.path))[1:5] AS pages,
      COUNT(*) FILTER (WHERE r.sec_fetch_mode = '') AS no_sec_fetch,
      (ARRAY_AGG(r.referrer ORDER BY r.timestamp DESC))[1] AS referrer
    FROM request_log r
    WHERE r.timestamp >= ${since} AND r.timestamp <= ${until}
      AND NOT EXISTS (
        SELECT 1 FROM visits v
        WHERE v.ip = r.ip AND v.path = r.path
          AND v.timestamp BETWEEN r.timestamp - interval '10 seconds' AND r.timestamp + interval '5 minutes'
      )
    GROUP BY r.user_agent
    ORDER BY no_sec_fetch DESC, views DESC
    LIMIT 40
  `.catch(() => [] as any[]);

  // ── AI botlar ──
  const pagesByBot = new Map<string, { path: string; views: number }[]>();
  const pageTotals = new Map<string, { path: string; user: number; crawl: number }>();
  for (const r of pageRows as any[]) {
    const list = pagesByBot.get(r.ai_name) || [];
    list.push({ path: r.path, views: +r.views });
    pagesByBot.set(r.ai_name, list);
    const p = pageTotals.get(r.path) || { path: r.path, user: 0, crawl: 0 };
    if (r.ai_cat === 'ai_user') p.user += +r.views; else p.crawl += +r.views;
    pageTotals.set(r.path, p);
  }
  const bots = (botRows as any[]).map(b => ({
    name: b.ai_name as string,
    category: b.ai_cat as BotCategory,
    views: +b.views,
    sessions: +b.sessions,
    lastSeen: b.last_seen,
    sampleUA: b.sample_ua || '',
    topPages: (pagesByBot.get(b.ai_name) || []).sort((a, c) => c.views - a.views).slice(0, 3),
    pageCount: (pagesByBot.get(b.ai_name) || []).length,
  }));
  const sumCat = (c: BotCategory) => bots.filter(b => b.category === c)
    .reduce((acc, b) => ({ views: acc.views + b.views, sessions: acc.sessions + b.sessions }), { views: 0, sessions: 0 });
  const topPages = [...pageTotals.values()]
    .map(p => ({ ...p, total: p.user + p.crawl }))
    .sort((a, b) => b.user - a.user || b.total - a.total)
    .slice(0, 15);

  // ── AI havolasidan kelgan odamlar ──
  const landings = (refRows as any[])
    .map(r => ({ ...r, source: detectAiReferrer(r.referrer, r.utm_source) }))
    .filter(r => r.source);
  const sessKey = (r: any) => r.session_id || r.id;
  const sessionSource = new Map<string, string>();
  for (const r of landings) if (!sessionSource.has(sessKey(r))) sessionSource.set(sessKey(r), r.source);

  const sessionIds = [...new Set(landings.map(r => r.session_id).filter(Boolean))];
  const sessStats = new Map<string, { views: number; duration: number }>();
  if (sessionIds.length) {
    const rows = await sql`
      SELECT session_id, COUNT(*) AS views, COALESCE(SUM(duration), 0) AS duration
      FROM visits WHERE NOT is_bot AND session_id = ANY(${sessionIds})
      GROUP BY session_id
    `;
    rows.forEach((r: any) => sessStats.set(r.session_id, { views: +r.views, duration: +r.duration }));
  }
  // session_id bo'lmagan (eski) yozuvlar uchun — faqat landing qatorining o'zi
  const ownBySess = new Map<string, { views: number; duration: number }>();
  for (const r of landings) {
    const o = ownBySess.get(sessKey(r)) || { views: 0, duration: 0 };
    o.views += 1; o.duration += +r.duration || 0;
    ownBySess.set(sessKey(r), o);
  }
  let totalViews = 0, totalDuration = 0;
  for (const key of sessionSource.keys()) {
    const s = sessStats.get(key) || ownBySess.get(key)!;
    totalViews += s.views;
    totalDuration += s.duration;
  }
  const bySourceMap = new Map<string, number>();
  for (const src of sessionSource.values()) bySourceMap.set(src, (bySourceMap.get(src) || 0) + 1);
  const humanSessions = sessionSource.size;

  // ── Grafik: bo'sh kun/soatlar ham 0 bilan to'ldiriladi ──
  const series = new Map<string, { aiUser: number; aiCrawl: number; humans: number }>();
  const step = hourly ? 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  const endMs = Math.min(untilDate.getTime(), Date.now());
  for (let t = new Date(since).getTime(); t <= endMs; t += step) {
    series.set(tashkentKey(new Date(t), hourly), { aiUser: 0, aiCrawl: 0, humans: 0 });
  }
  for (const r of seriesRows as any[]) {
    const s = series.get(r.bucket) || { aiUser: 0, aiCrawl: 0, humans: 0 };
    s.aiUser += +r.ai_user; s.aiCrawl += +r.ai_crawl;
    series.set(r.bucket, s);
  }
  const seenSess = new Set<string>();
  for (const r of [...landings].reverse()) {
    if (seenSess.has(sessKey(r))) continue;
    seenSess.add(sessKey(r));
    const key = tashkentKey(new Date(r.timestamp), hourly);
    const s = series.get(key) || { aiUser: 0, aiCrawl: 0, humans: 0 };
    s.humans += 1;
    series.set(key, s);
  }

  return {
    humans: {
      sessions: humanSessions,
      pageViews: totalViews,
      avgPages: humanSessions ? +(totalViews / humanSessions).toFixed(1) : 0,
      avgDuration: humanSessions ? Math.round(totalDuration / humanSessions) : 0,
      bySource: [...bySourceMap.entries()].map(([name, sessions]) => ({ name, sessions })).sort((a, b) => b.sessions - a.sessions),
      recent: landings.slice(0, 50).map(r => ({
        source: r.source, path: r.path, country: r.country, timestamp: r.timestamp,
        duration: +r.duration || 0, pages: sessStats.get(r.session_id)?.views || 1,
      })),
    },
    bots,
    totals: {
      user: sumCat('ai_user'),
      search: sumCat('ai_search'),
      train: sumCat('ai_train'),
      all: { views: bots.reduce((a, b) => a + b.views, 0), sessions: bots.reduce((a, b) => a + b.sessions, 0) },
    },
    topPages,
    noJs: (noJs as any[]).map(r => ({
      userAgent: r.user_agent || '',
      views: +r.views,
      lastSeen: r.last_seen,
      pages: r.pages || [],
      noSecFetch: +r.no_sec_fetch,
      referrer: r.referrer || '',
    })),
    hourly,
    series: [...series.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => ({
      label: hourly ? k + ':00' : k.slice(8, 10) + '.' + k.slice(5, 7),
      ...v,
    })),
  };
}

// Auth
const ENV_PASS = import.meta.env.ANALYTICS_PASSWORD || 'starsjoy2026';
const HMAC_SECRET = import.meta.env.HMAC_SECRET || 'starsjoy-hmac-key-2026';

// Yordamchi admin — faqat Uzgets ma'lumotlarini ko'radi.
// Login/parol faqat env'dan (Vercel: ASSISTANT_USER, ASSISTANT_PASSWORD) — repo'da
// ochiq turmasligi uchun standart qiymat yo'q. Env bo'lmasa assistant kirishi o'chiq.
const ASSISTANT_USER = (import.meta.env.ASSISTANT_USER || '').trim();
const ASSISTANT_PASS = import.meta.env.ASSISTANT_PASSWORD || '';
const ASSISTANT_ENABLED = ASSISTANT_USER !== '' && ASSISTANT_PASS !== '';

export type Role = 'owner' | 'assistant';

export async function getPassword(): Promise<string> {
  try {
    const sql = getSQL();
    const rows = await sql`SELECT value FROM settings WHERE key = 'password'`;
    if (rows.length > 0 && rows[0].value) return rows[0].value;
  } catch {}
  return ENV_PASS;
}

export async function setPassword(newPass: string) {
  const sql = getSQL();
  await sql`
    INSERT INTO settings (key, value) VALUES ('password', ${newPass})
    ON CONFLICT (key) DO UPDATE SET value = ${newPass}
  `;
}

export async function verifyPassword(password: string): Promise<boolean> {
  const current = await getPassword();
  return password === current;
}

export function generateToken(password: string): string {
  return createHmac('sha256', HMAC_SECRET).update(password).digest('hex');
}

// Assistant tokeni owner tokenidan boshqa prefiks bilan imzolanadi,
// shuning uchun ular hech qachon bir-biriga mos kelmaydi.
export function generateAssistantToken(): string {
  return createHmac('sha256', HMAC_SECRET).update('assistant:' + ASSISTANT_PASS).digest('hex');
}

export function verifyAssistantLogin(login: string, password: string): boolean {
  if (!ASSISTANT_ENABLED) return false;
  return login.trim().toLowerCase() === ASSISTANT_USER.toLowerCase() && password === ASSISTANT_PASS;
}

function tokenEq(token: string, expected: string): boolean {
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Token egasining roli; token yaroqsiz bo'lsa null. */
export async function getRole(token: string): Promise<Role | null> {
  try {
    if (!token || token.length !== 64) return null;
    if (ASSISTANT_ENABLED && tokenEq(token, generateAssistantToken())) return 'assistant';
    const current = await getPassword();
    if (tokenEq(token, generateToken(current))) return 'owner';
    return null;
  } catch {
    return null;
  }
}

export async function verifyToken(token: string): Promise<boolean> {
  return (await getRole(token)) !== null;
}

/** Faqat to'liq huquqli admin uchun — assistant tokeni rad etiladi. */
export async function verifyOwnerToken(token: string): Promise<boolean> {
  return (await getRole(token)) === 'owner';
}

// ───── SALARY (MAOSH) ─────
// Foyda formulasi (modad.astro renderProfit funksiyasi bilan moslashtirilgan):
// Stars/Gift = 12%, Premium/Premium Send = 10%, Premium 1/12 = fixed 18 000 / 48 000 so'm

export function tashkentParts(d: Date = new Date()) {
  const tz = new Date(d.getTime() + 5 * 60 * 60 * 1000);
  return {
    y: tz.getUTCFullYear(),
    m: tz.getUTCMonth() + 1,
    day: tz.getUTCDate(),
  };
}

export function fmtMonth(y: number, m: number): string {
  return `${y}-${String(m).padStart(2, '0')}`;
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const total = (y * 12) + (m - 1) + delta;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return fmtMonth(ny, nm);
}

export function activeAttributionMonth(d: Date = new Date()): string {
  const { y, m, day } = tashkentParts(d);
  if (day <= 5) return shiftMonth(fmtMonth(y, m), -1);
  return fmtMonth(y, m);
}

export async function ensureSalaryTable() {
  const sql = getSQL();
  await sql`
    CREATE TABLE IF NOT EXISTS salary_withdrawals (
      id SERIAL PRIMARY KEY,
      amount BIGINT NOT NULL,
      note TEXT DEFAULT '',
      attributed_month TEXT NOT NULL,
      timestamp TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_salary_attr ON salary_withdrawals(attributed_month)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_salary_ts ON salary_withdrawals(timestamp)`;
}

export async function getMonthProfit(month: string): Promise<number> {
  const sql = getSQL();
  const since = new Date(`${month}-01T00:00:00+05:00`).toISOString();
  const next = shiftMonth(month, 1);
  const until = new Date(`${next}-01T00:00:00+05:00`).toISOString();
  const [r] = await sql`
    SELECT
      COALESCE(SUM(price) FILTER (WHERE type = 'stars'), 0) as stars_rev,
      COALESCE(SUM(price) FILTER (WHERE type = 'gift'), 0) as gift_rev,
      COALESCE(SUM(price) FILTER (WHERE type = 'premium'), 0) as premium_rev,
      COALESCE(SUM(price) FILTER (WHERE type = 'premium_send'), 0) as ps_rev,
      COALESCE(SUM(price) FILTER (WHERE type = 'premium_send_stars'), 0) as ps_stars_rev,
      COUNT(*) FILTER (WHERE type = 'premium_1_12' AND amount = '1 oy') as p112_one,
      COUNT(*) FILTER (WHERE type = 'premium_1_12' AND amount = '12 oy') as p112_twelve
    FROM orders WHERE timestamp >= ${since} AND timestamp < ${until}
  `;
  const [bonus] = await sql`
    SELECT COALESCE(SUM(cost), 0) as cost FROM bonus_redemptions
    WHERE timestamp >= ${since} AND timestamp < ${until} AND source = 'starsjoy'
  `;
  return (
    Math.round(+r.stars_rev * 0.12) +
    Math.round(+r.gift_rev * 0.12) +
    Math.round(+r.premium_rev * 0.10) +
    Math.round(+r.ps_rev * 0.10) +
    Math.round(+r.ps_stars_rev / 6) + // Premium Send Stars: narxning 1/3 foyda, 2 admin o'rtasida 50/50 — o'z ulushi 1/6
    (+r.p112_one * 18000) +
    (+r.p112_twelve * 48000) -
    +bonus.cost
  );
}

export async function sumWithdrawalsForMonth(month: string): Promise<number> {
  const sql = getSQL();
  const [r] = await sql`SELECT COALESCE(SUM(amount), 0) as total FROM salary_withdrawals WHERE attributed_month = ${month}`;
  return +r.total;
}

// Lazy init: birinchi murojaatda joriy oyga belgilanadi va keyin o'zgarmaydi.
// Eski oylar foydasi rollover'ga qo'shilmasligi uchun shu nuqtadan boshlab walk qilamiz.
export async function getTrackingStartMonth(): Promise<string> {
  const sql = getSQL();
  const rows = await sql`SELECT value FROM settings WHERE key = 'salary_tracking_start'`;
  if (rows.length > 0 && /^\d{4}-\d{2}$/.test(rows[0].value)) return rows[0].value;
  const t = tashkentParts();
  const cur = fmtMonth(t.y, t.m);
  await sql`INSERT INTO settings (key, value) VALUES ('salary_tracking_start', ${cur}) ON CONFLICT (key) DO NOTHING`;
  return cur;
}

// Walk-forward bilan har oyning leftover'ini hisoblaydi (zanjirli rollover).
// Tracking start oyidan boshlanadi — eski oylar foydasi qo'shilmaydi.
// Cap: 24 oy (xavfsizlik uchun).
export async function getRolloverInto(month: string): Promise<number> {
  const startMonth = await getTrackingStartMonth();
  if (startMonth >= month) return 0;
  let cursor = startMonth;
  let leftover = 0;
  for (let i = 0; i < 24; i++) {
    if (cursor >= month) break;
    const profit = await getMonthProfit(cursor);
    const withdrawn = await sumWithdrawalsForMonth(cursor);
    leftover = Math.max(0, profit + leftover - withdrawn);
    cursor = shiftMonth(cursor, 1);
  }
  return leftover;
}

export async function listWithdrawals(limit = 200) {
  const sql = getSQL();
  return await sql`SELECT id, amount, note, attributed_month, timestamp FROM salary_withdrawals ORDER BY timestamp DESC LIMIT ${limit}`;
}

export async function addWithdrawal(amount: number, note: string, month: string, timestamp?: Date) {
  const sql = getSQL();
  if (timestamp) {
    const [r] = await sql`
      INSERT INTO salary_withdrawals (amount, note, attributed_month, timestamp)
      VALUES (${amount}, ${note}, ${month}, ${timestamp.toISOString()})
      RETURNING id, amount, note, attributed_month, timestamp
    `;
    return r;
  }
  const [r] = await sql`
    INSERT INTO salary_withdrawals (amount, note, attributed_month)
    VALUES (${amount}, ${note}, ${month})
    RETURNING id, amount, note, attributed_month, timestamp
  `;
  return r;
}

export async function deleteWithdrawal(id: number) {
  const sql = getSQL();
  await sql`DELETE FROM salary_withdrawals WHERE id = ${id}`;
}

// ───── UZGETS MAOSH (yordamchi admin) ─────
// Foyda: uzgets_stars = 10%, uzgets_premium 3/6/12 oy = fixed 15 000 / 25 000 / 35 000,
// premium_send = 12% (faqat UZ_PS_TRACKING_START sanasidan keyingi buyurtmalar — retroaktiv emas).
// Qoida: olish mumkin = (oldingi oylardan qoldiq) + (shu oy foydasi) − (shu oyda olingan).
// Kuzatuv boshlangan oydan oldingi oylar umuman hisobga olinmaydi.
//
// UZ_HALF_RATE_START dan boshlab (retroaktiv emas): faqat uzgets_stars/uzgets_premium
// buyurtmalarining maosh pot'iga qo'shiladigan ulushi 50% ga tushadi. premium_send (12%)
// va premium_send_stars (price/6 — bu formula allaqachon 2 admin o'rtasidagi 50/50
// taqsimotni o'z ichiga oladi) bu qoidaga kirmaydi — har doim o'zgarishsiz. "Foyda"
// sahifasidagi ko'rsatiladigan (getUzMonthProfit) qiymat 100% bo'lib qolaveradi,
// 50% qoidasi faqat maosh hisob-kitobida (getUzMonthSalaryProfit) ishlatiladi.

export async function ensureUzSalaryTable() {
  const sql = getSQL();
  await sql`
    CREATE TABLE IF NOT EXISTS uz_salary_withdrawals (
      id SERIAL PRIMARY KEY,
      amount BIGINT NOT NULL,
      note TEXT DEFAULT '',
      attributed_month TEXT NOT NULL,
      timestamp TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_uz_salary_attr ON uz_salary_withdrawals(attributed_month)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_uz_salary_ts ON uz_salary_withdrawals(timestamp)`;
}

// Premium Send Abdullohga shu sanadan boshlab tegishli — undan oldingi buyurtmalar
// na Uzgets analitikasida, na maosh hisobida ko'rinmaydi (retroaktiv emas).
const UZ_PS_TRACKING_START = '2026-08-26';

export async function getUzPsTrackingStart(): Promise<string> {
  const sql = getSQL();
  const rows = await sql`SELECT value FROM settings WHERE key = 'uz_ps_tracking_start'`;
  if (rows.length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(rows[0].value)) return rows[0].value;
  await sql`INSERT INTO settings (key, value) VALUES ('uz_ps_tracking_start', ${UZ_PS_TRACKING_START}) ON CONFLICT (key) DO NOTHING`;
  return UZ_PS_TRACKING_START;
}

// Shu sanadan boshlab uzgets_stars/uzgets_premium buyurtmalarining maosh pot'iga
// qo'shiladigan ulushi 50% ga tushadi — undan oldingi buyurtmalar 100% bo'lib qoladi (retroaktiv emas).
const UZ_HALF_RATE_START = '2026-09-10';

export async function getUzHalfRateStart(): Promise<string> {
  const sql = getSQL();
  const rows = await sql`SELECT value FROM settings WHERE key = 'uz_half_rate_start'`;
  if (rows.length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(rows[0].value)) return rows[0].value;
  await sql`INSERT INTO settings (key, value) VALUES ('uz_half_rate_start', ${UZ_HALF_RATE_START}) ON CONFLICT (key) DO NOTHING`;
  return UZ_HALF_RATE_START;
}

export async function getUzMonthProfit(month: string): Promise<number> {
  const sql = getSQL();
  const since = new Date(`${month}-01T00:00:00+05:00`).toISOString();
  const next = shiftMonth(month, 1);
  const until = new Date(`${next}-01T00:00:00+05:00`).toISOString();
  const psSince = new Date(`${await getUzPsTrackingStart()}T00:00:00+05:00`).toISOString();
  const [r] = await sql`
    SELECT
      COALESCE(SUM(price) FILTER (WHERE type = 'uzgets_stars'), 0) as uz_stars_rev,
      COUNT(*) FILTER (WHERE type = 'uzgets_premium' AND amount = '3 oy') as uz3,
      COUNT(*) FILTER (WHERE type = 'uzgets_premium' AND amount = '6 oy') as uz6,
      COUNT(*) FILTER (WHERE type = 'uzgets_premium' AND amount = '12 oy') as uz12,
      COALESCE(SUM(price) FILTER (WHERE type = 'premium_send' AND timestamp >= ${psSince}), 0) as ps_rev,
      COALESCE(SUM(price) FILTER (WHERE type = 'premium_send_stars'), 0) as ps_stars_rev
    FROM orders WHERE timestamp >= ${since} AND timestamp < ${until}
  `;
  return (
    Math.round(+r.uz_stars_rev * 0.10) +
    (+r.uz3 * 15000) +
    (+r.uz6 * 25000) +
    (+r.uz12 * 35000) +
    Math.round(+r.ps_rev * 0.12) +
    Math.round(+r.ps_stars_rev / 6) // Premium Send Stars: narxning 1/3 foyda, 2 admin o'rtasida 50/50 — Abdulloh ulushi 1/6, retroaktiv emas muammosi yo'q (yangi tur)
  );
}

// Maosh pot'iga qo'shiladigan foyda — getUzMonthProfit'dan farqi: UZ_HALF_RATE_START'dan
// boshlab uzgets_stars/uzgets_premium buyurtmalarining ulushi 50% ga tushadi (undan oldingilari 100%).
// premium_send (12%) va premium_send_stars (price/6 — bu formula allaqachon 2 admin
// o'rtasidagi 50/50 taqsimotni o'z ichiga oladi) bu qoidaga kirmaydi — har doim o'z
// formulasi bo'yicha, o'zgarishsiz qoladi. "Foyda" sahifasidagi ko'rsatiladigan qiymat
// (getUzMonthProfit) buning ta'sirida emas — 100% bo'lib qolaveradi.
export async function getUzMonthSalaryProfit(month: string): Promise<number> {
  const sql = getSQL();
  const since = new Date(`${month}-01T00:00:00+05:00`).toISOString();
  const next = shiftMonth(month, 1);
  const until = new Date(`${next}-01T00:00:00+05:00`).toISOString();
  const halfSince = new Date(`${await getUzHalfRateStart()}T00:00:00+05:00`).toISOString();
  const psSince = new Date(`${await getUzPsTrackingStart()}T00:00:00+05:00`).toISOString();
  const [r] = await sql`
    SELECT
      COALESCE(SUM(price) FILTER (WHERE type = 'uzgets_stars' AND timestamp < ${halfSince}), 0) as uz_stars_rev_full,
      COALESCE(SUM(price) FILTER (WHERE type = 'uzgets_stars' AND timestamp >= ${halfSince}), 0) as uz_stars_rev_half,
      COUNT(*) FILTER (WHERE type = 'uzgets_premium' AND amount = '3 oy' AND timestamp < ${halfSince}) as uz3_full,
      COUNT(*) FILTER (WHERE type = 'uzgets_premium' AND amount = '3 oy' AND timestamp >= ${halfSince}) as uz3_half,
      COUNT(*) FILTER (WHERE type = 'uzgets_premium' AND amount = '6 oy' AND timestamp < ${halfSince}) as uz6_full,
      COUNT(*) FILTER (WHERE type = 'uzgets_premium' AND amount = '6 oy' AND timestamp >= ${halfSince}) as uz6_half,
      COUNT(*) FILTER (WHERE type = 'uzgets_premium' AND amount = '12 oy' AND timestamp < ${halfSince}) as uz12_full,
      COUNT(*) FILTER (WHERE type = 'uzgets_premium' AND amount = '12 oy' AND timestamp >= ${halfSince}) as uz12_half,
      COALESCE(SUM(price) FILTER (WHERE type = 'premium_send' AND timestamp >= ${psSince}), 0) as ps_rev,
      COALESCE(SUM(price) FILTER (WHERE type = 'premium_send_stars'), 0) as ps_stars_rev
    FROM orders WHERE timestamp >= ${since} AND timestamp < ${until}
  `;
  return (
    Math.round(+r.uz_stars_rev_full * 0.10) +
    Math.round(+r.uz_stars_rev_half * 0.10 * 0.5) +
    (+r.uz3_full * 15000) + Math.round(+r.uz3_half * 15000 * 0.5) +
    (+r.uz6_full * 25000) + Math.round(+r.uz6_half * 25000 * 0.5) +
    (+r.uz12_full * 35000) + Math.round(+r.uz12_half * 35000 * 0.5) +
    Math.round(+r.ps_rev * 0.12) +
    Math.round(+r.ps_stars_rev / 6)
  );
}

// "Batafsil" bo'limi uchun kunlik tafsilot: har bir kun uchun uch turdagi foyda
// (Uzgets, Premium Send/premium, Premium Send/stars) alohida — "Profit" = jami (asl)
// foyda, "Salary" = maosh pot'iga real qo'shiladigan summa:
//  - Uzgets: UZ_HALF_RATE_START'dan boshlab 50%, undan oldin 100% (bitta admin, sana bog'liq)
//  - PS Premium: har doim 100% (bitta admin)
//  - PS Stars: Profit = jami 2 admin foydasi (narx/3), Salary = Abdulloh ulushi (narx/6) —
//    bu 50% DOIMIY hamkorlik taqsimoti, UZ_HALF_RATE_START qoidasiga aloqasi yo'q
// Faqat buyurtma bo'lgan kunlar qaytadi, eng yangisidan boshlab.
export async function getUzDailyBreakdown(limit: number = 60): Promise<Array<{
  date: string;
  rate: number;
  uzgetsProfit: number;
  uzgetsSalary: number;
  psPremiumProfit: number;
  psPremiumSalary: number;
  psStarsProfit: number;
  psStarsSalary: number;
  totalProfit: number;
  salaryProfit: number;
}>> {
  const sql = getSQL();
  const halfRateStart = await getUzHalfRateStart();
  const psSince = new Date(`${await getUzPsTrackingStart()}T00:00:00+05:00`).toISOString();
  const rows = await sql`
    SELECT TO_CHAR(timestamp AT TIME ZONE 'Asia/Tashkent', 'YYYY-MM-DD') as date,
      COALESCE(SUM(price) FILTER (WHERE type = 'uzgets_stars'), 0) as uz_stars_rev,
      COUNT(*) FILTER (WHERE type = 'uzgets_premium' AND amount = '3 oy') as uz3,
      COUNT(*) FILTER (WHERE type = 'uzgets_premium' AND amount = '6 oy') as uz6,
      COUNT(*) FILTER (WHERE type = 'uzgets_premium' AND amount = '12 oy') as uz12,
      COALESCE(SUM(price) FILTER (WHERE type = 'premium_send' AND timestamp >= ${psSince}), 0) as ps_rev,
      COALESCE(SUM(price) FILTER (WHERE type = 'premium_send_stars'), 0) as ps_stars_rev
    FROM orders
    WHERE type = ANY(ARRAY['uzgets_stars', 'uzgets_premium', 'premium_send', 'premium_send_stars'])
    GROUP BY TO_CHAR(timestamp AT TIME ZONE 'Asia/Tashkent', 'YYYY-MM-DD')
    ORDER BY date DESC
    LIMIT ${limit}
  `;
  return rows.map((r: any) => {
    const rate = r.date >= halfRateStart ? 50 : 100;
    const half = rate === 50;

    const uzgetsProfit = Math.round(+r.uz_stars_rev * 0.10) + (+r.uz3 * 15000) + (+r.uz6 * 25000) + (+r.uz12 * 35000);
    const uzgetsSalary = half ? Math.round(uzgetsProfit * 0.5) : uzgetsProfit;

    const psPremiumProfit = Math.round(+r.ps_rev * 0.12);
    const psPremiumSalary = psPremiumProfit; // har doim 100%

    // Jami (2 admin birgalikda) foyda = narxning 1/3; Abdulloh ulushi doimiy 50% = narxning 1/6.
    // Bu 50% UZ_HALF_RATE_START qoidasiga aloqasi yo'q — doimiy hamkorlik taqsimoti.
    const psStarsProfit = Math.round(+r.ps_stars_rev / 3);
    const psStarsSalary = Math.round(+r.ps_stars_rev / 6);

    return {
      date: r.date,
      rate,
      uzgetsProfit,
      uzgetsSalary,
      psPremiumProfit,
      psPremiumSalary,
      psStarsProfit,
      psStarsSalary,
      totalProfit: uzgetsProfit + psPremiumProfit + psStarsProfit,
      salaryProfit: uzgetsSalary + psPremiumSalary + psStarsSalary,
    };
  });
}

export async function sumUzWithdrawalsForMonth(month: string): Promise<number> {
  const sql = getSQL();
  const [r] = await sql`SELECT COALESCE(SUM(amount), 0) as total FROM uz_salary_withdrawals WHERE attributed_month = ${month}`;
  return +r.total;
}

// Lazy init: birinchi murojaatda joriy oyga belgilanadi va keyin o'zgarmaydi.
export async function getUzTrackingStartMonth(): Promise<string> {
  const sql = getSQL();
  const rows = await sql`SELECT value FROM settings WHERE key = 'uz_salary_tracking_start'`;
  if (rows.length > 0 && /^\d{4}-\d{2}$/.test(rows[0].value)) return rows[0].value;
  const t = tashkentParts();
  const cur = fmtMonth(t.y, t.m);
  await sql`INSERT INTO settings (key, value) VALUES ('uz_salary_tracking_start', ${cur}) ON CONFLICT (key) DO NOTHING`;
  return cur;
}

// Walk-forward: har oyning qoldig'i keyingi oyga o'tadi. Cap: 24 oy.
// Qoldiq manfiy ham bo'lishi mumkin — foydadan ortiq olingan bo'lsa,
// qarz keyingi oyga ko'chadi va o'z-o'zidan yo'qolib ketmaydi.
export async function getUzRolloverInto(month: string): Promise<number> {
  const startMonth = await getUzTrackingStartMonth();
  if (startMonth >= month) return 0;
  let cursor = startMonth;
  let leftover = 0;
  for (let i = 0; i < 24; i++) {
    if (cursor >= month) break;
    const profit = await getUzMonthSalaryProfit(cursor);
    const withdrawn = await sumUzWithdrawalsForMonth(cursor);
    leftover = profit + leftover - withdrawn;
    cursor = shiftMonth(cursor, 1);
  }
  return leftover;
}

export async function listUzWithdrawals(limit = 200) {
  const sql = getSQL();
  return await sql`SELECT id, amount, note, attributed_month, timestamp FROM uz_salary_withdrawals ORDER BY timestamp DESC LIMIT ${limit}`;
}

export async function addUzWithdrawal(amount: number, note: string, month: string, timestamp?: Date) {
  const sql = getSQL();
  if (timestamp) {
    const [r] = await sql`
      INSERT INTO uz_salary_withdrawals (amount, note, attributed_month, timestamp)
      VALUES (${amount}, ${note}, ${month}, ${timestamp.toISOString()})
      RETURNING id, amount, note, attributed_month, timestamp
    `;
    return r;
  }
  const [r] = await sql`
    INSERT INTO uz_salary_withdrawals (amount, note, attributed_month)
    VALUES (${amount}, ${note}, ${month})
    RETURNING id, amount, note, attributed_month, timestamp
  `;
  return r;
}

export async function deleteUzWithdrawal(id: number) {
  const sql = getSQL();
  await sql`DELETE FROM uz_salary_withdrawals WHERE id = ${id}`;
}

// ───── CASHFLOW (KIRIM/CHIQIM) — OYLIK KESIM ─────
// Har oy: kirim (qo'lda) + sotuv (orders'dan auto) + oxirgi qoldiq (qo'lda, keyingi oy boshida)
// Asl foyda = sotuv − iste'mol; iste'mol = (oldingi oy qoldig'i) + kirim − (shu oy qoldig'i)

export async function ensureCashflowTable() {
  const sql = getSQL();
  await sql`
    CREATE TABLE IF NOT EXISTS cashflow_entries (
      id SERIAL PRIMARY KEY,
      source TEXT NOT NULL,
      kind TEXT NOT NULL,
      amount BIGINT NOT NULL,
      note TEXT DEFAULT '',
      timestamp TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_cashflow_kind ON cashflow_entries(kind)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_cashflow_ts ON cashflow_entries(timestamp)`;
  await sql`
    CREATE TABLE IF NOT EXISTS cashflow_month_qoldiq (
      month TEXT PRIMARY KEY,
      amount BIGINT NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
}

export async function addCashflowKirim(amount: number, note: string, timestamp?: Date) {
  const sql = getSQL();
  if (timestamp) {
    const [r] = await sql`
      INSERT INTO cashflow_entries (source, kind, amount, note, timestamp)
      VALUES ('global', 'kirim', ${amount}, ${note}, ${timestamp.toISOString()})
      RETURNING id, kind, amount, note, timestamp
    `;
    return r;
  }
  const [r] = await sql`
    INSERT INTO cashflow_entries (source, kind, amount, note)
    VALUES ('global', 'kirim', ${amount}, ${note})
    RETURNING id, kind, amount, note, timestamp
  `;
  return r;
}

export async function deleteCashflowEntry(id: number) {
  const sql = getSQL();
  await sql`DELETE FROM cashflow_entries WHERE id = ${id}`;
}

export async function setMonthQoldiq(month: string, amount: number) {
  const sql = getSQL();
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('invalid month');
  await sql`
    INSERT INTO cashflow_month_qoldiq (month, amount, updated_at)
    VALUES (${month}, ${amount}, NOW())
    ON CONFLICT (month) DO UPDATE
    SET amount = EXCLUDED.amount, updated_at = NOW()
  `;
}

export async function deleteMonthQoldiq(month: string) {
  const sql = getSQL();
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('invalid month');
  await sql`DELETE FROM cashflow_month_qoldiq WHERE month = ${month}`;
}

export async function listCashflowKirim(limit = 200) {
  const sql = getSQL();
  const rows = await sql`
    SELECT id, amount, note, timestamp
    FROM cashflow_entries
    WHERE kind = 'kirim'
    ORDER BY timestamp DESC
    LIMIT ${limit}
  `;
  return rows.map((r: any) => ({ ...r, amount: +r.amount }));
}

// Har oy uchun: kirim, sotuv, qoldiq, boshlang'ich qoldiq, iste'mol, asl foyda
// Birinchi kirim/qoldiq oyidan to joriy oygacha
export async function getMonthlyCashflowBreakdown() {
  const sql = getSQL();

  // Eng erta oy: kirim yoki qoldiq
  const [firstKirim] = await sql`
    SELECT TO_CHAR(DATE(MIN(timestamp) AT TIME ZONE 'Asia/Tashkent'), 'YYYY-MM') as m
    FROM cashflow_entries WHERE kind = 'kirim'
  `;
  const [firstQoldiq] = await sql`SELECT MIN(month) as m FROM cashflow_month_qoldiq`;

  let startMonth: string | null = null;
  if (firstKirim && firstKirim.m) startMonth = firstKirim.m;
  if (firstQoldiq && firstQoldiq.m) {
    if (!startMonth || firstQoldiq.m < startMonth) startMonth = firstQoldiq.m;
  }
  if (!startMonth) return { months: [], currentMonth: fmtMonth(tashkentParts().y, tashkentParts().m) };

  const t = tashkentParts();
  const currentMonth = fmtMonth(t.y, t.m);

  // Per-month kirim
  const kirimRows = await sql`
    SELECT TO_CHAR(DATE(timestamp AT TIME ZONE 'Asia/Tashkent'), 'YYYY-MM') as month,
      COALESCE(SUM(amount), 0) as total,
      COUNT(*) as cnt
    FROM cashflow_entries
    WHERE kind = 'kirim'
    GROUP BY month
  `;
  const kirimByMonth = new Map<string, { amount: number; count: number }>();
  kirimRows.forEach((r: any) => kirimByMonth.set(r.month, { amount: +r.total, count: +r.cnt }));

  // Per-month sotuv (barcha botlar)
  const types = ['stars', 'gift', 'premium', 'premium_send', 'premium_1_12', 'uzgets_stars', 'uzgets_premium'];
  const sotuvRows = await sql`
    SELECT TO_CHAR(DATE(timestamp AT TIME ZONE 'Asia/Tashkent'), 'YYYY-MM') as month,
      COALESCE(SUM(price), 0) as total
    FROM orders
    WHERE type = ANY(${types})
    GROUP BY month
  `;
  const sotuvByMonth = new Map<string, number>();
  sotuvRows.forEach((r: any) => sotuvByMonth.set(r.month, +r.total));

  // Per-month qoldiq
  const qoldiqRows = await sql`SELECT month, amount FROM cashflow_month_qoldiq`;
  const qoldiqByMonth = new Map<string, number>();
  qoldiqRows.forEach((r: any) => qoldiqByMonth.set(r.month, +r.amount));

  // Iterate startMonth → currentMonth
  const months: Array<{
    month: string;
    kirim: number;
    kirimCount: number;
    sotuv: number;
    qoldiq: number | null;
    prevQoldiq: number | null;
    consumed: number | null;
    realProfit: number | null;
    isCurrent: boolean;
  }> = [];

  let cursor = startMonth;
  let prevQoldiq: number | null = 0;
  // Xavfsizlik cheklov: 60 oy
  for (let i = 0; i < 60 && cursor <= currentMonth; i++) {
    const k = kirimByMonth.get(cursor) || { amount: 0, count: 0 };
    const sotuv = sotuvByMonth.get(cursor) || 0;
    const qoldiq = qoldiqByMonth.has(cursor) ? qoldiqByMonth.get(cursor)! : null;
    const isCurrent = cursor === currentMonth;

    let consumed: number | null = null;
    let realProfit: number | null = null;
    if (qoldiq !== null && prevQoldiq !== null) {
      consumed = prevQoldiq + k.amount - qoldiq;
      realProfit = sotuv - consumed;
    }

    months.push({
      month: cursor,
      kirim: k.amount,
      kirimCount: k.count,
      sotuv,
      qoldiq,
      prevQoldiq,
      consumed,
      realProfit,
      isCurrent,
    });

    prevQoldiq = qoldiq;
    cursor = shiftMonth(cursor, 1);
  }

  // Eng yangi tepada
  months.reverse();

  return { months, currentMonth };
}

// ───── MONTHLY PLAN (REJA) ─────

export async function ensurePlanTable() {
  const sql = getSQL();
  await sql`
    CREATE TABLE IF NOT EXISTS monthly_plans (
      month TEXT PRIMARY KEY,
      target_profit BIGINT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
}

export async function getPlan(month: string): Promise<number | null> {
  const sql = getSQL();
  const rows = await sql`SELECT target_profit FROM monthly_plans WHERE month = ${month}`;
  if (rows.length === 0) return null;
  return +rows[0].target_profit;
}

export async function setPlan(month: string, target: number) {
  const sql = getSQL();
  await sql`
    INSERT INTO monthly_plans (month, target_profit)
    VALUES (${month}, ${target})
    ON CONFLICT (month) DO UPDATE
    SET target_profit = EXCLUDED.target_profit, updated_at = NOW()
  `;
}

export async function deletePlan(month: string) {
  const sql = getSQL();
  await sql`DELETE FROM monthly_plans WHERE month = ${month}`;
}

// Har bir kun uchun foydani qaytaradi (Tashkent vaqt zonasida).
// Faqat shu oyga tegishli kunlar (1 dan oyning oxirgi kunigacha).
export async function getDailyProfitsForMonth(month: string): Promise<Array<{ day: number; profit: number }>> {
  const sql = getSQL();
  const since = new Date(`${month}-01T00:00:00+05:00`).toISOString();
  const next = shiftMonth(month, 1);
  const until = new Date(`${next}-01T00:00:00+05:00`).toISOString();
  const rows = await sql`
    SELECT
      EXTRACT(DAY FROM (timestamp AT TIME ZONE 'Asia/Tashkent'))::int as day,
      COALESCE(SUM(price) FILTER (WHERE type = 'stars'), 0) as stars_rev,
      COALESCE(SUM(price) FILTER (WHERE type = 'gift'), 0) as gift_rev,
      COALESCE(SUM(price) FILTER (WHERE type = 'premium'), 0) as premium_rev,
      COALESCE(SUM(price) FILTER (WHERE type = 'premium_send'), 0) as ps_rev,
      COALESCE(SUM(price) FILTER (WHERE type = 'premium_send_stars'), 0) as ps_stars_rev,
      COUNT(*) FILTER (WHERE type = 'premium_1_12' AND amount = '1 oy') as p112_one,
      COUNT(*) FILTER (WHERE type = 'premium_1_12' AND amount = '12 oy') as p112_twelve
    FROM orders
    WHERE timestamp >= ${since} AND timestamp < ${until}
    GROUP BY day
    ORDER BY day ASC
  `;
  const bonusRows = await sql`
    SELECT EXTRACT(DAY FROM (timestamp AT TIME ZONE 'Asia/Tashkent'))::int as day, SUM(cost) as cost
    FROM bonus_redemptions
    WHERE timestamp >= ${since} AND timestamp < ${until} AND source = 'starsjoy'
    GROUP BY day
  `;
  const bonusByDay = new Map<number, number>(bonusRows.map((r: any) => [+r.day, +r.cost]));
  const profits = rows.map((r: any) => ({
    day: +r.day,
    profit:
      Math.round(+r.stars_rev * 0.12) +
      Math.round(+r.gift_rev * 0.12) +
      Math.round(+r.premium_rev * 0.10) +
      Math.round(+r.ps_rev * 0.10) +
      Math.round(+r.ps_stars_rev / 6) +
      (+r.p112_one * 18000) +
      (+r.p112_twelve * 48000) -
      (bonusByDay.get(+r.day) || 0),
  }));
  // Sotuv bo'lmagan kunda ham bonus chiqimi foydadan ayiriladi
  bonusByDay.forEach((cost, day) => {
    if (!profits.some((p) => p.day === day)) profits.push({ day, profit: -cost });
  });
  return profits.sort((a, b) => a.day - b.day);
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

// ───── ORDERS ─────

export async function addOrder(params: {
  orderNumber: string;
  type: string;
  username: string;
  amount: string;
  price: number;
  transactionId: string;
  status: string;
  timestamp: Date;
  msgKey?: string;
  profit?: number | null;
}) {
  const sql = getSQL();
  // msgKey = "<chat_id>:<message_id>" — Telegram webhook'ni qayta yuborsa
  // (timeout/retry) o'sha buyurtma ikkinchi marta yozilmasligi uchun.
  const msgKey = params.msgKey || null;
  await sql`
    INSERT INTO orders (order_number, type, username, amount, price, transaction_id, status, timestamp, msg_key, profit)
    VALUES (${params.orderNumber}, ${params.type}, ${params.username}, ${params.amount}, ${params.price}, ${params.transactionId}, ${params.status}, ${params.timestamp}, ${msgKey}, ${params.profit ?? null})
    ON CONFLICT (msg_key) DO NOTHING
  `;
}

/** Bonusga berilgan har 1 star uchun foydadan ayiriladigan summa (so'm). */
export const BONUS_STAR_COST = 220;

// UDONAT foydasi (01.12.2026): donat — aniq foyda (summa − StarsPaymee USDT × kurs, kanal xabaridan);
// Stars va Premium narxi StarsJoy bilan bir xil, shuning uchun StarsJoy formulasi: Stars 12%, Premium 10%.
export const UD_STARS_RATE = 0.12;
export const UD_PREMIUM_RATE = 0.10;

// Premium24 foydasi: Stars — har 50 tadan 2 500 so'm.
// Premium — (Premium24 narxi − StarsJoy narxi) + StarsJoy'ning shu tarifdagi 10% foydasi.
export const P24_STAR_PROFIT = 50;
export const P24_PREMIUM_PROFIT: Record<3 | 6 | 12, number> = {
  3: (187000 - 172000) + 17200,
  6: (247000 - 232000) + 23200,
  12: (447000 - 422000) + 42200,
};

export async function addBonusRedemption(params: {
  source: 'starsjoy' | 'premium24' | 'uzgets' | 'premiumsend';
  orderNumber: string;
  username: string;
  recipient: string;
  history: string;
  kind: 'stars' | 'gift';
  stars: number;
  timestamp: Date;
  msgKey?: string;
}) {
  const sql = getSQL();
  await sql`
    INSERT INTO bonus_redemptions (source, order_number, username, recipient, history, kind, stars, cost, timestamp, msg_key)
    VALUES (${params.source}, ${params.orderNumber}, ${params.username}, ${params.recipient}, ${params.history}, ${params.kind}, ${params.stars}, ${params.stars * BONUS_STAR_COST}, ${params.timestamp}, ${params.msgKey || null})
    ON CONFLICT (msg_key) DO NOTHING
  `;
}

export async function getBonusSummary() {
  const sql = getSQL();
  const todayStart = sql`DATE_TRUNC('day', NOW() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent'`;
  const monthStart = sql`DATE_TRUNC('month', NOW() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent'`;
  const [r] = await sql`
    SELECT
      COUNT(*) FILTER (WHERE timestamp >= ${todayStart}) as today_count,
      COALESCE(SUM(stars) FILTER (WHERE timestamp >= ${todayStart}), 0) as today_stars,
      COALESCE(SUM(cost) FILTER (WHERE timestamp >= ${todayStart}), 0) as today_cost,
      COUNT(*) FILTER (WHERE timestamp >= ${monthStart}) as month_count,
      COALESCE(SUM(stars) FILTER (WHERE timestamp >= ${monthStart}), 0) as month_stars,
      COALESCE(SUM(cost) FILTER (WHERE timestamp >= ${monthStart}), 0) as month_cost,
      COUNT(*) as total_count,
      COALESCE(SUM(stars), 0) as total_stars,
      COALESCE(SUM(cost), 0) as total_cost,
      COUNT(*) FILTER (WHERE kind = 'stars') as stars_count,
      COALESCE(SUM(stars) FILTER (WHERE kind = 'stars'), 0) as stars_stars,
      COUNT(*) FILTER (WHERE kind = 'gift') as gift_count,
      COALESCE(SUM(stars) FILTER (WHERE kind = 'gift'), 0) as gift_stars,
      COALESCE(SUM(cost) FILTER (WHERE source = 'starsjoy'), 0) as starsjoy_cost,
      COALESCE(SUM(cost) FILTER (WHERE source = 'premium24'), 0) as premium24_cost,
      COALESCE(SUM(cost) FILTER (WHERE source = 'uzgets'), 0) as uzgets_cost,
      COALESCE(SUM(cost) FILTER (WHERE source = 'premiumsend'), 0) as premiumsend_cost
    FROM bonus_redemptions
  `;
  const recent = await sql`
    SELECT source, order_number, username, recipient, history, kind, stars, cost, timestamp
    FROM bonus_redemptions ORDER BY timestamp DESC LIMIT 200
  `;
  return {
    costPerStar: BONUS_STAR_COST,
    today: { count: +r.today_count, stars: +r.today_stars, cost: +r.today_cost },
    month: { count: +r.month_count, stars: +r.month_stars, cost: +r.month_cost },
    total: { count: +r.total_count, stars: +r.total_stars, cost: +r.total_cost },
    byProject: { starsjoy: +r.starsjoy_cost, premium24: +r.premium24_cost, uzgets: +r.uzgets_cost, premiumsend: +r.premiumsend_cost },
    byKind: {
      stars: { count: +r.stars_count, stars: +r.stars_stars },
      gift: { count: +r.gift_count, stars: +r.gift_stars },
    },
    recent: recent.map((row: any) => ({
      source: row.source, orderNumber: row.order_number, username: row.username, recipient: row.recipient, history: row.history, kind: row.kind,
      stars: +row.stars, cost: +row.cost, timestamp: row.timestamp,
    })),
  };
}

export async function getAnalyticsData(period: string, source: string = 'all', from?: string, to?: string) {
  const sql = getSQL();
  const since = from ? new Date(from + 'T00:00:00+05:00').toISOString() : getSince(period);
  const types = sourceFilter(source);
  const psSinceISO = await getUzPsSinceISO(source);
  const rowCond = uzgetsRowCondition(sql, source, types, psSinceISO);

  // ── Sales revenue grouped by period ──
  let salesByPeriod: Array<{ label: string; revenue: number; orders: number }>;

  if (period === 'today') {
    // Hourly
    const rows = await sql`
      SELECT EXTRACT(HOUR FROM timestamp AT TIME ZONE 'Asia/Tashkent')::INTEGER as hour,
        COUNT(*) as orders,
        COALESCE(SUM(price), 0) as revenue
      FROM orders WHERE timestamp >= ${since} AND ${rowCond}
      GROUP BY hour ORDER BY hour ASC
    `;
    salesByPeriod = rows.map(r => ({
      label: String(+r.hour).padStart(2, '0') + ':00',
      revenue: +r.revenue, orders: +r.orders,
    }));
  } else if (period === '12months') {
    // Monthly
    const rows = await sql`
      SELECT TO_CHAR(timestamp AT TIME ZONE 'Asia/Tashkent', 'YYYY-MM') as month,
        TO_CHAR(timestamp AT TIME ZONE 'Asia/Tashkent', 'Mon') as month_name,
        COUNT(*) as orders,
        COALESCE(SUM(price), 0) as revenue
      FROM orders WHERE timestamp >= ${since} AND ${rowCond}
      GROUP BY month, month_name ORDER BY month ASC
    `;
    salesByPeriod = rows.map(r => ({
      label: r.month_name, revenue: +r.revenue, orders: +r.orders,
    }));
  } else if (period === '3months' || period === '6months') {
    // Weekly
    const rows = await sql`
      SELECT DATE_TRUNC('week', timestamp AT TIME ZONE 'Asia/Tashkent')::DATE as week_start,
        COUNT(*) as orders,
        COALESCE(SUM(price), 0) as revenue
      FROM orders WHERE timestamp >= ${since} AND ${rowCond}
      GROUP BY week_start ORDER BY week_start ASC
    `;
    salesByPeriod = rows.map(r => ({
      label: new Date(r.week_start).toLocaleDateString('uz', { day: '2-digit', month: '2-digit' }),
      revenue: +r.revenue, orders: +r.orders,
    }));
  } else {
    // Daily (week, month)
    const rows = await sql`
      SELECT DATE(timestamp AT TIME ZONE 'Asia/Tashkent') as date,
        COUNT(*) as orders,
        COALESCE(SUM(price), 0) as revenue
      FROM orders WHERE timestamp >= ${since} AND ${rowCond}
      GROUP BY DATE(timestamp AT TIME ZONE 'Asia/Tashkent') ORDER BY date ASC
    `;
    salesByPeriod = rows.map(r => ({
      label: new Date(r.date).toLocaleDateString('uz', { day: '2-digit', month: '2-digit' }),
      revenue: +r.revenue, orders: +r.orders,
    }));
  }

  // ── Visits grouped same way ──
  let visitsByPeriod: Array<{ label: string; humans: number; bots: number; total: number }>;

  if (period === 'today') {
    const rows = await sql`
      SELECT EXTRACT(HOUR FROM timestamp AT TIME ZONE 'Asia/Tashkent')::INTEGER as hour,
        COUNT(*) FILTER (WHERE NOT is_bot) as humans,
        COUNT(*) FILTER (WHERE is_bot) as bots,
        COUNT(*) as total
      FROM visits WHERE timestamp >= ${since}
      GROUP BY hour ORDER BY hour ASC
    `;
    visitsByPeriod = rows.map(r => ({
      label: String(+r.hour).padStart(2, '0') + ':00',
      humans: +r.humans, bots: +r.bots, total: +r.total,
    }));
  } else if (period === '12months') {
    const rows = await sql`
      SELECT TO_CHAR(timestamp AT TIME ZONE 'Asia/Tashkent', 'YYYY-MM') as month,
        TO_CHAR(timestamp AT TIME ZONE 'Asia/Tashkent', 'Mon') as month_name,
        COUNT(*) FILTER (WHERE NOT is_bot) as humans,
        COUNT(*) FILTER (WHERE is_bot) as bots,
        COUNT(*) as total
      FROM visits WHERE timestamp >= ${since}
      GROUP BY month, month_name ORDER BY month ASC
    `;
    visitsByPeriod = rows.map(r => ({
      label: r.month_name, humans: +r.humans, bots: +r.bots, total: +r.total,
    }));
  } else if (period === '3months' || period === '6months') {
    const rows = await sql`
      SELECT DATE_TRUNC('week', timestamp AT TIME ZONE 'Asia/Tashkent')::DATE as week_start,
        COUNT(*) FILTER (WHERE NOT is_bot) as humans,
        COUNT(*) FILTER (WHERE is_bot) as bots,
        COUNT(*) as total
      FROM visits WHERE timestamp >= ${since}
      GROUP BY week_start ORDER BY week_start ASC
    `;
    visitsByPeriod = rows.map(r => ({
      label: new Date(r.week_start).toLocaleDateString('uz', { day: '2-digit', month: '2-digit' }),
      humans: +r.humans, bots: +r.bots, total: +r.total,
    }));
  } else {
    const rows = await sql`
      SELECT DATE(timestamp AT TIME ZONE 'Asia/Tashkent') as date,
        COUNT(*) FILTER (WHERE NOT is_bot) as humans,
        COUNT(*) FILTER (WHERE is_bot) as bots,
        COUNT(*) as total
      FROM visits WHERE timestamp >= ${since}
      GROUP BY DATE(timestamp AT TIME ZONE 'Asia/Tashkent') ORDER BY date ASC
    `;
    visitsByPeriod = rows.map(r => ({
      label: new Date(r.date).toLocaleDateString('uz', { day: '2-digit', month: '2-digit' }),
      humans: +r.humans, bots: +r.bots, total: +r.total,
    }));
  }

  // ── Combined: merge by label ──
  const allLabels = new Set([
    ...salesByPeriod.map(s => s.label),
    ...visitsByPeriod.map(v => v.label),
  ]);
  const salesMap: Record<string, { revenue: number; orders: number }> = {};
  salesByPeriod.forEach(s => { salesMap[s.label] = { revenue: s.revenue, orders: s.orders }; });
  const visitsMap: Record<string, { humans: number; bots: number; total: number }> = {};
  visitsByPeriod.forEach(v => { visitsMap[v.label] = { humans: v.humans, bots: v.bots, total: v.total }; });

  const combined = [...allLabels].sort().map(label => ({
    label,
    visits: visitsMap[label]?.total || 0,
    orders: salesMap[label]?.orders || 0,
  }));

  return {
    salesByPeriod,
    visitsByPeriod,
    combined,
  };
}

export async function deleteOrder(id: number) {
  const sql = getSQL();
  await sql`DELETE FROM orders WHERE id = ${id}`;
}

// source: 'starsjoy' = stars,gift,premium | 'premium_send' | 'premium_1_12' | 'uzgets' | 'all'
// 'uzgets' alohida silos — 'all' filteriga qo'shilmaydi (foyda va maosh hisobiga ham ta'sir qilmaydi)
function sourceFilter(source: string): string[] {
  if (source === 'starsjoy') return ['stars', 'gift', 'premium', 'donat'];
  if (source === 'premium_send') return ['premium_send', 'premium_send_stars'];
  if (source === 'premium_1_12') return ['premium_1_12'];
  if (source === 'uzgets') return ['uzgets_stars', 'uzgets_premium', 'uzgets_donat'];
  if (source === 'premium24') return ['premium24_stars', 'premium24_premium', 'premium24_gift'];
  if (source === 'udonat') return ['udonat_donat', 'udonat_stars', 'udonat_premium'];
  return ['stars', 'gift', 'premium', 'donat', 'premium_send', 'premium_send_stars', 'premium_1_12']; // all (uzgets'siz)
}

// 'uzgets' manbasi uchun qator shartini quradi: uzgets_stars/uzgets_premium har doim,
// premium_send esa faqat UZ_PS_TRACKING_START sanasidan keyin (Abdullohga o'tgan sana).
// premium_send_stars (50/50 ulush, retroaktiv emas kerak emas — yangi tur) har doim kiradi.
// Boshqa manbalar uchun oddiy type = ANY(...) — xatti-harakat o'zgarmaydi.
// E'tibor: bu funksiya SYNC bo'lishi shart — sql`` natijasi thenable (PendingQuery)
// bo'lgani uchun async funksiyadan qaytarilsa, JS uni avtomatik await qilib,
// fragment o'rniga so'rov natijasini (qatorlarni) qaytarib yuboradi.
function uzgetsRowCondition(sql: ReturnType<typeof getSQL>, source: string, types: string[], psSinceISO: string | null) {
  if (source !== 'uzgets') return sql`type = ANY(${types})`;
  if (!psSinceISO) return sql`(type = ANY(${types}) OR type = 'premium_send_stars')`;
  return sql`(type = ANY(${types}) OR (type = 'premium_send' AND timestamp >= ${psSinceISO}) OR type = 'premium_send_stars')`;
}

async function getUzPsSinceISO(source: string): Promise<string | null> {
  if (source !== 'uzgets') return null;
  return new Date(`${await getUzPsTrackingStart()}T00:00:00+05:00`).toISOString();
}

export async function getOrderStats(period: string, from?: string, to?: string, source: string = 'all') {
  const sql = getSQL();
  const types = sourceFilter(source);
  const psSinceISO = await getUzPsSinceISO(source);
  const rowCond = uzgetsRowCondition(sql, source, types, psSinceISO);

  let since: string;
  let until: string;

  if (from) {
    since = new Date(from + 'T00:00:00+05:00').toISOString();
    until = to ? new Date(to + 'T23:59:59.999+05:00').toISOString() : new Date('2099-01-01').toISOString();
  } else {
    since = getSince(period);
    until = new Date('2099-01-01').toISOString();
  }

  const [overview] = await sql`
    SELECT
      COUNT(*) as total_orders,
      COALESCE(SUM(price), 0) as total_revenue,
      COUNT(*) FILTER (WHERE type = 'stars') as stars_count,
      COALESCE(SUM(price) FILTER (WHERE type = 'stars'), 0) as stars_revenue,
      COALESCE(SUM(CASE WHEN type = 'stars' THEN NULLIF(REGEXP_REPLACE(SPLIT_PART(amount, ' ', 1), '[^0-9]', '', 'g'), '')::INTEGER ELSE 0 END), 0) as stars_total_amount,
      COUNT(*) FILTER (WHERE type = 'gift') as gift_count,
      COALESCE(SUM(price) FILTER (WHERE type = 'gift'), 0) as gift_revenue,
      COALESCE(SUM(CASE WHEN type = 'gift' THEN NULLIF(REGEXP_REPLACE(SPLIT_PART(amount, ' ', 1), '[^0-9]', '', 'g'), '')::INTEGER ELSE 0 END), 0) as gift_total_stars,
      COUNT(*) FILTER (WHERE type = 'premium') as premium_count,
      COALESCE(SUM(price) FILTER (WHERE type = 'premium'), 0) as premium_revenue,
      COALESCE(SUM(CASE WHEN type = 'premium' THEN NULLIF(REGEXP_REPLACE(SPLIT_PART(amount, ' ', 1), '[^0-9]', '', 'g'), '')::INTEGER ELSE 0 END), 0) as premium_total_months,
      COUNT(*) FILTER (WHERE type = 'premium_send') as ps_count,
      COALESCE(SUM(price) FILTER (WHERE type = 'premium_send'), 0) as ps_revenue,
      COALESCE(SUM(CASE WHEN type = 'premium_send' THEN NULLIF(REGEXP_REPLACE(SPLIT_PART(amount, ' ', 1), '[^0-9]', '', 'g'), '')::INTEGER ELSE 0 END), 0) as ps_total_months,
      COUNT(*) FILTER (WHERE type = 'premium_send_stars') as ps_stars_count,
      COALESCE(SUM(price) FILTER (WHERE type = 'premium_send_stars'), 0) as ps_stars_revenue,
      COALESCE(SUM(CASE WHEN type = 'premium_send_stars' THEN NULLIF(REGEXP_REPLACE(SPLIT_PART(amount, ' ', 1), '[^0-9]', '', 'g'), '')::INTEGER ELSE 0 END), 0) as ps_stars_total_amount,
      COUNT(*) FILTER (WHERE type = 'premium_1_12') as p112_count,
      COALESCE(SUM(price) FILTER (WHERE type = 'premium_1_12'), 0) as p112_revenue,
      COUNT(*) FILTER (WHERE type = 'premium_1_12' AND amount = '1 oy') as p112_one_count,
      COALESCE(SUM(price) FILTER (WHERE type = 'premium_1_12' AND amount = '1 oy'), 0) as p112_one_revenue,
      COUNT(*) FILTER (WHERE type = 'premium_1_12' AND amount = '12 oy') as p112_twelve_count,
      COALESCE(SUM(price) FILTER (WHERE type = 'premium_1_12' AND amount = '12 oy'), 0) as p112_twelve_revenue,
      COALESCE(SUM(CASE WHEN type = 'premium_1_12' THEN NULLIF(REGEXP_REPLACE(SPLIT_PART(amount, ' ', 1), '[^0-9]', '', 'g'), '')::INTEGER ELSE 0 END), 0) as p112_total_months,
      COUNT(*) FILTER (WHERE type = 'uzgets_stars') as uz_stars_count,
      COALESCE(SUM(price) FILTER (WHERE type = 'uzgets_stars'), 0) as uz_stars_revenue,
      COALESCE(SUM(CASE WHEN type = 'uzgets_stars' THEN NULLIF(REGEXP_REPLACE(SPLIT_PART(amount, ' ', 1), '[^0-9]', '', 'g'), '')::INTEGER ELSE 0 END), 0) as uz_stars_total_amount,
      COUNT(*) FILTER (WHERE type = 'uzgets_premium') as uz_premium_count,
      COALESCE(SUM(price) FILTER (WHERE type = 'uzgets_premium'), 0) as uz_premium_revenue,
      COALESCE(SUM(CASE WHEN type = 'uzgets_premium' THEN NULLIF(REGEXP_REPLACE(SPLIT_PART(amount, ' ', 1), '[^0-9]', '', 'g'), '')::INTEGER ELSE 0 END), 0) as uz_premium_total_months,
      COUNT(*) FILTER (WHERE type = 'uzgets_premium' AND amount = '3 oy') as uz_3_count,
      COALESCE(SUM(price) FILTER (WHERE type = 'uzgets_premium' AND amount = '3 oy'), 0) as uz_3_revenue,
      COUNT(*) FILTER (WHERE type = 'uzgets_premium' AND amount = '6 oy') as uz_6_count,
      COALESCE(SUM(price) FILTER (WHERE type = 'uzgets_premium' AND amount = '6 oy'), 0) as uz_6_revenue,
      COUNT(*) FILTER (WHERE type = 'uzgets_premium' AND amount = '12 oy') as uz_12_count,
      COALESCE(SUM(price) FILTER (WHERE type = 'uzgets_premium' AND amount = '12 oy'), 0) as uz_12_revenue,
      COUNT(*) FILTER (WHERE type = 'donat') as donat_count,
      COALESCE(SUM(price) FILTER (WHERE type = 'donat'), 0) as donat_revenue,
      COUNT(*) FILTER (WHERE type = 'uzgets_donat') as uz_donat_count,
      COALESCE(SUM(price) FILTER (WHERE type = 'uzgets_donat'), 0) as uz_donat_revenue
    FROM orders WHERE timestamp >= ${since} AND timestamp <= ${until} AND ${rowCond}
  `;

  // Premium24 "Umumiy" ko'rinishining sotuv qatorlariga kirmaydi, lekin foydasiga qo'shiladi
  const [p24] = source === 'all' || source === 'premium24'
    ? await sql`
        SELECT
          COUNT(*) as orders,
          COALESCE(SUM(price), 0) as revenue,
          COUNT(*) FILTER (WHERE type = 'premium24_stars') as stars_count,
          COALESCE(SUM(price) FILTER (WHERE type = 'premium24_stars'), 0) as stars_revenue,
      COALESCE(SUM(CASE WHEN type = 'premium24_stars' THEN NULLIF(REGEXP_REPLACE(SPLIT_PART(amount, ' ', 1), '[^0-9]', '', 'g'), '')::INTEGER ELSE 0 END), 0) as stars_total_amount,
          COUNT(*) FILTER (WHERE type = 'premium24_premium') as premium_count,
          COALESCE(SUM(price) FILTER (WHERE type = 'premium24_premium'), 0) as premium_revenue,
      COALESCE(SUM(CASE WHEN type = 'premium24_premium' THEN NULLIF(REGEXP_REPLACE(SPLIT_PART(amount, ' ', 1), '[^0-9]', '', 'g'), '')::INTEGER ELSE 0 END), 0) as premium_total_months,
          COUNT(*) FILTER (WHERE type = 'premium24_premium' AND amount = '3 oy') as p3,
          COUNT(*) FILTER (WHERE type = 'premium24_premium' AND amount = '6 oy') as p6,
          COUNT(*) FILTER (WHERE type = 'premium24_premium' AND amount = '12 oy') as p12
        FROM orders
        WHERE timestamp >= ${since} AND timestamp <= ${until} AND type = ANY(${sourceFilter('premium24')})
      `
    : [{ orders: 0, revenue: 0, stars_count: 0, stars_revenue: 0, stars_total_amount: 0, premium_count: 0, premium_revenue: 0, premium_total_months: 0, p3: 0, p6: 0, p12: 0 }];

  // UDONAT: Premium24 kabi "Umumiy" sotuv qatorlariga kirmaydi, lekin foydasiga qo'shiladi
  const [ud] = source === 'all' || source === 'udonat'
    ? await sql`
        SELECT
          COUNT(*) as orders,
          COALESCE(SUM(price), 0) as revenue,
          COUNT(*) FILTER (WHERE type = 'udonat_donat') as donat_count,
          COALESCE(SUM(price) FILTER (WHERE type = 'udonat_donat'), 0) as donat_revenue,
          COALESCE(SUM(profit) FILTER (WHERE type = 'udonat_donat'), 0) as donat_profit,
          COUNT(*) FILTER (WHERE type = 'udonat_stars') as stars_count,
          COALESCE(SUM(price) FILTER (WHERE type = 'udonat_stars'), 0) as stars_revenue,
      COALESCE(SUM(CASE WHEN type = 'udonat_stars' THEN NULLIF(REGEXP_REPLACE(SPLIT_PART(amount, ' ', 1), '[^0-9]', '', 'g'), '')::INTEGER ELSE 0 END), 0) as stars_total_amount,
          COUNT(*) FILTER (WHERE type = 'udonat_premium') as premium_count,
          COALESCE(SUM(price) FILTER (WHERE type = 'udonat_premium'), 0) as premium_revenue
        FROM orders
        WHERE timestamp >= ${since} AND timestamp <= ${until} AND type = ANY(${sourceFilter('udonat')})
      `
    : [{ orders: 0, revenue: 0, donat_count: 0, donat_revenue: 0, donat_profit: 0, stars_count: 0, stars_revenue: 0, stars_total_amount: 0, premium_count: 0, premium_revenue: 0 }];
  const udStarsProfit = Math.round(+ud.stars_revenue * UD_STARS_RATE);
  const udPremiumProfit = Math.round(+ud.premium_revenue * UD_PREMIUM_RATE);

  // PremiumSend sotuvi 'premium_send' manbasida, bonus yozuvi esa 'premiumsend' nomi bilan
  const bonusSource = source === 'premium_send' ? 'premiumsend' : source;
  const [bonus] = source === 'all' || source === 'starsjoy' || source === 'premium24' || source === 'uzgets' || source === 'premium_send'
    ? await sql`
        SELECT COUNT(*) as cnt, COALESCE(SUM(stars), 0) as stars, COALESCE(SUM(cost), 0) as cost
        FROM bonus_redemptions
        WHERE timestamp >= ${since} AND timestamp <= ${until} AND ${source === 'all' ? sql`TRUE` : sql`source = ${bonusSource}`}
      `
    : [{ cnt: 0, stars: 0, cost: 0 }];

  const recent = await sql`
    SELECT id, order_number, type, username, amount, price, transaction_id, status, timestamp
    FROM orders
    WHERE timestamp >= ${since} AND timestamp <= ${until} AND ${rowCond}
    ORDER BY timestamp DESC
    LIMIT 100
  `;

  const daily = await sql`
    SELECT DATE(timestamp AT TIME ZONE 'Asia/Tashkent') as date,
      COUNT(*) as orders,
      COALESCE(SUM(price), 0) as revenue
    FROM orders
    WHERE timestamp >= ${since} AND timestamp <= ${until} AND ${rowCond}
    GROUP BY DATE(timestamp AT TIME ZONE 'Asia/Tashkent')
    ORDER BY date DESC
    LIMIT 30
  `;

  const topBuyers = await sql`
    SELECT username,
      COUNT(*) as orders,
      COALESCE(SUM(price), 0) as total_spent,
      COUNT(*) FILTER (WHERE type = 'stars') as stars_orders,
      COUNT(*) FILTER (WHERE type = 'gift') as gift_orders,
      COUNT(*) FILTER (WHERE type = 'premium') as premium_orders,
      COUNT(*) FILTER (WHERE type = 'premium_send') as ps_orders,
      COUNT(*) FILTER (WHERE type = 'premium_send_stars') as ps_stars_orders,
      COUNT(*) FILTER (WHERE type = 'premium_1_12') as p112_orders,
      COUNT(*) FILTER (WHERE type = 'uzgets_stars') as uz_stars_orders,
      COUNT(*) FILTER (WHERE type = 'uzgets_premium') as uz_premium_orders
    FROM orders
    WHERE timestamp >= ${since} AND timestamp <= ${until} AND username != '' AND ${rowCond}
    GROUP BY username
    ORDER BY total_spent DESC
    LIMIT 15
  `;

  const dailyStars = await sql`
    SELECT DATE(timestamp AT TIME ZONE 'Asia/Tashkent') as date,
      COUNT(*) as orders,
      COALESCE(SUM(
        NULLIF(REGEXP_REPLACE(SPLIT_PART(amount, ' ', 1), '[^0-9]', '', 'g'), '')::INTEGER
      ), 0) as total_stars
    FROM orders
    WHERE timestamp >= ${since} AND timestamp <= ${until} AND ${rowCond} AND (type = 'stars' OR type = 'gift' OR type = 'uzgets_stars' OR type = 'premium_send_stars')
    GROUP BY DATE(timestamp AT TIME ZONE 'Asia/Tashkent')
    ORDER BY date DESC
    LIMIT 30
  `;

  // Total stars amount
  const [starsTotal] = await sql`
    SELECT COALESCE(SUM(
      NULLIF(REGEXP_REPLACE(SPLIT_PART(amount, ' ', 1), '[^0-9]', '', 'g'), '')::INTEGER
    ), 0) as total_stars
    FROM orders
    WHERE timestamp >= ${since} AND timestamp <= ${until} AND ${rowCond} AND (type = 'stars' OR type = 'gift' OR type = 'uzgets_stars' OR type = 'premium_send_stars')
  `;

  // Daily premium months (for premium_send view)
  const dailyMonths = await sql`
    SELECT DATE(timestamp AT TIME ZONE 'Asia/Tashkent') as date,
      COUNT(*) as orders,
      COALESCE(SUM(
        NULLIF(REGEXP_REPLACE(SPLIT_PART(amount, ' ', 1), '[^0-9]', '', 'g'), '')::INTEGER
      ), 0) as total_months
    FROM orders
    WHERE timestamp >= ${since} AND timestamp <= ${until} AND ${rowCond} AND (type = 'premium' OR type = 'premium_send' OR type = 'premium_1_12' OR type = 'uzgets_premium')
    GROUP BY DATE(timestamp AT TIME ZONE 'Asia/Tashkent')
    ORDER BY date DESC
    LIMIT 30
  `;

  return {
    overview: {
      totalOrders: +overview.total_orders,
      totalRevenue: +overview.total_revenue,
      starsCount: +overview.stars_count,
      starsRevenue: +overview.stars_revenue,
      starsTotalAmount: +overview.stars_total_amount,
      giftCount: +overview.gift_count,
      giftRevenue: +overview.gift_revenue,
      giftTotalStars: +overview.gift_total_stars,
      premiumCount: +overview.premium_count,
      premiumRevenue: +overview.premium_revenue,
      premiumTotalMonths: +overview.premium_total_months,
      psCount: +overview.ps_count,
      psRevenue: +overview.ps_revenue,
      psTotalMonths: +overview.ps_total_months,
      psStarsCount: +overview.ps_stars_count,
      psStarsRevenue: +overview.ps_stars_revenue,
      psStarsTotalAmount: +overview.ps_stars_total_amount,
      p112Count: +overview.p112_count,
      p112Revenue: +overview.p112_revenue,
      p112OneCount: +overview.p112_one_count,
      p112OneRevenue: +overview.p112_one_revenue,
      p112TwelveCount: +overview.p112_twelve_count,
      p112TwelveRevenue: +overview.p112_twelve_revenue,
      p112TotalMonths: +overview.p112_total_months,
      totalStars: +starsTotal.total_stars,
      p24Orders: +p24.orders,
      p24Revenue: +p24.revenue,
      p24StarsCount: +p24.stars_count,
      p24StarsRevenue: +p24.stars_revenue,
      p24StarsTotalAmount: +p24.stars_total_amount,
      p24PremiumCount: +p24.premium_count,
      p24PremiumRevenue: +p24.premium_revenue,
      p24PremiumTotalMonths: +p24.premium_total_months,
      p243Count: +p24.p3,
      p246Count: +p24.p6,
      p2412Count: +p24.p12,
      p24StarsProfit: +p24.stars_total_amount * P24_STAR_PROFIT,
      p24PremiumRates: P24_PREMIUM_PROFIT,
      p24Profit:
        +p24.stars_total_amount * P24_STAR_PROFIT +
        +p24.p3 * P24_PREMIUM_PROFIT[3] +
        +p24.p6 * P24_PREMIUM_PROFIT[6] +
        +p24.p12 * P24_PREMIUM_PROFIT[12],
      udOrders: +ud.orders,
      udRevenue: +ud.revenue,
      udDonatCount: +ud.donat_count,
      udDonatRevenue: +ud.donat_revenue,
      udDonatProfit: +ud.donat_profit,
      udStarsCount: +ud.stars_count,
      udStarsRevenue: +ud.stars_revenue,
      udStarsTotalAmount: +ud.stars_total_amount,
      udStarsProfit,
      udPremiumCount: +ud.premium_count,
      udPremiumRevenue: +ud.premium_revenue,
      udPremiumProfit,
      udProfit: +ud.donat_profit + udStarsProfit + udPremiumProfit,
      bonusCount: +bonus.cnt,
      bonusStars: +bonus.stars,
      bonusCost: +bonus.cost,
      uzStarsCount: +overview.uz_stars_count,
      uzStarsRevenue: +overview.uz_stars_revenue,
      uzStarsTotalAmount: +overview.uz_stars_total_amount,
      uzPremiumCount: +overview.uz_premium_count,
      uzPremiumRevenue: +overview.uz_premium_revenue,
      uzPremiumTotalMonths: +overview.uz_premium_total_months,
      uz3Count: +overview.uz_3_count,
      uz3Revenue: +overview.uz_3_revenue,
      uz6Count: +overview.uz_6_count,
      uz6Revenue: +overview.uz_6_revenue,
      uz12Count: +overview.uz_12_count,
      uz12Revenue: +overview.uz_12_revenue,
      // Donat (o'yin to'lovlari): foyda sotuvning 12% i
      donatCount: +overview.donat_count,
      donatRevenue: +overview.donat_revenue,
      uzDonatCount: +overview.uz_donat_count,
      uzDonatRevenue: +overview.uz_donat_revenue,
    },
    recent: recent.map(r => ({
      id: +r.id,
      orderNumber: r.order_number,
      type: r.type,
      username: r.username,
      amount: r.amount,
      price: +r.price,
      transactionId: r.transaction_id,
      status: r.status,
      timestamp: r.timestamp,
    })),
    daily: daily.map(d => ({
      date: d.date,
      orders: +d.orders,
      revenue: +d.revenue,
    })),
    topBuyers: topBuyers.map(b => ({
      username: b.username,
      orders: +b.orders,
      totalSpent: +b.total_spent,
      starsOrders: +b.stars_orders,
      giftOrders: +b.gift_orders,
      premiumOrders: +b.premium_orders,
      psOrders: +b.ps_orders,
      psStarsOrders: +b.ps_stars_orders,
      p112Orders: +b.p112_orders,
      uzStarsOrders: +b.uz_stars_orders,
      uzPremiumOrders: +b.uz_premium_orders,
    })),
    dailyStars: dailyStars.map(d => ({
      date: d.date,
      orders: +d.orders,
      totalStars: +d.total_stars,
    })),
    dailyMonths: dailyMonths.map(d => ({
      date: d.date,
      orders: +d.orders,
      totalMonths: +d.total_months,
    })),
  };
}

// ───── Foyda: loyihalar kesimida (oldingi davr bilan solishtirish va 7 kunlik qator uchun) ─────
// Formulalar modad.astro dagi renderProfit/calcUzgets bilan bir xil bo'lishi SHART.
// Stavka o'zgarsa ikkala joyni ham yangilang.
export const UZ_PREMIUM_PROFIT: Record<3 | 6 | 12, number> = { 3: 15000, 6: 25000, 12: 35000 };
const PF_TYPES = [
  'stars', 'gift', 'premium', 'donat',
  'premium_send', 'premium_send_stars',
  'uzgets_stars', 'uzgets_premium', 'uzgets_donat',
  'premium24_stars', 'premium24_premium', 'premium24_gift',
  'udonat_donat', 'udonat_stars', 'udonat_premium',
];
// Daromad va buyurtma soni uchun turlarning loyihaga tegishliligi (premium24_gift foydaga kirmaydi, daromadga kiradi)
const PF_PROJECT_OF: Record<string, 'sj' | 'uz' | 'ps' | 'p24' | 'ud'> = {
  stars: 'sj', gift: 'sj', premium: 'sj', donat: 'sj',
  premium_send: 'ps', premium_send_stars: 'ps',
  uzgets_stars: 'uz', uzgets_premium: 'uz', uzgets_donat: 'uz',
  premium24_stars: 'p24', premium24_premium: 'p24', premium24_gift: 'p24',
  udonat_donat: 'ud', udonat_stars: 'ud', udonat_premium: 'ud',
};
export interface ProjectProfit { sj: number; uz: number; ps: number; p24: number; ud: number; jami: number; }
export type ProfitGran = false | true | 'day' | 'week' | 'month';

export async function getProjectProfit(sinceISO: string, untilISO: string, gran: ProfitGran = false): Promise<Array<ProjectProfit & { d: string; r: ProjectProfit; n: ProjectProfit }>> {
  const sql = getSQL();
  const g = gran === true ? 'day' : gran;
  const bucket = g === 'month' ? sql`TO_CHAR(DATE_TRUNC('month', timestamp AT TIME ZONE 'Asia/Tashkent'), 'YYYY-MM-DD')`
    : g === 'week' ? sql`TO_CHAR(DATE_TRUNC('week', timestamp AT TIME ZONE 'Asia/Tashkent'), 'YYYY-MM-DD')`
    : g === 'day' ? sql`DATE(timestamp AT TIME ZONE 'Asia/Tashkent')::text`
    : sql`''`;
  const rows = await sql`
    SELECT ${bucket} AS d,
      type,
      COUNT(*)::int AS cnt,
      COALESCE(SUM(price), 0)::float8 AS rev,
      COALESCE(SUM(NULLIF(REGEXP_REPLACE(SPLIT_PART(amount, ' ', 1), '[^0-9]', '', 'g'), '')::INTEGER), 0)::float8 AS amt,
      COUNT(*) FILTER (WHERE amount = '3 oy')::int AS m3,
      COUNT(*) FILTER (WHERE amount = '6 oy')::int AS m6,
      COUNT(*) FILTER (WHERE amount = '12 oy')::int AS m12,
      COALESCE(SUM(profit), 0)::float8 AS prof
    FROM orders
    WHERE timestamp >= ${sinceISO} AND timestamp <= ${untilISO} AND type = ANY(${PF_TYPES})
    GROUP BY 1, 2
  `;
  const byD = new Map<string, Record<string, any>>();
  for (const r of rows) {
    if (!byD.has(r.d)) byD.set(r.d, {});
    byD.get(r.d)![r.type] = r;
  }
  const z = { rev: 0, amt: 0, m3: 0, m6: 0, m12: 0, prof: 0, cnt: 0 };
  const out: Array<ProjectProfit & { d: string; r: ProjectProfit; n: ProjectProfit }> = [];
  for (const [d, t] of byD) {
    const g = (k: string) => t[k] || z;
    const r = { sj: 0, uz: 0, ps: 0, p24: 0, ud: 0, jami: 0 };
    const n = { sj: 0, uz: 0, ps: 0, p24: 0, ud: 0, jami: 0 };
    for (const [type, row] of Object.entries(t)) {
      const pj = PF_PROJECT_OF[type];
      if (!pj) continue;
      r[pj] += Math.round(+row.rev); n[pj] += +row.cnt;
      r.jami += Math.round(+row.rev); n.jami += +row.cnt;
    }
    const sj = Math.round(g('stars').rev * 0.12) + Math.round(g('gift').rev * 0.12)
      + Math.round(g('premium').rev * 0.10) + Math.round(g('donat').rev * 0.12);
    const ps = Math.round(g('premium_send').rev * 0.10) + Math.round(g('premium_send_stars').rev / 6);
    const up = g('uzgets_premium');
    const uz = Math.round(g('uzgets_stars').rev * 0.10)
      + up.m3 * UZ_PREMIUM_PROFIT[3] + up.m6 * UZ_PREMIUM_PROFIT[6] + up.m12 * UZ_PREMIUM_PROFIT[12]
      + Math.round(g('uzgets_donat').rev * 0.12);
    const pp = g('premium24_premium');
    const p24 = g('premium24_stars').amt * P24_STAR_PROFIT
      + pp.m3 * P24_PREMIUM_PROFIT[3] + pp.m6 * P24_PREMIUM_PROFIT[6] + pp.m12 * P24_PREMIUM_PROFIT[12];
    const ud = g('udonat_donat').prof + Math.round(g('udonat_stars').rev * UD_STARS_RATE)
      + Math.round(g('udonat_premium').rev * UD_PREMIUM_RATE);
    out.push({ d, sj, uz, ps, p24, ud, jami: sj + uz + ps + p24 + ud, r, n });
  }
  out.sort((a, b) => a.d.localeCompare(b.d));
  return out;
}

// Loyiha boshlangan sana (birinchi buyurtma, Toshkent vaqti)
export async function getFirstOrderDate(): Promise<string | null> {
  const sql = getSQL();
  const [row] = await sql`SELECT TO_CHAR(MIN(timestamp) AT TIME ZONE 'Asia/Tashkent', 'YYYY-MM-DD') AS d FROM orders WHERE type = ANY(${PF_TYPES})`;
  return row?.d || null;
}

// Buyer insights: new vs returning customers
export async function getBuyerInsights(period: string, source: string = 'all', from?: string, to?: string) {
  const sql = getSQL();
  const since = from ? new Date(from + 'T00:00:00+05:00').toISOString() : getSince(period);
  const until = to ? new Date(to + 'T23:59:59.999+05:00').toISOString() : new Date('2099-01-01').toISOString();
  const types = sourceFilter(source);
  const psSinceISO = await getUzPsSinceISO(source);
  const rowCond = uzgetsRowCondition(sql, source, types, psSinceISO);

  const periodBuyers = await sql`
    SELECT username, COUNT(*) as period_orders,
      MIN(timestamp) as first_in_period, MAX(timestamp) as last_in_period
    FROM orders
    WHERE timestamp >= ${since} AND timestamp <= ${until} AND username != '' AND ${rowCond}
    GROUP BY username
  `;

  if (periodBuyers.length === 0) {
    return { totalBuyers: 0, newBuyers: 0, returningBuyers: 0, newPercent: 0, returningPercent: 0, repeatInPeriod: 0, repeatPercent: 0, avgDaysBetween: null };
  }

  // Get TOTAL order count for each buyer (all time)
  const usernames = periodBuyers.map(b => b.username);
  const allTimeOrders = await sql`
    SELECT username, COUNT(*) as total_orders,
      MIN(timestamp) as first_ever, MAX(timestamp) as last_ever
    FROM orders
    WHERE username = ANY(${usernames}) AND ${rowCond}
    GROUP BY username
  `;
  const allTimeMap = new Map(allTimeOrders.map(r => [r.username, r]));

  const totalBuyers = periodBuyers.length;

  // "Qaytib kelgan" = umuman 2+ xaridi bor (barcha vaqt uchun)
  const returningBuyers = periodBuyers.filter(b => {
    const allTime = allTimeMap.get(b.username);
    return allTime && +allTime.total_orders >= 2;
  }).length;
  const newBuyers = totalBuyers - returningBuyers;

  // Repeat in period = shu davr ichida 2+ xarid
  const repeatInPeriod = periodBuyers.filter(b => +b.period_orders >= 2).length;

  // Average days between first and last purchase (all time) for returning buyers
  let avgDaysBetween: number | null = null;
  const returningList = periodBuyers.filter(b => {
    const allTime = allTimeMap.get(b.username);
    return allTime && +allTime.total_orders >= 2;
  });
  if (returningList.length > 0) {
    let totalDays = 0;
    returningList.forEach(b => {
      const allTime = allTimeMap.get(b.username)!;
      const first = new Date(allTime.first_ever).getTime();
      const last = new Date(allTime.last_ever).getTime();
      totalDays += (last - first) / (1000 * 60 * 60 * 24);
    });
    avgDaysBetween = Math.round((totalDays / returningList.length) * 10) / 10;
  }

  return {
    totalBuyers,
    newBuyers,
    returningBuyers,
    newPercent: Math.round((newBuyers / totalBuyers) * 100),
    returningPercent: Math.round((returningBuyers / totalBuyers) * 100),
    repeatInPeriod,
    repeatPercent: Math.round((repeatInPeriod / totalBuyers) * 100),
    avgDaysBetween,
  };
}

// Export all visits for CSV
export async function getAllVisits(period: string) {
  const sql = getSQL();
  const since = getSince(period);
  const rows = await sql`
    SELECT id, path, ip, country, is_bot, bot_name, timestamp, referrer, duration, session_id
    FROM visits
    WHERE timestamp >= ${since}
    ORDER BY timestamp DESC
    LIMIT 10000
  `;
  return rows.map(r => ({
    id: r.id, path: r.path, ip: r.ip, country: r.country,
    isBot: r.is_bot, botName: r.bot_name, timestamp: r.timestamp,
    referrer: r.referrer, duration: +r.duration, sessionId: r.session_id,
  }));
}
