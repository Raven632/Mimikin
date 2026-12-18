import { useEffect, useRef, useState } from 'react';

// Подсказка для экранов без мыши (hover: none): подсказок при наведении там нет. Молчит почти всегда — говорит только про
// переключатель без видимой подписи (значок), результат которого не видно: «Вперемешку», музыка в окне игры. Кнопки с подписью
// и кнопки, что сами что-то открывают (панель, лист, окно, меню, игру), объяснять нечего — это видно по нажатию.
// Говорит не строкой в странице (она сдвигала содержимое), а сообщением App с «Отменить»: тот же Toast, что у остальных действий,
// третьего механизма нет. «Отменить» — то же нажатие ещё раз, переключатель возвращается.
// Слова — те же, что в подсказке на компьютере (атрибуты data-tip-name / data-tip / data-tip-foot, richTip.js).
// Компонент ничего не рисует: он только слушает нажатия в своей группе. На компьютере его нет вовсе: там то же говорит подсказка.
// scope — селектор группы, за кнопками которой следит компонент; t — t.feel
const SHOW_MS = 7000;
// Про кнопку — только при первом показе на этом устройстве (по имени кнопки): дальше человек её знает. «Выучено» записываем,
// когда сообщение правда показали, а не при нажатии: у молчащих кнопок оно иначе тратилось бы впустую. Набор в localStorage,
// не больше KNOWN_MAX имён
export const KNOWN = 'mimikin_help_seen';
const KNOWN_MAX = 80;
const known = () => { try { const a = JSON.parse(localStorage.getItem(KNOWN) || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
const learn = (key) => { try { localStorage.setItem(KNOWN, JSON.stringify([...known().filter((k) => k !== key), key].slice(-KNOWN_MAX))); } catch { /* без хранилища сообщение придёт ещё раз */ } };

const useTouchOnly = () => {
  const [on, setOn] = useState(() => window.matchMedia?.('(hover: none)').matches || false);
  useEffect(() => {
    const mq = window.matchMedia?.('(hover: none)');
    if (!mq) return undefined;
    const set = () => setOn(mq.matches);
    mq.addEventListener('change', set);
    return () => mq.removeEventListener('change', set);
  }, []);
  return on;
};

const HelpLine = ({ scope, t }) => {
  const touch = useTouchOnly();
  // Родитель может отдавать новый t на каждый рендер: слушатель читает его из ref и не переподписывается
  const tRef = useRef(t);
  useEffect(() => { tRef.current = t; });

  useEffect(() => {
    if (!touch) return undefined;
    let quiet = false;
    const say = (el, key) => {
      const pressed = el.getAttribute('aria-pressed');
      const name = el.getAttribute('data-tip-name');
      const foot = el.hasAttribute('data-tip-paid') ? el.getAttribute('data-tip-foot') : '';
      const text = el.getAttribute('data-tip') || '';
      // У платного переключателя вместо описания цена: цена важнее
      const tail = foot ? `${foot}.` : pressed === 'true' ? text : '';
      const message = `${name} ${pressed === 'true' ? tRef.current.on : tRef.current.off}. ${tail}`.trim();
      learn(key);
      // Своё же нажатие «Отменить» не должно вызвать новое сообщение: ставим метку на время клика
      const undo = () => { quiet = true; el.click(); quiet = false; };
      window.dispatchEvent(new CustomEvent('mimikin-help', { detail: { message, ms: SHOW_MS, undo } }));
    };
    const click = (e) => {
      if (quiet || !(e.target instanceof Element)) return;
      const el = e.target.closest('[data-tip-name]');
      if (!el || !el.closest(scope)) return;
      // Переключатель — тот, у кого есть aria-pressed и кто ничего не открывает. Открывающие (панель, лист, окно, меню: aria-haspopup /
      // aria-expanded / aria-controls) сами показывают результат, а у них aria-pressed значит «что-то выбрано», не «включено»
      if (!el.hasAttribute('aria-pressed') || el.hasAttribute('aria-haspopup') || el.hasAttribute('aria-expanded') || el.hasAttribute('aria-controls')) return;
      // Подпись видна на этом экране — кнопка объясняет себя сама. innerText не берёт то, что скрыто стилем (подпись, что на узком
      // экране уходит), а значок без слов даёт пустую строку
      if ((el.innerText || '').trim()) return;
      const key = el.getAttribute('data-tip-name');
      if (known().includes(key)) return;
      // Состояние читаем после того, как React перерисовал кнопку: «включено» — про то, что стало, а не что было
      setTimeout(() => { if (el.isConnected) say(el, key); }, 60);
    };
    document.addEventListener('click', click, true);
    return () => document.removeEventListener('click', click, true);
  }, [touch, scope]);

  return null;
};

export default HelpLine;
