import { useEffect, useState } from 'react';
import { useCoversHidden } from './coversHidden';
import { reducedMotion } from './windowFly';
import { fadeLevel, levelOf, release, setLevel } from './soundLevel';
import { galleryUrl } from './apiUrl';

// Музыка игры в её окне: титульная мелодия из System.json (GET /api/games/:id/theme) тихо играет, пока окно открыто.
// Каждое окно открывается тихим, нота включает музыку только в нём: звук без спроса в библиотеке, которую открывают при
// ком-то, неуместен. Раньше выбор запоминался на устройство — один раз нажал, и музыка вступала в каждом окне сама
const LEVEL = 0.2;
const FADE_MS = 700;

// Тема игры по её id: ответ сервера помним, чтобы листание стрелками окна не спрашивало одно и то же
const known = new Map();
const themeOf = (id) => {
  if (!known.has(id)) {
    known.set(id, fetch(`/api/games/${encodeURIComponent(id)}/theme`).then((r) => (r.ok ? r.json() : {})).then((d) => (typeof d?.f === 'string' ? galleryUrl(id, 'audio', d.f) : ''), () => ''));
  }
  return known.get(id);
};

// Громкость плавно к цели; звук плавно уходит и останавливается. Без анимации (reduce motion) и в свёрнутой вкладке — сразу.
// Через soundLevel.js: на iPhone volume не работает, там музыка шла на полную
const ramp = (audio, to, done) => {
  if (reducedMotion() || document.hidden || levelOf(audio) === to) { setLevel(audio, to); done?.(); return () => {}; }
  return fadeLevel(audio, to, FADE_MS, done);
};

// silent: окно ушло в игру («Играть») — мелодия затихает и до следующего открытия окна не возвращается.
// H (обложки скрыты) и свёрнутая вкладка глушат её же, но по возвращении она вступает снова
// hold — ворота окна игры (GameModal): пока окно летит из карточки, ответ сервера не ставит состояние, иначе окно
// перерисуется посреди полёта; без ворот — сразу
export function useTitleTheme(gameId, silent, hold = (apply) => apply()) {
  const [found, setFound] = useState({ id: '', url: '' });
  const url = found.id === gameId ? found.url : '';
  const [on, setOn] = useState(false);
  const [away, setAway] = useState(() => document.hidden);
  const hidden = useCoversHidden();
  // Игру запустили из этого окна — музыка в нём больше не нужна, пока его не откроют заново
  const [played, setPlayed] = useState('');
  if (silent && played !== gameId) setPlayed(gameId);

  useEffect(() => {
    let alive = true;
    themeOf(gameId).then((u) => { if (alive) hold(() => setFound({ id: gameId, url: u })); });
    return () => { alive = false; };
  }, [gameId, hold]);

  useEffect(() => {
    const onVis = () => setAway(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const quiet = silent || played === gameId || hidden || away;
  useEffect(() => {
    if (!url || !on || quiet) return undefined;
    const audio = new Audio(url);
    audio.loop = true;
    setLevel(audio, 0);
    let stop = () => {};
    let gone = false;
    // Браузер может не пустить звук без жеста (окно открыли без клика) — тогда просто тихо
    audio.play().then(() => { if (!gone) stop = ramp(audio, LEVEL); }, () => {});
    return () => {
      gone = true;
      stop();
      ramp(audio, 0, () => { audio.pause(); release(audio); });
    };
  }, [url, on, quiet]);

  return {
    has: !!url,
    on,
    toggle: () => setOn((v) => !v),
  };
}
