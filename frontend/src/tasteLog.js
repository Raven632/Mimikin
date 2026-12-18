import { useEffect } from 'react';
import { useCoversHidden } from './coversHidden.js';
import { FRAME_PICKS } from './framePicks.js';

// Журнал вкуса в окне (сервер: services/taste.js, POST /api/taste/mark). Сердечко окно не отмечает: его пишет сам сервер при
// сохранении в избранное. Здесь — просмотр дольше четырёх секунд и «Похожие». Всё без ожидания ответа: журнал ничего не ломает.
// Без «По вкусу» (framePicks.js) журнал никому не нужен: отметок не шлём совсем
export const LOOK_MS = 4000;
// Тот же кадр раньше десяти минут повторно не шлём (сервер всё равно не прибавит): бережём запросы
export const RESEND_MS = 10 * 60 * 1000;

export const markKey = (kind, game, file) => `${kind}\n${game}\n${file}`;
export const shouldSend = (sent, key, now) => { const at = sent.get(key); return at === undefined || now - at >= RESEND_MS; };
// Картинки скрыты (H, два пальца) или человек ушёл со вкладки: пока так, просмотры не записываются
export const quiet = (doc = document) => !!doc.hidden || !!doc.querySelector('.app-container.covers-hidden');
// Картинки сайтов в журнал не идут (правила строгого отсева к ним не применить): сервер их тоже отклонит
const own = (file) => typeof file === 'string' && !file.startsWith('@web/');

const sent = new Map();
export function tasteMark(kind, game, file) {
  if (!FRAME_PICKS || !own(file) || !game || (kind === 'look' && quiet())) return;
  const key = markKey(kind, game, file);
  const now = Date.now();
  if (!shouldSend(sent, key, now)) return;
  sent.set(key, now);
  fetch('/api/taste/mark', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ game, file, kind }), keepalive: true }).catch(() => {});
}

// Кадр открыт и на нём смотрят (on) четыре секунды подряд — одна отметка «look». Сменили кадр, спрятали (H) или ушли со вкладки —
// отсчёт заново. Показ, который листает сам, сюда не зовёт: on у него ложь
export function useLookMark(game, file, on) {
  const covered = useCoversHidden();
  useEffect(() => {
    if (!FRAME_PICKS || !on || covered || !game || !own(file)) return undefined;
    const timer = setTimeout(() => tasteMark('look', game, file), LOOK_MS);
    const leave = () => { if (document.hidden) clearTimeout(timer); };
    document.addEventListener('visibilitychange', leave);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', leave); };
  }, [game, file, on, covered]);
}
