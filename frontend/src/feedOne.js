// «По одному» в Ленте на телефоне (FeedOne.jsx): запоминание переключателя и чистые помощники жестов и слайдов
const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* без хранилища переключатель живёт до перезагрузки */ } };
export const readOne = () => read('rpg_feed_one') === '1';
export const writeOne = (on) => write('rpg_feed_one', on ? '1' : '0');

// Телефон боком: строк нет, справа полоса (вариант 4-B)
export const LAND_Q = '(orientation: landscape) and (max-height: 500px)';

// Слайды: кадры игр подряд, в конце — слайд «весь круг». pos/of — место кадра в главе («2 из 5»)
export const slidesOf = (rounds) => {
  const out = [];
  (rounds || []).forEach((round, r) => {
    for (const g of round) g.frames.forEach((frame, i) => out.push({ kind: 'frame', game: g.id, frame, pos: i + 1, of: g.frames.length, pick: g.pick || '', round: r }));
  });
  if (out.length) out.push({ kind: 'end' });
  return out;
};

// Ключ слайда в React: один кадр может прийти и в двух кругах (добор из уже показанных), поэтому в ключе номер круга
export const slideKey = (s) => (s.kind === 'end' ? 'end' : `${s.round}\n${s.game}\n${s.frame.file}`);

// Свайп вбок открывает альбом, но только не от края экрана: у краёв iOS ведёт «назад»
export const EDGE = 24;
export const SWIPE = 60;
export const swipeOf = ({ dx, dy, x0, vw }) => (Math.abs(dx) >= SWIPE && Math.abs(dx) >= 1.5 * Math.abs(dy) && x0 >= EDGE && x0 <= vw - EDGE ? 'album' : null);

// Двойной тап: два касания не дальше 300 мс и 30 px друг от друга, палец при каждом почти не сдвинулся
export const DOUBLE_MS = 300;
export const DOUBLE_PX = 30;
export const TAP_MOVE = 10;
export const tapOf = (prev, now) => {
  if (now.moved > TAP_MOVE) return 'single';
  if (prev && now.at - prev.at <= DOUBLE_MS && Math.hypot(now.x - prev.x, now.y - prev.y) <= DOUBLE_PX) return 'double';
  return 'single';
};
