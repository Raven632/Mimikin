import { mood } from './mimicMood';

// Сотая игра в библиотеке: мимик выпускает монету «100». Сравниваем с тем, сколько игр было в прошлый раз в этом браузере:
// перешли через сто — монета; в первый раз (prev = 0, ничего не помним) — тихо запоминаем, иначе она показалась бы
// на каждом чужом устройстве. Список короче сотни (скрытые игры у людей) монету не даёт
const KEY = 'mimikin_games_seen';
export function hundredth(count) {
  try {
    const prev = Number(localStorage.getItem(KEY));
    localStorage.setItem(KEY, String(count));
    if (prev > 0 && prev < 100 && count >= 100) mood.festive('100');
  } catch { /* без хранилища — без праздника */ }
}
