// Жесты двумя пальцами в окнах картинок и сцен — общее правило, чтобы касание и щипок не путались:
// - тихое касание: второй палец лёг не позже TAP_MS после первого, оба поднялись не позже TAP_MS после второго, ни один не
//   сдвинулся больше TAP_MOVE px, расстояние между ними не изменилось больше TAP_MOVE, третьего пальца не было. Это «скрыть»,
//   как H (App.jsx);
// - щипок: два пальца, расстояние между которыми изменилось больше чем на TAP_MOVE (isPinch). Это масштаб: такое касание
//   уже не станет «скрыть», даже если пальцы быстро подняли.
// Кто делает масштаб щипком, берёт spread и isPinch отсюда же
export const TAP_MS = 300;
export const TAP_MOVE = 10;

export const spread = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
export const isPinch = (from, now) => Math.abs(now - from) > TAP_MOVE;

// Следит за касаниями на root (document или окно); onTap(target) — тихое касание двумя пальцами, target — где лёг первый
// палец. onTap вернул true — жест взят: нажатие, которое браузер мог бы досочинить из него, гасим. Возвращает «снять»
export function onTwoFingerTap(root, onTap) {
  // g — касание, что идёт: first — когда лёг первый палец, second — второй, at — где легли (id → точка), d0 — расстояние; dead — уже
  // не касание (сдвинули, щипок, третий палец, долго)
  let g = null;
  const begin = (e) => {
    // Время самого касания, а не разбора: пока страница занята (картинка «Вместе»), события ждут, и быстрое касание сошло бы за долгое
    const now = e.timeStamp;
    if (!g || e.touches.length === 1) g = { first: now, second: 0, at: new Map(), d0: 0, dead: false, target: e.target };
    if (e.touches.length > 2) g.dead = true;
    for (const p of e.changedTouches) g.at.set(p.identifier, { x: p.clientX, y: p.clientY });
    if (e.touches.length === 2 && !g.second) {
      g.second = now;
      g.d0 = spread(e.touches[0], e.touches[1]);
      if (now - g.first > TAP_MS) g.dead = true;
    }
  };
  const move = (e) => {
    if (!g || g.dead) return;
    for (const p of e.changedTouches) {
      const o = g.at.get(p.identifier);
      if (o && Math.hypot(p.clientX - o.x, p.clientY - o.y) > TAP_MOVE) g.dead = true;
    }
    if (e.touches.length === 2 && g.second && isPinch(g.d0, spread(e.touches[0], e.touches[1]))) g.dead = true;
  };
  const end = (e) => {
    if (!g) return;
    if (e.type === 'touchcancel') g.dead = true;
    if (e.touches.length) return;
    const tap = !g.dead && g.second > 0 && g.at.size === 2 && e.timeStamp - g.second <= TAP_MS;
    const { target } = g;
    g = null;
    if (!tap || !onTap(target)) return;
    // Нажатие из этого же жеста (бывает у Android) не должно листать реплику или закрывать просмотр
    const swallow = (c) => { c.preventDefault(); c.stopPropagation(); };
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 400);
  };
  const opts = { capture: true, passive: true };
  root.addEventListener('touchstart', begin, opts);
  root.addEventListener('touchmove', move, opts);
  root.addEventListener('touchend', end, opts);
  root.addEventListener('touchcancel', end, opts);
  return () => {
    root.removeEventListener('touchstart', begin, opts);
    root.removeEventListener('touchmove', move, opts);
    root.removeEventListener('touchend', end, opts);
    root.removeEventListener('touchcancel', end, opts);
  };
}
