import { useEffect, useState } from 'react';
import { currentMe } from './me';
import { useOthers } from './others';
import { toHere } from './friendsText.js';

export { hoursText, pickedBy, toHere, whoLabel } from './friendsText.js';

// «Друзья в этой игре» (сервер: api/src/services/friendsProgress.js): только числа тех, кто сам показывает прогресс, и взаимно.
// Страница ничего не решает о том, кого показать: берёт то, что ответил сервер. Состояние ключуется id игры, как остальные
// чтения окна игры, — ответ прошлой игры не рисуется поверх другой
const NONE = { id: null, data: null };

// Читаем только в общей библиотеке и не для игры на полке. Изменилось «Для других» (показываю прогресс, меня видно) — читаем заново:
// сервер на любое из них отвечает по-другому. hold — ворота окна игры (GameModal): ответ посреди полёта ставится после посадки
const now = (fn) => fn();
export function useFriendsHere(game, hold = now) {
  const o = useOthers();
  const [state, setState] = useState(NONE);
  const on = !!currentMe()?.shared && !game.shelf;
  useEffect(() => {
    if (!on) return undefined;
    let alive = true;
    fetch(`/api/journal/${encodeURIComponent(game.id)}/friends`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((d) => { if (alive) hold(() => { if (alive) setState({ id: game.id, data: toHere(d) }); }); });
    return () => { alive = false; };
  }, [game.id, on, o.share, o.visible, hold]);
  return on && state.id === game.id ? state.data : null;
}

// Друзья у вариантов «Выборов»: GET /choices/friends → { people:[имена], picks:{ вопрос: { номер_варианта: [номер в people] } } }
export function useFriendPicks(game, on) {
  const [state, setState] = useState(NONE);
  useEffect(() => {
    if (!on) return undefined;
    let alive = true;
    fetch(`/api/journal/${encodeURIComponent(game)}/choices/friends`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((d) => { if (alive) setState({ id: game, data: d && Array.isArray(d.people) && d.picks && typeof d.picks === 'object' ? d : null }); });
    return () => { alive = false; };
  }, [game, on]);
  return on && state.id === game ? state.data : null;
}

