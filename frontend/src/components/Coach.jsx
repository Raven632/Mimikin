import { useEffect, useRef, useState } from 'react';

// Подсказка первого раза — для экранов без мыши: маленькая записка со стрелкой у кнопки, смысл которой не угадать по значку
// («Без спойлеров»). Одна на всё приложение, как Tip.
// Кнопка помечена data-coach="ключ"; слова — t.feel.coach[ключ]. Правила:
//  — приходит один раз (localStorage): закрыли «Понятно», нажали на саму кнопку или мимо записки, кнопка ушла с экрана —
//    больше не приходит; не успела встать на экран (некуда) — придёт в другой раз;
//  — не больше одной за вкладку (sessionStorage): подряд это уже урок, а не подсказка; сама гаснет через AUTO_MS;
//  — не ложится на главную кнопку окна («Играть», «Сохранить»), на чужое окно, на плитки, кадры ленты, обложки библиотеки, кадры
//    окна игры и лица «Кто есть кто» (записка «Без спойлеров» легла было на портреты под переключателем — тогда она встаёт над ним);
//    пока открыт просмотр картинки, плеер сцены или сама игра (COVER), её нет вовсе: картинку закрывать нельзя ничем;
//  — любое касание снимает её, и это касание доходит до того, на что нажали (слушаем pointerdown, ничего не гасим; сама записка
//    касаний не ловит, кроме «Понятно»);
//  — на компьютере её нет: там всё то же говорит подсказка при наведении.
export const KEY = 'mimikin_coach_seen';
export const SESSION = 'mimikin_coach_shown';
const AUTO_MS = 9000;
const PRIMARY = '#modal-play-btn, .save-btn, .confirm-ok, .auth-submit';
const COVER = '.gallery-view, .scene, .game-frame';
const PICTURES = '.gallery-tile, .feed-frame, .game-card, .shelf-card, .whois-face, .screen-thumb';
const shownNow = () => { try { return !!sessionStorage.getItem(SESSION); } catch { return false; } };
const markShown = () => { try { sessionStorage.setItem(SESSION, '1'); } catch { /* без хранилища — по одной на загрузку страницы, см. cur */ } };

const seen = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const remember = (id) => { try { localStorage.setItem(KEY, JSON.stringify([...new Set([...seen(), id])])); } catch { /* без хранилища подсказка придёт ещё раз */ } };
const hit = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

// Кнопка целиком на экране и её не закрывает другое окно
const visible = (el) => {
  const r = el.getBoundingClientRect();
  if (r.width < 8 || r.height < 8 || r.top < 0 || r.bottom > window.innerHeight || r.left < 0 || r.right > window.innerWidth) return false;
  const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !!top && (el.contains(top) || top.contains(el));
};

// Картинка правда видна там, где легла бы записка: в пересечении двух рамок хоть одна точка принадлежит ей, а не окну сверху.
// Карточки библиотеки под открытым окном игры остаются в странице — без этой проверки они «закрывали» всё место для записки
const showsIn = (pic, el, box) => {
  const l = Math.max(pic.left, box.left); const r = Math.min(pic.right, box.right);
  const tp = Math.max(pic.top, box.top); const b = Math.min(pic.bottom, box.bottom);
  const xs = [l + 1, (l + r) / 2, r - 1]; const ys = [tp + 1, (tp + b) / 2, b - 1];
  return xs.some((x) => ys.some((y) => {
    const top = document.elementFromPoint(x, y);
    return !!top && el.contains(top);
  }));
};

