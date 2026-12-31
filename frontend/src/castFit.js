// Сколько первых имён ряда «Кто в сцене» (SceneCast) помещается в lines строк шириной W: «Все», имена, а если влезли не все — ещё
// выбранные из скрытых и «Ещё N». На компьютере строка одна, в листе «Фильтры» на телефоне — две: имён бывают десятки, и кнопки под
// ними уезжали бы за экран. Переносим, как браузер: чип, которому не хватило места, начинает новую строку
export const fitCount = ({ W, gap, all, more, widths }, value, lines = 1) => {
  const fits = (k) => {
    const row = [all, ...widths.slice(0, k), ...(k < widths.length ? [...(value || []).filter((v) => v >= k).map((v) => widths[v]), more] : [])];
    let n = 1;
    let x = 0;
    for (const w of row) {
      if (x && x + gap + w > W) { n += 1; x = w; } else x += (x ? gap : 0) + w;
    }
    return n <= lines;
  };
  let k = widths.length;
  while (k > 0 && !fits(k)) k--;
  return k;
};
