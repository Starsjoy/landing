/**
 * Til versiyalari o'rtasidagi sahifa moslashuvi.
 *
 * O'zbekcha va ruscha sahifalar bir xil slug ishlatadi (`/premium` ↔
 * `/ru/premium`), shuning uchun ular uchun oddiy prefiks yetarli. Inglizcha
 * sahifalar esa inglizcha slug oldi (`/en/how-to-qollanma` emas, `/en/how-to-buy`),
 * shuning uchun aniq jadval kerak.
 *
 * Bu jadval ikki joyda ishlatiladi va ikkalasi ham sinxron bo'lishi shart:
 *  1. NavbarEn — til almashtirish tugmasi
 *  2. Har bir sahifaning `hreflangs` propi — Google hreflang'ni ikki tomonlama
 *     talab qiladi, ya'ni UZ sahifa EN'ga ko'rsatsa, EN ham UZ'ga ko'rsatishi kerak
 */

/** EN sahifa → uning o'zbekcha ekvivalenti */
export const EN_TO_UZ: Record<string, string> = {
  '/en/blog/telegram-stars-new-year-delays': '/blog/telegram-stars-yangi-yil-kechikish',
  '/en': '/',
  '/en/premium': '/premium',
  '/en/stars': '/stars',
  '/en/gifts': '/gifts',
  '/en/how-to-buy': '/qollanma',
  '/en/about': '/info',
  '/en/bonus': '/bonus',
  '/en/blog': '/blog',
  // Premium/Stars variant landing pages (SEO/AEO/GEO commercial pages)
  '/en/premium/3-months': '/premium/3-oy',
  '/en/premium/6-months': '/premium/6-oy',
  '/en/premium/12-months': '/premium/12-oy',
  '/en/stars/100': '/stars/100',
  '/en/stars/500-pack': '/stars/500-ta',
  '/en/stars/1000': '/stars/1000',
  '/en/stars/5000': '/stars/5000',
  '/en/stars/10000': '/stars/10000',
  // Donat (o'yin valyutasi) — slug uchala tilda bir xil
  '/en/donat': '/donat',
  '/en/donat/pubg-mobile': '/donat/pubg-mobile',
  '/en/donat/free-fire': '/donat/free-fire',
  '/en/donat/mobile-legends': '/donat/mobile-legends',
  '/en/donat/roblox': '/donat/roblox',
  '/en/donat/delta-force': '/donat/delta-force',
  '/en/donat/blood-strike': '/donat/blood-strike',
  '/en/donat/honor-of-kings': '/donat/honor-of-kings',
  '/en/donat/arena-breakout': '/donat/arena-breakout',
  // Blog maqolalari — EN slug o'zbekchadan farq qiladi, shuning uchun har biri
  // alohida yoziladi. Yozuv bo'lmasa NavbarEn dagi 🇺🇿 tugmasi o'quvchini
  // maqolaga emas, bosh sahifaga tashlaydi.
  '/en/blog/is-starsjoy-legit': '/blog/starsjoy-ishonchli-sharhlar-kafolat',
  '/en/blog/most-expensive-telegram-gifts': '/blog/eng-qimmat-telegram-sovgalari',
  '/en/blog/pay-for-telegram-ads-with-stars': '/blog/telegram-ads-stars-bilan',
  '/en/blog/telegram-stars-premium-statistics-2026': '/blog/telegram-stars-premium-statistika-2026',
  '/en/blog/sell-telegram-gift-fragment': '/blog/telegram-sovga-sotish-fragment',
  '/en/blog/cancel-telegram-premium-auto-renewal': '/blog/telegram-premium-obunani-bekor-qilish',
  '/en/blog/telegram-stars-glossary': '/blog/telegram-stars-atamalar-lugati',
  '/en/blog/telegram-channel-subscription-stars': '/blog/telegram-kanal-pullik-obuna-stars',
  '/en/blog/activate-telegram-premium-gift-code': '/blog/telegram-premium-sovga-kodini-faollashtirish',
  '/en/blog/telegram-star-messages': '/blog/telegram-xabar-uchun-pul-olish',
  '/en/blog/telegram-stars-giveaway': '/blog/telegram-stars-giveaway-otkazish',
  '/en/blog/telegram-gift-crafting': '/blog/telegram-gift-crafting',
  '/en/blog/telegram-halloween-bear': '/blog/telegram-halloween-bear',
  '/en/blog/telegram-premium-rich-text-editor': '/blog/telegram-premium-rich-text-editor',
  '/en/blog/telegram-account-hacked-stars-premium': '/blog/telegram-akkaunt-buzib-olinsa-stars-premium',
  '/en/blog/buy-telegram-stars-premium-from-abroad': '/blog/chet-elda-telegram-stars-premium-sotib-olish',
  '/en/blog/10000-telegram-stars-price': '/blog/telegram-stars-10000-narxi',
  '/en/blog/telegram-premium-6-months-price': '/blog/telegram-premium-6-oylik-narxi',
  '/en/blog/5000-telegram-stars-price': '/blog/telegram-stars-5000-narxi',
  '/en/blog/buy-telegram-premium-with-click-payme': '/blog/telegram-premium-click-payme',
  '/en/blog/500-telegram-stars-price': '/blog/telegram-stars-500-narxi',
  '/en/blog/telegram-premium-12-months-price': '/blog/telegram-premium-12-oylik',
  '/en/blog/cheapest-telegram-premium': '/blog/telegram-premium-eng-arzon',
  '/en/blog/1000-telegram-stars-price': '/blog/telegram-1000-stars-sotib-olish',
  '/en/blog/100-telegram-stars-price': '/blog/telegram-stars-100-narxi',
  '/en/blog/buy-less-than-100-telegram-stars': '/blog/telegram-stars-100-tadan-kam',
  '/en/blog/pay-telegram-premium-with-stars': '/blog/telegram-premium-stars-bilan',
  '/en/blog/cheapest-pubg-uc-uzbekistan': '/blog/pubg-uc-eng-arzon',
  '/en/blog/pubg-uc-click-payme': '/blog/pubg-uc-click-payme',
  '/en/blog/buy-pubg-uc-with-uzcard': '/blog/pubg-uc-uzcard',
};

/** O'zbekcha sahifa → uning inglizcha ekvivalenti (yuqoridagining teskarisi) */
export const UZ_TO_EN: Record<string, string> = Object.fromEntries(
  Object.entries(EN_TO_UZ).map(([en, uz]) => [uz, en]),
);

const SITE = 'https://starsjoy.uz';

/**
 * Bitta sahifa uchun to'liq hreflang ro'yxatini quradi.
 *
 * `uzPath` — o'zbekcha variantning yo'li (`/premium`, `/` va h.k.).
 * Inglizcha varianti bo'lmasa, ro'yxatga `en` qo'shilmaydi — mavjud bo'lmagan
 * URL'ga hreflang berish Google'da xato sifatida ko'rinadi.
 */
export function hreflangsFor(uzPath: string) {
  const ruPath = uzPath === '/' ? '/ru' : `/ru${uzPath}`;
  const out = [
    { lang: 'uz', href: SITE + (uzPath === '/' ? '' : uzPath) },
    { lang: 'ru', href: SITE + ruPath },
  ];
  const enPath = UZ_TO_EN[uzPath];
  if (enPath) out.push({ lang: 'en', href: SITE + enPath });
  return out;
}
