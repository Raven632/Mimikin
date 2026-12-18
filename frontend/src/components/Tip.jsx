import { useEffect, useRef, useState } from 'react';
import { placeNear } from '../floatPlace';

// Своя подсказка вместо системной title=: одна на всё приложение, читает data-tip
// у ближайшего предка. Системная плашка на Windows светло-серая и приходит через секунду,
// на телефоне её нет совсем, а клавишу в ней не выделить.
// Мышь — через 0,3 с; клавиатура — сразу на фокусе, если его перевели Tab или стрелкой (NAV_KEYS).
// Касанием не показываем (ни наведением, ни фокусом): там работают подписи на самих кнопках и строка под группой (HelpLine.jsx).
// Богатая подсказка (tipOf из richTip.js): у кнопки кроме data-tip есть data-tip-name — тогда плашка в три яруса: имя,
// одно предложение о том, что кнопка делает, и низ с клавишей и ценой («Платно: около…» или «Бесплатно»). Она приходит
// чуть позже простой: читать её дольше, и мимо пролетающая мышь её не поднимает.
// Место — у мыши, с хвостиком к ней (floatPlace.js, то же правило у списков «Сцены» и «Открыть»); пока плашка видна, следим за
// элементом: уехал (кнопка «Играть» ушла в угол, список перестроился) или исчез — подсказка гаснет, а не висит на старом месте.
// Подсказка, которая слово в слово повторяет видимую подпись, молчит: она ничего не добавляет. Подпись спрятана (узкое окно —
// один значок) — говорит: тогда это единственное слово у значка.
// Читалкам экрана: пока подсказка видна, кнопка ссылается на неё через aria-describedby; Escape закрывает
const DELAY = 300;
const DELAY_RICH = 400;
const TIP_ID = 'app-tip';
// Клавиши, которыми человек сам ведёт фокус: Tab и стрелки в группах (вкладки, карточки, списки).
// Подсказку на фокусе показываем только сразу после них: окно, открытое клавишей («?» — «Клавиши»), само ставит
// фокус на ✕, закрытый слой возвращает его на кнопку — и «Закрыть» всплывало, хотя никто туда не шёл.
// Фокус там всё равно :focus-visible (последнее нажатие было с клавиатуры), поэтому одной проверки мало
const NAV_KEYS = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);
// Shift+Tab начинается с Shift: сами по себе эти клавиши ни шага не отменяют
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta']);
// Свой фокус группа ставит в том же обработчике или кадром позже; фокус через секунду — уже не от шага
const NAV_FRESH = 1000;
// Элемент сдвинулся больше чем на столько — подсказку снимаем
const MOVED = 2;
// «(клавиша H)», «(H key)», «(Taste H)» в конце текста выносим в отдельную клавишу
const KEY_AT_END = /\s*\((?:клавиша|key|Taste)\s+([^)]+)\)\s*$|\s*\(([^)\s]+)\s+key\)\s*$/i;

const split = (text) => {
  const m = KEY_AT_END.exec(text);
  return m ? { text: text.slice(0, m.index), key: m[1] || m[2] } : { text, key: '' };
};

// Старые title= не трогаем в коде: при первом наведении переносим в data-tip, пока системная
// подсказка ещё не показалась, и она не дублирует нашу
const tipTarget = (node) => {
  if (!(node instanceof Element)) return null;
  const el = node.closest('[data-tip], [title]');
  if (!el || el.tagName === 'IFRAME') return null;
  if (!el.hasAttribute('data-tip')) {
    el.setAttribute('data-tip', el.getAttribute('title'));
  }
  el.removeAttribute('title');
  return el.getAttribute('data-tip') ? el : null;
};

