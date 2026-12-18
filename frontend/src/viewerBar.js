// Нижняя панель просмотра (галерея игры, «Избранное», «Дальше похожие»; владелец 12.12, вариант A): слева — чем смотреть, справа на
// постоянных местах — «Заполнить» или звук, сердце, «Ещё». На телефоне в панели не больше BAR_MAX кнопок в одну строку: раньше строка
// была вдвое шире экрана и сердце уезжало за край. Что не влезло слева, уходит строкой в «Ещё» (ViewerMore)
export const BAR_MAX = 5;
// Телефон — те же 560 px, что в gallery.css (.bar-btns)
export const BAR_PHONE = '(max-width: 560px)';
// Место под кнопки на телефоне 390 точек: панель без полей (390 − 24 − 16) и запас на шрифт. Кнопка-значок — 44, между кнопками — 6
export const BAR_ROOM = 342;
export const ICON_W = 44;
const GAP = 6;
// Ширина кнопки со словом: поля, рамка и значок — 31 точка, буква мелкого шрифта — до 8. С запасом: немецкое слово длиннее русского
export const wordW = (s) => 31 + 8 * String(s).length;

// left — кнопки слева в порядке панели: [{ key, rank, w }], rank — важность (меньше — важнее; пока идёт показ, первыми он и его секунды),
// w — ширина (wordW или ICON_W). right — сколько кнопок справа без «Ещё», menu — сколько строк «Ещё» уже есть. → { keep: Set ключей, что
// остаются в панели, more: нужна ли кнопка «Ещё» }. Важная кнопка, которая не влезла, не уступает место менее важной. На компьютере
// места хватает всем
export const fitBar = (left, right, menu, phone, room = BAR_ROOM) => {
  if (!phone) return { keep: new Set(left.map((x) => x.key)), more: menu > 0 };
  const fit = (more) => {
    let n = right + (more ? 1 : 0);
    let px = n * (ICON_W + GAP);
    const keep = new Set();
    for (const x of [...left].sort((a, b) => a.rank - b.rank)) {
      if (n + 1 > BAR_MAX || px + x.w + GAP > room) break;
      keep.add(x.key);
      n += 1;
      px += x.w + GAP;
    }
    return keep;
  };
  let keep = fit(menu > 0);
  // Слева не влезло, а «Ещё» ещё нет: она появится и сама займёт место
  if (menu === 0 && keep.size < left.length) keep = fit(true);
  return { keep, more: menu > 0 || keep.size < left.length };
};

// Секунды показа — одной кнопкой: нажатие меняет 3 → 5 → 10 → 20 → 3 (вместо четырёх кнопок в ряд). steps — STEPS из galleryView.js
export const nextStep = (s, steps) => steps[(steps.indexOf(s) + 1) % steps.length];
