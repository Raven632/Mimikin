import { Fragment, useEffect, useRef, useState } from 'react';
import { usePlacement } from '../placement';
import { IconMore } from './icons';
import PersonMark from './PersonMark';
import { useLayer } from '../layers';
import { usePresence } from '../useClosing';

// Редкие действия — статистика, ревизия, дозагрузка, выход — раньше лежали
// четырьмя кнопками над библиотекой и весили столько же, сколько поиск и фильтры.
// Их место здесь: нажимают их раз в месяц, а место они занимали на каждом экране.
// children — «Выйти» внизу, мелкой строкой. Язык и место на диске здесь были, но у них свои места — «Настройки → Вид и игра» и
// «Статистика → Место»: у вещи одно место.
// У пункта только подпись: серая строка под ней повторяла подпись другими словами. tip — подсказка при наведении, когда она говорит
// больше подписи (что внутри «Статистики»)
// badge у пункта — число новостей (например, в «Хочу поиграть»); пока меню закрыто,
// о них говорит точка на самой кнопке. count — число без новости (сколько людей сейчас здесь у «Вместе»): золотом и без точки
// person — кто вошёл: его знак стоит на самой кнопке меню, а в первой строке — знак, имя и роль; нажатие на неё открывает
// «Мой профиль» (onPerson). Без person (страница не узнала, кто вошёл) — прежние три точки
// group у пункта — номер части меню: между частями тонкая черта. Часть только из пунктов телефона: черта после неё тоже только на телефоне.
// onOpen — меню открыли: пункты зависят от данных, которые могли измениться (первое сердечко)
// here — кто ещё в библиотеке (hereNow.js): число на знаке. Сам список с «Позвать» — в окне «Вместе» (TogetherHub), пункт меню
const HeaderMenu = ({ items = [], label, children, person = null, onPerson, onOpen, here = [], t }) => {
  const [open, setOpen] = useState(false);
  const news = items.some(item => item.badge);
  const boxRef = useRef(null);
  const listRef = useRef(null);
  const [mounted, leaving] = usePresence(open);

  // Открытое меню — слой с записью в истории, как окна: «Назад» (кнопка, жест) закрывает меню и больше ничего. Фокус и Escape
  // остаются у меню (ниже): Escape оно ловит само, а фокус, как и раньше, не возвращаем
  usePlacement(listRef, mounted);
  useLayer(boxRef, () => setOpen(false), { active: open, modal: false, escape: false, trap: false, focus: false });

  useEffect(() => {
    if (!open) return undefined;
    // Закрываем по клику мимо и по Escape — иначе меню остаётся висеть
    // поверх страницы, когда человек передумал
    const onDown = (e) => { if (!boxRef.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="header-menu" ref={boxRef}>
      <button
        type="button"
        className={`header-menu-btn ${open ? 'active' : ''}${news ? ' has-news' : ''}`}
        onClick={() => { if (!open) onOpen?.(); setOpen(v => !v); }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={person && here.length ? `${label}. ${t.here.count(here.length)}` : label}
        data-tip={label}
      >
        {person ? <PersonMark person={person} size={32} crown={false} /> : <IconMore />}
        {person && here.length > 0 && <span className="here-n" aria-hidden="true" data-here="count">{here.length}</span>}
      </button>

      {mounted && (
        <div ref={listRef} className={`header-menu-list${leaving ? ' leaving' : ''}`} role="menu">
          {person && (
            <button type="button" className="menu-person" data-tip={t?.set_tab_account} onClick={() => { setOpen(false); onPerson?.(); }}>
              <PersonMark person={person} size={48} />
              <span className="menu-person-text">
                <span className="menu-person-name">{person.name}</span>
                <span className={`menu-person-role${person.isOwner ? ' adm' : ''}`}>{person.isOwner ? t?.role_owner : t?.role_user}</span>
              </span>
            </button>
          )}
          {items.map((item, at) => (
            <Fragment key={item.key}>
            {at > 0 && items[at - 1].group !== item.group && (
              <div role="separator" className={`header-menu-sep${items.filter((x) => x.group === items[at - 1].group).every((x) => x.className === 'mobile-only') ? ' mobile-only' : ''}`} />
            )}
            <button
              type="button"
              role="menuitem"
              data-tip={item.tip || undefined}
              className={`header-menu-item ${item.className || ''}`}
              onClick={() => { setOpen(false); item.onClick(); }}
            >
              <span className="header-menu-icon">{item.icon}</span>
              <span className="header-menu-text">{item.label}</span>
              {item.badge ? <span className="header-menu-badge">{item.badge}</span> : null}
              {!item.badge && item.count ? <span className="header-menu-count" data-menu-count>{item.count}</span> : null}
            </button>
            </Fragment>
          ))}
          {children && <div className="header-menu-extras">{children}</div>}
        </div>
      )}
    </div>
  );
};

export default HeaderMenu;
