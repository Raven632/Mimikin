import { useEffect, useRef, useState } from 'react';
import { useLayer, backCloses } from '../layers';
import { usePresence } from '../useClosing';
import { useSheetSwipe } from '../sheet';
import SheetHandle from './SheetHandle';
import { IconMore } from './icons';

// Лист или список — как у «⋯» окна игры: до 700 px лист снизу, шире — список над кнопкой (game.css, motion.css)
const moreKind = () => (window.matchMedia?.('(max-width: 700px)').matches ? 'sheet' : 'pop');

// Двойное касание строки: меню от первого уже уходит и касаний не берёт, второе попало бы в то, что под ним, — пролистнуло бы реплику или
// кадр, закрыло или нажало список, который эта строка открыла. Второе нажатие в том же месте съедаем; в другом — человек уже выбирает дальше
const eatSecond = ({ detail, clientX, clientY }) => {
  if (!detail) return;   // строку взяли с клавиатуры
  const kinds = ['pointerdown', 'click'];
  const off = () => kinds.forEach((k) => window.removeEventListener(k, eat, true));
  function eat(e) {
    if (Math.hypot(e.clientX - clientX, e.clientY - clientY) > 30) { off(); return; }
    e.preventDefault();
    e.stopPropagation();
  }
  kinds.forEach((k) => window.addEventListener(k, eat, true));
  setTimeout(off, 500);
};

// «Ещё» нижней панели просмотра (галерея игры, «Избранное», «Дальше похожие») и плеера сцены: то, что нужно не на каждом кадре. Вид и классы — те же,
// что у «⋯» окна игры (.modal-more-list, .modal-more-item): человек узнаёт меню сразу, новой детали в интерфейсе нет. Пока меню открыто,
// панель не гаснет: кнопка внутри .gallery-bar с aria-expanded (useAutoHide, galleryView.js).
// items — строки { key, icon, label, group, keep?, checked?, value?, hint?, disabled?, attrs? }: checked — переключатель (золотой
// бегунок), value — тихо справа («1×»), hint — клавиша справа (только там, где есть клавиатура); keep — меню не закрывается, чтобы было
// видно новое состояние. Строки разных групп — через черту. Нажатие — onPick(key): сами строки — только данные, их можно отбирать
// при отрисовке. title — шапка листа: на телефоне название альбома живёт здесь, а не строкой над кнопками. btnRef — сама кнопка: от
// неё открывается выбор сцены, когда «Смотреть сцену» ушла в меню. onOpen(открыто ли) — плееру сцены и показам: «Авто» и
// таймер показа под меню ждут, строки меню — про кадр, который видно
const ViewerMore = ({ t, items, onPick, title = '', btnRef = null, onOpen }) => {
  const [open, setOpen] = useState(false);
  // Строки пропали (кадр сменился, а у нового «Ещё» нет) — меню закрыто и само не откроется, когда строки вернутся
  if (open && !items.length) setOpen(false);
  const [shown, leaving] = usePresence(open, moreKind);
  const wrap = useRef(null);
  const list = useRef(null);
  // Вернуть фокус в просмотр, а не на кнопку: открыли мышью или пальцем. В сцене — всегда: там пробел и Enter листают реплики, и фокус,
  // оставшийся на кнопке, открывал бы меню снова
  const toView = useRef(false);
  useSheetSwipe(list, () => setOpen(false), shown);
  // Лист на телефоне — со своей записью в истории, как лист «Добавить игру» (AddGameMenu): «Назад» закрывает лист, а не весь просмотр.
  // Tab держим в меню: просмотр на весь экран, и дальше по странице — только кнопки того, что под ним
  useLayer(wrap, () => setOpen(false), { active: open, history: backCloses(), focus: '.modal-more-item' });
  // Меню снято вместе с панелью — оно тоже закрыто: иначе тот, кто под ним ждёт, ждал бы всегда
  useEffect(() => { onOpen?.(open); return () => onOpen?.(false); }, [open, onOpen]);
  // Меню, открытое мышью или пальцем, закрылось — фокус в сам просмотр, а не на «Ещё» (так делал и прежний переключатель «Как кино»):
  // после Esc кнопка с клавиатурной рамкой держала бы панель (useAutoHide), и в кино она не гасла. Открытое с клавиатуры возвращает
  // фокус на кнопку, как обычно (useLayer). Этот эффект идёт после useLayer: тот уже поставил фокус на кнопку
  useEffect(() => {
    if (open || !toView.current) return;
    toView.current = false;
    const at = document.activeElement;
    if (at && at !== document.body && !wrap.current?.contains(at)) return;
    wrap.current?.closest('.gallery-view, .scene')?.focus({ preventScroll: true });
  }, [open]);
  // Нажатие мимо меню только закрывает его: кадр под ним не листается и просмотр не закрывается (как окошко «Звук сцены»)
  useEffect(() => {
    if (!open) return undefined;
    const down = (e) => {
      if (wrap.current?.contains(e.target)) return;
      setOpen(false);
      if (e.button) return;   // после правой кнопки click не приходит — ловушка съела бы следующее нажатие
      const swallow = (c) => { c.preventDefault(); c.stopPropagation(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 500);
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [open]);
  if (!items.length) return null;
  const run = (it, e) => { if (!it.keep) { setOpen(false); eatSecond(e); } onPick(it.key); };
  // ↑ и ↓ — по строкам, по кругу
  const onKey = (e) => {
    const to = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!to) return;
    e.preventDefault();
    e.stopPropagation();
    const rows = [...list.current.querySelectorAll('.modal-more-item:not(:disabled)')];
    rows.at((rows.indexOf(document.activeElement) + to) % rows.length)?.focus();
  };
  return (
    <div className="modal-more viewer-more" ref={wrap}>
      <button ref={btnRef} type="button" className="gallery-play viewer-more-btn" aria-haspopup="menu" aria-expanded={open} aria-label={t.more_actions} data-tip={t.more_actions}
        onClick={(e) => { toView.current = e.detail > 0 || !!e.currentTarget.closest('.scene'); setOpen((v) => !v); }}>
        <IconMore />
      </button>
      {shown && <div className={`more-scrim${leaving ? ' leaving' : ''}`} aria-hidden="true" onClick={() => setOpen(false)} />}
      {shown && (
        <div ref={list} className={`modal-more-list${leaving ? ' leaving' : ''}`} role="menu" aria-label={title || t.more_actions} onKeyDown={onKey}>
          <SheetHandle />
          {title && <div className="viewer-more-title" data-sheet-grip>{title}</div>}
          {items.map((it, i) => {
            const Ic = it.icon;
            const sep = i > 0 && items[i - 1].group !== it.group;
            const sw = it.checked !== undefined;
            return [
              sep && <div key={`${it.key}-sep`} className="modal-more-sep" role="separator" />,
              <button key={it.key} type="button" role={sw ? 'menuitemcheckbox' : 'menuitem'} aria-checked={sw ? it.checked : undefined}
                className={`modal-more-item${sw ? ' switch' : ''}`} disabled={it.disabled} onClick={(e) => run(it, e)} {...it.attrs}>
                {Ic && <Ic />}
                <span className="viewer-more-label">{it.label}</span>
                {it.value && <span className="modal-more-size">{it.value}</span>}
                {it.hint && <span className="modal-more-size viewer-more-key" aria-hidden="true">{it.hint}</span>}
                {sw && <span className="others-knob" aria-hidden="true" />}
              </button>,
            ];
          })}
        </div>
      )}
    </div>
  );
};

export default ViewerMore;