const Coach = ({ t }) => {
  const [note, setNote] = useState(null); // { id, el }
  const box = useRef(null);
  const once = useRef(false);
  const cur = useRef(null);
  const waiting = useRef(null);
  const placeRef = useRef(null);
  const closeRef = useRef(null);

  useEffect(() => {
    if (!window.matchMedia?.('(hover: none)').matches) return undefined;
    // Записка, что побывала на экране, показана — это один раз, а не до «Понятно»: сняли её (кнопка
    // ушла с экрана, её закрыло окно, нажали мимо) — тоже запомнена. Пауза GAP_MS — от любого снятия: подряд не приходят
    const close = () => {
      const n = cur.current;
      if (n?.shown) remember(n.id);
      cur.current = null;
      setNote(null);
    };
    const place = () => {
      const n = cur.current;
      const el = box.current;
      if (!n || !el) return;
      if (!n.el.isConnected || !visible(n.el) || document.querySelector(COVER)) { close(); return; }
      const r = n.el.getBoundingClientRect();
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
      const spots = [{ top: r.bottom + 12, up: false }, { top: r.top - 12 - h, up: true }];
      const primary = [...document.querySelectorAll(PRIMARY)].filter((p) => !n.el.contains(p) && visible(p)).map((p) => p.getBoundingClientRect());
      const pics = [...document.querySelectorAll(PICTURES)].map((p) => ({ el: p, r: p.getBoundingClientRect() }));
      const ok = spots.find((s) => {
        if (s.top < 8 || s.top + h > window.innerHeight - 8) return false;
        const box = { left, right: left + w, top: s.top, bottom: s.top + h };
        return !primary.some((p) => hit(box, p)) && !pics.some((p) => hit(box, p.r) && showsIn(p.r, p.el, box));
      });
      // Некуда встать, не закрыв главную кнопку, — молчим до другого раза
      if (!ok) { el.style.visibility = 'hidden'; return; }
      el.style.left = `${left}px`;
      el.style.top = `${ok.top}px`;
      el.style.setProperty('--ax', `${Math.min(Math.max(14, r.left + r.width / 2 - left - 6), w - 26)}px`);
      el.classList.toggle('up', ok.up);
      el.style.visibility = 'visible';
      if (!n.shown) { n.shown = true; n.at = Date.now(); once.current = true; markShown(); }
    };
    const look = () => {
      if (cur.current) {
        if (cur.current.shown && Date.now() - cur.current.at > AUTO_MS) close(); else place();
        return;
      }
      if (once.current || shownNow() || document.querySelector(COVER)) return;
      const done = seen();
      const el = [...document.querySelectorAll('[data-coach]')].find((x) => !done.includes(x.getAttribute('data-coach')) && t.coach[x.getAttribute('data-coach')] && visible(x));
      // Кнопка должна простоять на месте два взгляда подряд: окно ещё открывается, страница ещё грузится — записка не мечется
      if (!el || waiting.current !== el) { waiting.current = el || null; return; }
      waiting.current = null;
      cur.current = { id: el.getAttribute('data-coach'), el };
      setNote(cur.current);
    };
    // Любое касание снимает записку, само оно идёт дальше. Нажали на саму кнопку — человек её нашёл. Пока записка ещё не встала
    // (невидима), касание её не трогает. Запоминает close(): показанная — значит один раз
    const down = (e) => {
      const n = cur.current;
      if (!n || !n.shown || !(e.target instanceof Element)) return;
      if (box.current?.contains(e.target) && e.target.closest('.coach-ok')) return;
      close();
    };
    const timer = setInterval(look, 700);
    document.addEventListener('pointerdown', down, true);
    window.addEventListener('scroll', place, true);
    placeRef.current = place;
    closeRef.current = close;
    return () => { clearInterval(timer); document.removeEventListener('pointerdown', down, true); window.removeEventListener('scroll', place, true); };
  }, [t]);

  useEffect(() => { if (note) placeRef.current?.(); }, [note]);

  if (!note) return null;
  const d = t.coach[note.id];
  return (
    <div ref={box} className="coach" role="note" data-coach-note={note.id} style={{ visibility: 'hidden' }}>
      <b>{d.title}</b>
      <span>{d.text}</span>
      <div className="coach-row">
        <button type="button" className="coach-ok" onClick={() => { remember(note.id); closeRef.current?.(); }}>{t.coach_ok}</button>
      </div>
    </div>
  );
};

export default Coach;
