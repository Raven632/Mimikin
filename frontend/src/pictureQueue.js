import { useEffect, useState } from 'react';

// Раз в секунду: помощник проходит до 16 кадров в секунду, и снимок раз в 4 с показывал кадры, сделанные десятки кадров назад.
// Ответ дешёвый: память прохода и несколько десятков проверок файлов
const POLL_MS = 1000;

// Опрос, пока разбор идёт (on) и вкладка на виду. undefined — первого ответа нет; null — очереди нет (не владелец, разбор встал)
export function useQueue(on) {
  const [q, setQ] = useState(undefined);
  useEffect(() => {
    if (!on) return undefined;
    let alive = true;
    let timer = null;
    // Прежний ответ ещё не пришёл (сервер занят) — новый не шлём: запросы не копятся
    let asking = false;
    const load = () => {
      if (document.hidden || asking) return;
      asking = true;
      // Повисший ответ не держит опрос вечно; предел с запасом: ночью (CPU ограничен) ответ с поиском кадров ждущих игр бывает медленным
      fetch('/api/pictures/queue', { signal: AbortSignal.timeout(30000) }).then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive) setQ(d?.running ? d : null); }, () => {})
        .finally(() => { asking = false; });
    };
    load();
    timer = setInterval(load, POLL_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [on]);
  return on ? q : undefined;
}

// Сколько ещё ждать: минуты → «около 9 мин», «около 2 ч 10 мин», «около 3 дн.»; скорость ещё неизвестна — пусто
export function etaText(S, minutes) {
  if (!minutes) return '';
  if (minutes < 90) return S.eta_min(minutes);
  if (minutes < 48 * 60) {
    const h = Math.floor(minutes / 60);
    const m = Math.round((minutes % 60) / 5) * 5;
    return m === 60 ? S.eta_hours(h + 1, 0) : S.eta_hours(h, m);
  }
  return S.eta_days(Math.round(minutes / 1440));
}

