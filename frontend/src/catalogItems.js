// Игры с itch.io — для вкладки «Найти» и списка «Отложенные»

// Число словами языка интерфейса: «1,6 тыс.», «27 тыс.», «1,2 млн» (en — «1.6K»). Язык — как в приложении (<html lang>), его ставит App
export const fmtCount = (n, lang = globalThis.document?.documentElement.lang || 'en') => (
  n >= 1000 ? new Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: n < 1e4 || (n >= 1e6 && n < 1e7) ? 1 : 0 }).format(n) : String(n)
);

// Языки одной строкой: «EN/JP». Так их пишут и окно игры, и карточки
const LANG_SHORT = { ja: 'JP', en: 'EN', zh: 'CN', ko: 'KR', es: 'ES', ru: 'RU' };
export const langsLabel = (langs) => (langs || []).map(l => LANG_SHORT[l] || l.toUpperCase()).join('/');

// Ключ и адрес страницы игры — свои. Ключ тот же, что у сервера в «Отложенных»
// (api/src/services/wishlist.js), — по нему закладка знает, отложена ли игра
export const catalogItem = (item) => ({ ...item, source: 'itch', key: `itch:${String(item.url).toLowerCase()}` });
