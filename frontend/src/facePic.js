// Какую картинку показывает лицо человека без листа лиц (PeopleFace) — по pic из ответа списка (сервер: services/people.js, view;
// решение — services/peoplePics.js). u — обычный вид; u0 — вид «Без спойлеров»: ранний, голова из уже найденной сцены или спрайт
// карты; spoil — безопасного вида нет, при «Без спойлеров» тогда значок. px / px0 — показан спрайт карты: рисуем крупными пикселями.
// cg — запись — голова из CG сцены: показанную голову H размывает, как кадры сцен (whois.css). v / v0 — скрытый тег при «Размывать»
// (services/hidden.js). → { src, px, cg, v } или null — картинки нет (значок)
export function facePic(pic, noSpoil) {
  if (!pic) return null;
  const early = !!noSpoil && !!pic.u0;
  const src = early ? pic.u0 : noSpoil ? (!pic.spoil && pic.u) || '' : pic.u || '';
  if (!src) return null;
  const px = !!(early ? pic.px0 : pic.px);
  return { src, px, cg: !!pic.cg && !px, v: (early ? pic.v0 : pic.v) || '' };
}
