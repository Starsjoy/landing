/**
 * Inglizcha blog maqolalari ro'yxati — yagona manba.
 *
 * Uch joyda ishlatiladi va shuning uchun bir joyda saqlanadi:
 *   1. /en/blog indeks sahifasi
 *   2. scripts/gen-discovery.mjs → llms.txt dagi English bo'limi
 *   3. FooterEn dagi havolalar
 *
 * Yangi inglizcha maqola qo'shilganda faqat shu massivga qator qo'shiladi.
 */
import { STAR_PRICE, PREMIUM_PRICE, starsPrice, starPriceWithBonus, premiumPerMonth, fmt } from './prices';

/** Premium 12 oy: kunlik narx, o'nlikkacha yaxlitlangan. */
const premium12PerDay = Math.round(PREMIUM_PRICE[12] / 365 / 10) * 10;

export interface EnPost {
  slug: string;
  title: string;
  excerpt: string;
  /** ISO sana */
  date: string;
  tag: 'Stars' | 'Premium' | 'Gifts' | 'Guide' | 'Top-up';
}

// Eng yangisi birinchi
export const EN_POSTS: EnPost[] = [
  {
    slug: 'telegram-stars-new-year-delays',
    title: 'Telegram Stars delayed around New Year: Uzcard and Humo',
    excerpt:
      'A sent notification but no Stars? StarsJoy support observations from December 30, confirmations after waiting, and how to check an order without paying twice.',
    date: '2026-12-31',
    tag: 'Stars',
  },
  {
    slug: 'buy-pubg-uc-with-uzcard',
    title: 'Buy PUBG UC with Uzcard: in Uzbek Som, No Visa Needed',
    excerpt:
      'You do not need an international card for UC: an ordinary Uzcard in som is enough. Which cards work, why Midasbuy declines Uzcard, bank limits on big packs and where to get the receipt.',
    date: '2026-12-03',
    tag: 'Top-up',
  },
  {
    slug: 'pubg-uc-click-payme',
    title: 'Buy PUBG UC with Click or Payme: Uzcard and Humo',
    excerpt:
      'You can buy UC without an international card, with an ordinary card transfer in Click or Payme. The steps, how the fee affects the amount and when a payment does not go through automatically.',
    date: '2026-12-02',
    tag: 'Top-up',
  },
  {
    slug: 'cheapest-pubg-uc-uzbekistan',
    title: 'Cheapest PUBG UC: Which Pack Gives the Lowest Price, Uzcard, Humo',
    excerpt:
      'The price of PUBG UC depends on the pack size: in a big pack each UC is noticeably cheaper. What 1 UC costs in every pack, why small packs bought again and again cost more, and what to watch for in offers that look too cheap.',
    date: '2026-12-02',
    tag: 'Top-up',
  },
  {
    slug: 'pay-telegram-premium-with-stars',
    title: 'Can You Pay for Telegram Premium with Stars? Uzcard, Humo',
    excerpt:
      `Premium can be gifted with Stars: 3 months for 1,000, a year for 2,500 Stars. In UZS, 12 months of Premium cost ${fmt(PREMIUM_PRICE[12])} UZS, while 2,500 Stars cost ${fmt(starsPrice(2500))} UZS. Which route fits when.`,
    date: '2026-11-21',
    tag: 'Premium',
  },
  {
    slug: 'buy-less-than-100-telegram-stars',
    title: 'How to Buy Fewer Than 100 or 50 Telegram Stars with Uzcard or Humo',
    excerpt:
      `The Telegram app's smallest pack is 100 Stars. StarsJoy sells 50 Stars for ${fmt(starsPrice(50))} UZS, and for fewer you can convert a gift into Stars: 13 Stars for 5,000 UZS. A table shows which route is cheaper.`,
    date: '2026-11-05',
    tag: 'Stars',
  },
  {
    slug: '100-telegram-stars-price',
    title: `100 Telegram Stars Price in 2026 — ${fmt(starsPrice(100))} UZS, Pay with Uzcard or Humo`,
    excerpt:
      `100 Telegram Stars cost ${fmt(starsPrice(100))} UZS at StarsJoy (${STAR_PRICE} UZS per Star), paid with Uzcard or Humo and delivered in about 10 seconds, plus a +4 ⭐ bonus (~${starPriceWithBonus()} UZS per Star). Practically the same as the in-app price in Uzbekistan (25,399 UZS) — and what 100 Stars buy.`,
    date: '2026-11-04',
    tag: 'Stars',
  },
  {
    slug: '1000-telegram-stars-price',
    title: `1000 Telegram Stars Price in 2026 — ${fmt(starsPrice(1000))} UZS, Pay with Uzcard or Humo`,
    excerpt:
      `1000 Telegram Stars cost ${fmt(starsPrice(1000))} UZS at StarsJoy (${STAR_PRICE} UZS per Star), paid with Uzcard or Humo and delivered in about 10 seconds, plus a +40 ⭐ bonus (~${starPriceWithBonus()} UZS per Star). Compared with the in-app price in Uzbekistan (233,999 UZS) and what 1000 Stars buy.`,
    date: '2026-11-04',
    tag: 'Stars',
  },
  {
    slug: 'cheapest-telegram-premium',
    title: 'Cheapest Telegram Premium in 2026 — Where and How Much? Pay with Uzcard or Humo',
    excerpt:
      `The cheapest Telegram Premium is 12 months for ${fmt(PREMIUM_PRICE[12])} UZS (~${fmt(premiumPerMonth(12))} per month, ~${fmt(premium12PerDay)} per day), paid with Uzcard or Humo — about ${Math.round((1 - PREMIUM_PRICE[12] / 713000) * 100)}% less than a year on the in-app monthly plan. Plus a checklist for cheap offers.`,
    date: '2026-11-04',
    tag: 'Premium',
  },
  {
    slug: 'telegram-halloween-bear',
    title: 'Telegram Halloween Bear: Where to Get It With Uzcard or Humo',
    excerpt:
      "Telegram's new Halloween Bear gift costs 50 Stars. How to get it in Uzbekistan for 13,000 UZS with Uzcard or Humo, how long it stays on sale, and how to convert it to Stars.",
    date: '2026-10-31',
    tag: 'Gifts',
  },
  {
    slug: 'telegram-premium-12-months-price',
    title: `Telegram Premium 12 Months Price in 2026 — ${fmt(PREMIUM_PRICE[12])} UZS, Pay with Uzcard or Humo`,
    excerpt:
      `Telegram Premium for 12 months costs ${fmt(PREMIUM_PRICE[12])} UZS at StarsJoy (about ${fmt(premiumPerMonth(12))} UZS per month, ${fmt(premium12PerDay)} per day), paid with Uzcard or Humo — roughly ${fmt(Math.round((722000 - PREMIUM_PRICE[12]) / 10000) * 10000)} UZS less than a year in the app. Compared with 3 and 6 months.`,
    date: '2026-10-19',
    tag: 'Premium',
  },
  {
    slug: '500-telegram-stars-price',
    title: '500 Telegram Stars Price in 2026 (UZS, App, Fragment)',
    excerpt:
      `500 Telegram Stars cost ${fmt(starsPrice(500))} UZS at StarsJoy (${STAR_PRICE} UZS per Star): an honest comparison with the in-app and Fragment price, how many gifts 500 Stars buy, and delivery in about 10 seconds.`,
    date: '2026-10-10',
    tag: 'Stars',
  },
  {
    slug: 'buy-telegram-premium-with-click-payme',
    title: 'Pay for Telegram Premium with Click or Payme (2026 Guide)',
    excerpt:
      "How paying for Telegram Premium with Click or Payme works in Uzbekistan: prices for 3, 6 and 12 months, card-to-card transfer fees, step-by-step instructions and what to do if a payment fails.",
    date: '2026-10-10',
    tag: 'Premium',
  },
  {
    slug: '5000-telegram-stars-price',
    title: '5,000 Telegram Stars Price in 2026 (UZS, App, Fragment)',
    excerpt:
      `5,000 Telegram Stars cost ${fmt(starsPrice(5000))} UZS at StarsJoy (${STAR_PRICE} UZS per Star): an honest comparison with the in-app and Fragment price, what 5,000 Stars can actually buy, and delivery in about 10 seconds.`,
    date: '2026-10-07',
    tag: 'Stars',
  },
  {
    slug: 'telegram-premium-6-months-price',
    title: 'Telegram Premium 6 Months Price in 2026 (UZS, App, Fragment)',
    excerpt:
      `Telegram Premium for 6 months costs ${fmt(PREMIUM_PRICE[6])} UZS at StarsJoy (about ${fmt(Math.round(premiumPerMonth(6) / 100) * 100)} UZS per month): compared with the 3- and 12-month plans, the in-app and Fragment price, and how to pay with a local card.`,
    date: '2026-10-07',
    tag: 'Premium',
  },
  {
    slug: '10000-telegram-stars-price',
    title: '10,000 Telegram Stars Price in 2026 (UZS, App, Fragment)',
    excerpt:
      `10,000 Telegram Stars cost ${fmt(starsPrice(10000))} UZS at StarsJoy (${STAR_PRICE} UZS per Star): an honest comparison with the in-app and Fragment price, how to pay a large sum despite card limits, and delivery in about 10 seconds.`,
    date: '2026-09-30',
    tag: 'Stars',
  },
  {
    slug: 'buy-telegram-stars-premium-from-abroad',
    title: 'Can Uzbeks Abroad Buy Telegram Stars or Premium? (2026)',
    excerpt:
      "Uzbeks living in Russia, Turkey, Korea or any other country can still buy Telegram Stars or Premium: how paying through @StarsjoySupport with an Uzcard, Humo or Visa card works, with delivery in about 10 minutes.",
    date: '2026-09-21',
    tag: 'Stars',
  },
  {
    slug: 'telegram-account-hacked-stars-premium',
    title: 'Telegram Account Hacked: What Happens to Your Stars and Premium? (2026)',
    excerpt:
      "If your Telegram account is hacked, what happens to your Stars balance and Premium subscription? What to do in the first few minutes, how 2FA prevents it, and whether stolen Stars can be recovered.",
    date: '2026-09-16',
    tag: 'Stars',
  },
  {
    slug: 'telegram-gift-crafting',
    title: 'Telegram Gift Crafting: Combine Gifts Into a Rare One (2026)',
    excerpt:
      'Telegram\'s Gift Crafting feature: combine up to 4 collectible gifts into a new Rare or Legendary gift, how the success odds work, and the risk of losing everything you put in.',
    date: '2026-09-15',
    tag: 'Gifts',
  },
  {
    slug: 'telegram-premium-rich-text-editor',
    title: 'Telegram Premium Rich Text Editor: How to Write Long Posts (2026)',
    excerpt:
      "Telegram's new Rich Text Editor: write posts up to 32,000 characters with tables, headings and code blocks, how to open it, the AI assistant, and why it's Premium-only.",
    date: '2026-09-15',
    tag: 'Premium',
  },
  {
    slug: 'telegram-star-messages',
    title: 'Telegram Star Messages: Get Paid for Messages From Strangers (2026)',
    excerpt:
      'Telegram Premium users can charge 1-10,000 Stars for a message from someone outside their contacts: how to turn it on, what percentage you keep, and how to refund it.',
    date: '2026-09-10',
    tag: 'Stars',
  },
  {
    slug: 'telegram-stars-giveaway',
    title: 'How to Run a Telegram Stars Giveaway (2026)',
    excerpt:
      "Steps to run a Stars-prize giveaway in a channel or group: who's eligible, how winners are picked, and where to buy Stars cheaply enough to fund a large prize pool.",
    date: '2026-09-10',
    tag: 'Guide',
  },
  {
    slug: 'telegram-channel-subscription-stars',
    title: "How Telegram's paid channel subscriptions work with Stars",
    excerpt:
      'How to set up a recurring monthly paid subscription for a Telegram channel using Stars, and how subscribers join or cancel: pricing, where the Stars go, and how it differs from a paid post.',
    date: '2026-09-09',
    tag: 'Stars',
  },
  {
    slug: 'activate-telegram-premium-gift-code',
    title: 'How to activate a Telegram Premium gift code',
    excerpt:
      'How to activate a Telegram Premium gift code won in a channel giveaway or received via a link: the steps, how long codes stay valid, and what happens if you already have Premium.',
    date: '2026-09-09',
    tag: 'Premium',
  },
  {
    slug: 'cancel-telegram-premium-auto-renewal',
    title: 'How to Turn Off Telegram Premium Auto-Renewal (2026)',
    excerpt:
      'Step-by-step for iOS, Android and @PremiumBot, what happens to your remaining days after cancelling, and what to do if the cancel option is missing.',
    date: '2026-09-06',
    tag: 'Premium',
  },
  {
    slug: 'telegram-stars-glossary',
    title: 'Telegram Stars Glossary: 18 Key Terms Explained (2026)',
    excerpt:
      'Stars, Fragment, Collectible, TON, withdraw and refund explained in plain English — one glossary to understand any Telegram Stars guide.',
    date: '2026-09-06',
    tag: 'Stars',
  },
  {
    slug: 'is-starsjoy-legit',
    title: 'Is StarsJoy Legit? Reviews and Guarantees (2026)',
    excerpt:
      '8,000+ confirmed orders, 78 dated customer reviews averaging 4.9/5, and a 100% refund guarantee if delivery fails — every proof point and how to verify it yourself.',
    date: '2026-09-03',
    tag: 'Guide',
  },
  {
    slug: 'sell-telegram-gift-fragment',
    title: 'How to sell a Telegram gift on Marketplace or Fragment',
    excerpt:
      'Sell a collectible for Stars inside Telegram or export it through Fragment for TON — the exact steps, pricing method, fees and scam protection.',
    date: '2026-08-26',
    tag: 'Gifts',
  },
  {
    slug: 'telegram-stars-premium-statistics-2026',
    title: 'Telegram Stars & Premium Statistics 2026',
    excerpt:
      '1 billion+ users, 15 million Premium subscribers, $870M in H1 2025 revenue and a $220M loss. Stars pricing, what creators actually earn, and the Gifts market — every number sourced.',
    date: '2026-08-23',
    tag: 'Stars',
  },
  {
    slug: 'pay-for-telegram-ads-with-stars',
    title: 'How to pay for Telegram Ads with Stars',
    excerpt:
      'Who can pay with Stars, how the 30% discount works, where to find Buy Ads, and why Stars bought on a personal account cannot fund a campaign.',
    date: '2026-08-18',
    tag: 'Guide',
  },
  {
    slug: 'most-expensive-telegram-gifts',
    title: 'The most expensive Telegram gifts in 2026',
    excerpt:
      'The record sale on Fragment is a Plush Pepe at 88,888 GRAM. The top 10 collections, why the floor and the record differ by 14x inside one collection, and why a small supply does not mean a high price.',
    date: '2026-08-12',
    tag: 'Gifts',
  },
  {
    slug: 'telegram-stars-or-premium',
    title: 'Telegram Stars or Premium — which one do you need?',
    excerpt:
      'They are two separate products, not two tiers. Stars are money you spend inside Telegram; Premium is a subscription that changes the app. Buying the wrong one is the most common mistake.',
    date: '2026-08-07',
    tag: 'Guide',
  },
  {
    slug: 'telegram-premium-features',
    title: 'What Telegram Premium actually gives you',
    excerpt:
      'Every feature in 2026, grouped by what it changes — files, reading, personalisation, business. Plus the three things Premium does not do that people assume it does.',
    date: '2026-08-07',
    tag: 'Premium',
  },
  {
    slug: 'what-you-can-do-with-telegram-stars',
    title: 'What you can actually do with Telegram Stars',
    excerpt:
      'Eight concrete uses — paid posts, bots and Mini Apps, tips, paid reactions, gifts, ads — and the three things Stars cannot do.',
    date: '2026-08-07',
    tag: 'Stars',
  },
  {
    slug: 'cash-out-telegram-stars',
    title: 'How to cash out Telegram Stars in Uzbekistan',
    excerpt:
      "The official Fragment route needs a TON wallet and a 21-day wait, and is closed to ordinary users. What actually works here — payouts to Uzcard and Humo, without crypto.",
    date: '2026-08-07',
    tag: 'Stars',
  },
  {
    slug: 'is-buying-telegram-stars-safe',
    title: 'Is buying Telegram Stars safe? How to spot a scam',
    excerpt:
      'Delivery needs your username and nothing else. The warning signs that separate a real service from account theft, and what to do if you already gave something away.',
    date: '2026-08-07',
    tag: 'Stars',
  },
  {
    slug: 'telegram-sms-code-not-arriving',
    title: 'Telegram SMS code not arriving: how to get into your account',
    excerpt:
      'Why codes to +998 numbers get dropped, the fix that works in seconds if you are logged in elsewhere, the voice-call option, and the 2FA trap that loses accounts permanently.',
    date: '2026-08-07',
    tag: 'Guide',
  },
  {
    slug: 'telegram-premium-expired',
    title: 'Telegram Premium expired: what you lose and how to renew',
    excerpt:
      'Nothing is deleted — not your chats, not your files, not even the ones over 2 GB. What actually changes, what stays, and how to renew from Uzbekistan.',
    date: '2026-08-07',
    tag: 'Premium',
  },
  {
    slug: 'gift-telegram-premium',
    title: 'How to gift Telegram Premium to someone',
    excerpt:
      'You need their username and nothing else. What it costs, what they receive, why they pay nothing, and the one mistake that cannot be reversed.',
    date: '2026-08-07',
    tag: 'Gifts',
  },
  {
    slug: 'telegram-business-vs-premium',
    title: 'Telegram Business vs Premium: one subscription or two?',
    excerpt:
      'Business is not a separate purchase — it is part of Premium. What each side unlocks, which business features are worth the setup, and what your customers see without a subscription.',
    date: '2026-08-07',
    tag: 'Premium',
  },
];
