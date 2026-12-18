// Чистая часть правила места (placement.js): где встать окошку, не касаясь страницы — чтобы её проверял юнит-тест без браузера

export const EDGE = 8; // не ближе к краю экрана

const within = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.min(Math.max(v, lo), hi));

// anchor — { top, bottom } места, от которого окошко отсчитывает gap; box — { width, height, left } окошка как оно стоит сейчас
// (left — без сдвига); view — { width, height, top, bottom }: видимая часть экрана без шапки и вырезов.
// Возвращает { side: 'down' | 'up', room, cap, dx }: room — места на выбранной стороне, cap — потолок высоты (null — не нужен), dx — сдвиг вбок
export const planPlacement = ({ anchor, box, view, gap = 6 }) => {
  const down = view.bottom - anchor.bottom - gap - EDGE;
  const up = anchor.top - view.top - gap - EDGE;
  let side = 'down';
  if (box.height > down) side = box.height <= up || up > down ? 'up' : 'down';
  const room = Math.max(0, side === 'up' ? up : down);
  const cap = box.height > room ? Math.floor(room) : null;
  const dx = Math.round(within(box.left, EDGE, view.width - box.width - EDGE) - box.left);
  return { side, room, cap, dx };
};