const Tip = () => {
  const [tip, setTip] = useState(null); // { text, key, name, foot, el, rect, at }
  const box = useRef(null);
  const timer = useRef(0);
  const current = useRef(null);
  const hideRef = useRef(() => {});
  const rearm = useRef(false); // подсказку сняла слежка (элемент уехал): мышь двинулась — встанет заново; после щелчка, Escape, прокрутки — нет
  const mouse = useRef(null); // последнее место мыши: плашка встаёт к нему
  const described = useRef(null); // кнопка, которой мы сами поставили aria-describedby

  useEffect(() => {
    let navAt = -Infinity; // когда нажата клавиша шага (NAV_KEYS); любая другая клавиша и щелчок его сбрасывают
    const hide = () => {
      clearTimeout(timer.current);
      current.current = null;
      // Свою ссылку снимаем; чужую (поле с пояснением под ним) не трогали и не трогаем
      if (described.current) { described.current.removeAttribute('aria-describedby'); described.current = null; }
      setTip(null);
    };
    hideRef.current = hide;
    const show = (el, byMouse) => {
      if (!el.isConnected || current.current !== el) return;
      const name = el.getAttribute('data-tip-name') || '';
      const raw = el.getAttribute('data-tip') || '';
      // У богатой клавиша приходит отдельным атрибутом, из текста её не вырезаем
      const { text, key } = name ? { text: raw, key: el.getAttribute('data-tip-key') || '' } : el.hasAttribute('data-tip-key') ? { text: raw, key: el.getAttribute('data-tip-key') } : split(raw);
      // Подпись, которая обрезана, — тогда подсказка с полным названием; влезает целиком — повторять её нечего
      if (el.hasAttribute('data-tip-clipped') && el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight) return;
      // Простая подсказка без клавиши, равная видимой подписи («Кадры» у кнопки со словом «Кадры»), — тоже повтор. innerText не
      // видит спрятанного (display: none), поэтому у того же значка без слова подсказка остаётся. Обрезанная подпись (многоточие) —
      // не повтор: innerText отдаёт её целиком, а на экране видна часть
      const cut = el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight;
      if (!name && !key && !cut && text.trim() === (el.innerText ?? '').trim()) return;
      // Меню открыто или блок раскрыт — подсказка к кнопке ложилась бы на первые пункты; что кнопка делает, видно по открытому
      if (el.getAttribute('aria-expanded') === 'true') return;
      if (!text) return;
      const r = el.getBoundingClientRect();
      if (!el.hasAttribute('aria-describedby')) { el.setAttribute('aria-describedby', TIP_ID); described.current = el; }
      setTip({ text, key, name, foot: name ? el.getAttribute('data-tip-foot') || '' : '', paid: el.hasAttribute('data-tip-paid'), el, rect: r, at: byMouse ? mouse.current : null });
    };
    const over = (e) => {
      mouse.current = { x: e.clientX, y: e.clientY };
      if (e.pointerType === 'touch' || !window.matchMedia('(hover: hover)').matches) return;
      const el = tipTarget(e.target);
      if (!el || el === current.current) return;
      hide();
      rearm.current = false;
      current.current = el; // уже «ждёт», чтобы pointerout внутри кнопки не сбрасывал отсчёт
      timer.current = setTimeout(() => show(el, true), el.hasAttribute('data-tip-name') ? DELAY_RICH : DELAY);
    };
    // Подсказку сняли (элемент уехал) — мышь двинулась, и она встаёт заново у нового места
    const move = (e) => { if (!current.current && rearm.current) over(e); else mouse.current = { x: e.clientX, y: e.clientY }; };
    const out = (e) => {
      if (current.current && !current.current.contains(e.relatedTarget)) hide();
    };
    const focus = (e) => {
      // Только фокус, который человек перевёл сам: после щелчка мышью кнопка тоже в фокусе, подсказка мешала бы
      // На телефоне (нет наведения) подсказки при фокусе нет вовсе: после касания или закрытия окна фокус встаёт сам
      if (!window.matchMedia('(hover: hover)').matches) return;
      if (performance.now() - navAt > NAV_FRESH) return;
      const el = tipTarget(e.target);
      if (el && el.matches(':focus-visible')) { hide(); current.current = el; show(el); }
    };
    const key = (e) => {
      if (NAV_KEYS.has(e.key)) navAt = performance.now();
      else if (!MODIFIERS.has(e.key)) navAt = -Infinity;
      if (e.key === 'Escape' && current.current) hide();
    };
    const press = () => { navAt = -Infinity; hide(); };
    document.addEventListener('pointerover', over);
    document.addEventListener('pointermove', move, { passive: true });
    document.addEventListener('pointerout', out);
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', hide);
    document.addEventListener('pointerdown', press, true);
    document.addEventListener('keydown', key, true);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);
    return () => {
      hide();
      document.removeEventListener('pointerover', over);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerout', out);
      document.removeEventListener('focusin', focus);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('pointerdown', press, true);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', hide);
    };
  }, []);

  // Место считает floatPlace по размеру самой плашки. Дальше каждый кадр сверяем элемент с тем, где он был при показе
  useEffect(() => {
    const el = box.current;
    if (!tip || !el) return undefined;
    placeNear(el, tip.rect, { at: tip.at });
    let raf = 0;
    let frames = 0;
    let base = tip.rect;
    const watch = () => {
      const r = tip.el.isConnected ? tip.el.getBoundingClientRect() : null;
      frames += 1;
      // Первые кадры эталон не держим: у элемента может идти своё появление или переход при наведении. Эталон — место через 3 кадра
      if (r && frames === 3) { base = r; placeNear(el, r, { at: tip.at }); }
      const moved = r && frames > 3 && (Math.abs(r.left - base.left) > MOVED || Math.abs(r.top - base.top) > MOVED || Math.abs(r.width - base.width) > MOVED);
      // Элемент сдвинулся, но мышь всё ещё на нём (вкладки после подгрузки счётчиков, переход при наведении) — плашка
      // переезжает за ним; ушёл из-под мыши (кнопка «Играть» в углу) или исчез — гаснет
      if (moved) {
        const m = mouse.current;
        if (tip.at && m && m.x >= r.left && m.x <= r.right && m.y >= r.top && m.y <= r.bottom) {
          base = r;
          placeNear(el, r, { at: m });
        } else {
          hideRef.current();
          rearm.current = true;
          return;
        }
      }
      // Нажали (клавишей — фокус остался) и меню раскрылось: плашка уходит с него
      if (r && tip.el.getAttribute('aria-expanded') === 'true') {
        hideRef.current();
        return;
      }
      if (!r) {
        hideRef.current();
        rearm.current = true;
        return;
      }
      raf = requestAnimationFrame(watch);
    };
    raf = requestAnimationFrame(watch);
    return () => cancelAnimationFrame(raf);
  }, [tip]);

  if (!tip) return null;
  if (tip.name) {
    return (
      <div ref={box} id={TIP_ID} className="tip tip-rich" role="tooltip" style={{ visibility: 'hidden' }}>
        <b className="tip-name">{tip.name}</b>
        <span className="tip-text">{tip.text}</span>
        {(tip.key || tip.foot) && (
          <span className="tip-foot">
            {tip.foot && <span className={tip.paid ? 'tip-paid' : undefined}>{tip.foot}</span>}
            {tip.key && tip.key.split(' ').map((k) => <kbd key={k}>{k}</kbd>)}
          </span>
        )}
      </div>
    );
  }
  return (
    <div ref={box} id={TIP_ID} className="tip" role="tooltip" style={{ visibility: 'hidden' }}>
      <span>{tip.text}</span>
      {tip.key && tip.key.split(' ').map((k) => <kbd key={k}>{k}</kbd>)}
    </div>
  );
};

export default Tip;
