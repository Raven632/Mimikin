// Кадр тряски экрана сцены: сдвиг на v точек по направлению angle (градусы из сценария, шаг fx shake: 90 — вверх-вниз, как у
// плагина игры, что трясёт по вертикали; 0 или нет — вбок, как в движке). Свойством translate: оно складывается с transform
// увеличения (крупная картинка трясётся, не сбрасываясь); старый браузер без него — transform
export function shakeAt(v, angle, canTranslate) {
  if (!angle) return canTranslate ? { translate: `${v}px 0` } : { transform: `translateX(${v}px)` };
  const rad = (angle * Math.PI) / 180;
  const x = Math.round(v * Math.cos(rad) * 100) / 100 || 0, y = Math.round(v * Math.sin(rad) * 100) / 100 || 0;
  return canTranslate ? { translate: `${x}px ${y}px` } : { transform: `translate(${x}px, ${y}px)` };
}
