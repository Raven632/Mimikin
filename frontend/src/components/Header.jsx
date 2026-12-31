import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import HeaderMenu from './HeaderMenu';
import BrandMark from './BrandMark';
import { mood, sideAt } from '../mimicMood';
import { COVER_DRAG, coverDrag } from '../coverDrag';
import { layersOpen, windowOpen } from '../layers';
import { isNarrow, setHeaderSearchOpener } from '../headerSearch';
import { IconChest, IconBooks, IconImage, IconGlobe, IconSearch } from './icons';
import { useTabInk } from '../tabInk';

// Шапка — одна узкая строка, как у Steam, GOG и Jellyfin: знак библиотеки слева, рядом — разделы
// «Главная», «Библиотека», «Галерея» и «Найти», меню «⋯» справа. Раньше над названием был девиз, по бокам — линии и ромбы:
// около 80px украшения на каждом экране, а под шапкой ещё прилипает панель поиска. Место отдаём играм.
// Язык, место на диске и «Выйти» — мелкой строкой внизу меню «⋯»: нужны редко
// side — что стоит в шапке перед меню (значок загрузок JDownloader); toolsRef — место для глаза (на любой ширине) и «Добавить игру» (от 1100 точек) (Toolbar)
// searchRef — место поля поиска (.header-search, на любой странице одно): страницы кладут туда SearchBox порталом, App раздаёт узел по view.
// От 1100 поле стоит в строке шапки справа; ниже — лупа в .header-side открывает его строкой под рядом разделов, и оно видно, пока
// открыто, пока в нём есть текст или фокус. Лупы нет, пока страница поля не дала (слот пуст)
// queue — { count, paused, label, onOpen }: значок очереди поиска данных игр (нет очереди — null)
// person — кто вошёл ({ id, name, avatar, isOwner }): его знак — кнопка меню. onPerson — открыть «Мой профиль». here — кто сейчас
// здесь: число на знаке (HeaderMenu), сам список — в окне «Вместе»
// onSecret — пятый щелчок по знаку за 2 с (см. mimicMood.click): App выплёвывает обложку и открывает «Во что поиграть?»
// Мимик живой (mimicMood.js): мышь на знаке 160 мс — крышка вверх, над шапкой — глаза к курсору; фокус с клавиатуры
// и палец — сразу. Сторону считаем от середины места знака (.brand-slot), а не от svg с запасом клеток
const Header = ({ t, menuItems, onMenuOpen, onLogout, person = null, onPerson, here, view, onView, onWarm, onSecret, onDropGame, queue = null, side, toolsRef, searchRef }) => {
  const slot = useRef(null);
  const navRef = useRef(null);
  // Золотая черта под разделом одна и переезжает при смене (tabInk.js)
  useTabInk(navRef, view, '[aria-current="page"]');
  const found = useRef(null);
  // Строка открыта для страницы openFor: на другой странице она сама считается закрытой, но остаётся, если там текст или фокус в поле
  // (Главная → Библиотека во время набора) — это видят filled и :focus-within в CSS
  const [openFor, setOpenFor] = useState(null);
  const open = openFor === view;
  const setOpen = useCallback((on) => setOpenFor(on ? view : null), [view]);
  const [hasField, setHasField] = useState(false);
  const [filled, setFilled] = useState(false);
  const [focused, setFocused] = useState(false);
  // Слоту нужны оба: свой узел (следить за ним, ставить фокус) и отдача наружу — App держит его в состоянии, чтобы страницы перерисовались
  const setFound = useCallback((el) => { found.current = el; searchRef?.(el); }, [searchRef]);
  // Над знаком тащат обложку: золотая рамка (.drop-over) и поднятая крышка. swallowing — глотает, второй бросок не нужен
  const [over, setOver] = useState(false);
  const swallowing = useRef(false);
  const mouse = (e) => e.pointerType === 'mouse';
  // Что в слоте: есть ли поле и есть ли в нём текст. Следим нативно: события React из портала идут по дереву React, а не по DOM слота
  useEffect(() => {
    const el = found.current;
    if (!el) return undefined;
    const look = () => { setHasField(!!el.querySelector('.search-box')); setFilled(!!el.querySelector('.search-box.has-value')); };
    look();
    const watch = new MutationObserver(look);
    watch.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    // Фокус ушёл из слота, а поле пустое — строка закрывается (✕, Escape, «Готово» на клавиатуре). Не сразу: React ещё стирает текст
    // «Ушёл» для ряда над играми (ниже) — через 0,3 с: касание карточки снимает фокус раньше щелчка, и вернувшийся ряд увёл бы её из-под пальца
    let gone = 0;
    const into = () => { clearTimeout(gone); setFocused(true); };
    const out = (e) => {
      clearTimeout(gone);
      gone = setTimeout(() => setFocused(false), 300);
      if (e.relatedTarget && (el.contains(e.relatedTarget) || e.relatedTarget.closest?.('.header-find-btn'))) return;
      setTimeout(() => { if (!el.matches(':focus-within') && !el.querySelector('.search-box.has-value')) setOpenFor(null); }, 0);
    };
    el.addEventListener('focusin', into);
    el.addEventListener('focusout', out);
    return () => { clearTimeout(gone); watch.disconnect(); el.removeEventListener('focusin', into); el.removeEventListener('focusout', out); };
  }, []);
  // Телефон, пока печатают: клавиатура закрывает пол-экрана, и ряд со счётом и чипами уступает место найденному (toolbar.css, .head-typing).
  // Ряд прячется и возвращается над списком: насколько тот сдвинулся, на столько двигаем прокрутку — место под окном игры не уезжает
  const typing = focused && filled;
  useLayoutEffect(() => {
    const flip = (on) => {
      const list = document.querySelector('.library');
      const was = list?.getBoundingClientRect().top;
      document.documentElement.classList.toggle('head-typing', on);
      if (list && window.scrollY > 0) window.scrollBy({ top: list.getBoundingClientRect().top - was, behavior: 'instant' });
    };
    if (!typing) return undefined;
    flip(true);
    return () => flip(false);
  }, [typing]);

  // Порядок «показать, потом focus()» нужен для iOS — не переставлять. Открыть строку и поставить фокус. На iOS клавиатура открывается, только если focus() вызван в том же жесте, а в скрытое поле (display: none)
  // фокус не встаёт: сначала показываем строку синхронно. Страница без поля — null (Toolbar берёт это для ввода буквами на узком экране)
  const openRow = useCallback(() => {
    if (!found.current?.querySelector('.search-box input')) return null;
    if (isNarrow()) flushSync(() => setOpen(true));
    const input = found.current.querySelector('.search-box input');
    // Без прокрутки: шапка и так на экране, а браузер, показывая поле, сдвигал список на экран вверх
    input?.focus({ preventScroll: true });
    return input;
  }, [setOpen]);
  useEffect(() => { setHeaderSearchOpener(openRow); return () => setHeaderSearchOpener(null); }, [openRow]);

  // «/» — в поле шапки на любой странице, как на GitHub и YouTube: когда поверх нет окна (окна Галереи-вкладки — страница) и курсор не в поле
  // ввода. Страница без поля (слот пуст) клавишу не трогает: её старый обработчик (Toolbar) работает как раньше
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || e.isComposing || windowOpen()) return;
      if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      if (!found.current?.querySelector('.search-box input')) return;
      e.preventDefault();
      openRow();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [openRow]);

  // Лупа: закрытую строку открывает, открытую прячет вместе с текстом, как ✕: останься он в спрятанном поле, было бы не понять, куда делись
  // игры. Фокус снимаем сами: пока он в поле, строка видна и без .open (перешли на другую вкладку, а он остался)
  const rowOn = open || filled;
  const toggleFind = () => {
    if (!rowOn && !found.current.matches(':focus-within')) { openRow(); return; }
    found.current.querySelector('.search-clear')?.click();
    found.current.querySelector('.search-box input')?.blur();
    setOpen(false);
  };
  return (
    <header
      data-app-head
      onPointerMove={(e) => { if (mouse(e)) mood.look(e.target.closest('.brand') ? null : sideAt(e.clientX, slot.current)); }}
      onPointerLeave={(e) => { if (mouse(e)) mood.look(null); }}
    >
      <div className="header-inner">
        {/* Знак с названием — на главную, как на любом сайте */}
        <a className={`brand${over ? ' drop-over' : ''}`} data-drop={over || undefined} href="./" data-tip={onView ? t.nav_home : t.subtitle}
          onPointerEnter={(e) => { if (mouse(e)) mood.hover(sideAt(e.clientX, slot.current)); }}
          onPointerMove={(e) => { if (mouse(e)) mood.hover(sideAt(e.clientX, slot.current)); }}
          onPointerLeave={(e) => (mouse(e) ? mood.hover(e.currentTarget.matches(':focus-visible') ? 0 : null) : mood.hoverNow(null))}
          onPointerDown={(e) => { mood.press(); if (!mouse(e)) mood.hoverNow(0); }}
          onPointerUp={(e) => { if (!mouse(e)) mood.hoverNow(null); }}
          onPointerCancel={() => mood.hoverNow(null)}
          onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) mood.hoverNow(0); }}
          onBlur={() => mood.hoverNow(null)}
          // Обложка, брошенная на знак: сразу крышка вверх и золотая рамка (место, куда бросать), на «бросить» мимик глотает её
          // пикселями знака (до 400 мс), и дальше обычный запуск (withIntro). Клавиатуре и касанию это не нужно: тащит только мышь
          onDragEnter={(e) => { if (onDropGame && e.dataTransfer.types.includes(COVER_DRAG)) { e.preventDefault(); setOver(true); mood.hoverNow(0); } }}
          onDragOver={(e) => { if (onDropGame && e.dataTransfer.types.includes(COVER_DRAG)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setOver(true); mood.hoverNow(0); } }}
          // dragleave приходит и при переходе на вложенный элемент знака (название): тогда рамку не снимаем
          onDragLeave={(e) => { if (e.currentTarget.contains(e.relatedTarget)) return; setOver(false); mood.hoverNow(null); }}
          onDrop={(e) => {
            if (!onDropGame || !e.dataTransfer.types.includes(COVER_DRAG)) return;
            e.preventDefault();
            setOver(false);
            mood.hoverNow(null);
            const { game, from } = coverDrag;
            if (!game || swallowing.current) return;
            swallowing.current = true;
            setTimeout(() => { swallowing.current = false; onDropGame(game, from); }, mood.swallow(layersOpen()));
          }}
          onClick={(e) => {
            if (!onView) return;
            e.preventDefault();
            onView('home');
            if (mood.click()) onSecret?.();
          }}>
          <span className="brand-slot" ref={slot}><BrandMark size={32} live /></span>
          <h1 className="brand-title">Mimikin</h1>
        </a>

        {onView && (
          <nav className="main-nav" aria-label={t.nav_label} ref={navRef}>
            {[['home', t.nav_home, <IconChest />], ['library', t.nav_library, <IconBooks />], ['gallery', t.nav_gallery, <IconImage />], ['new', t.nav_new, <IconGlobe />]].map(([key, label, icon]) => (
              <button
                key={key}
                type="button"
                className={`nav-tab${view === key ? ' active' : ''}`}
                aria-current={view === key ? 'page' : undefined}
                onClick={() => onView(key)}
                onPointerEnter={key === 'new' ? onWarm : undefined}
                onTouchStart={key === 'new' ? onWarm : undefined}
                onFocus={key === 'new' ? onWarm : undefined}
              >
                {/* Значок — только на телефоне (header.css): на компьютере разделы текстом */}
                <span className="nav-icon" aria-hidden="true">{icon}</span>
                <span className="nav-label">{label}</span>
              </button>
            ))}
            <span className="tabs-ink" aria-hidden="true" />
          </nav>
        )}

        {/* Постоянно пустое место поля поиска: React внутрь ничего не рисует, страницы кладут поле порталом (App: searchEl) */}
        <div className={`header-search${rowOn ? ' open' : ''}`} id="header-search" role="search" aria-label={t.head_search.label} ref={setFound} />

        <div className="header-side">
          {/* Ниже 1100 — лупа вместо поля; на компьютере скрыта. mousedown не отнимает у поля фокус: иначе нажатие на открытую строку сперва закрывало бы её по focusout */}
          {hasField && (
            <button type="button" className={`header-find-btn${rowOn ? ' on' : ''}`} aria-label={t.head_search.open} data-tip={t.head_search.open}
              aria-controls="header-search" aria-expanded={rowOn}
              onMouseDown={(e) => e.preventDefault()} onClick={toggleFind}>
              <IconSearch />
            </button>
          )}
          <div className="header-tools" ref={toolsRef} />
          {side}
          {/* Очередь поиска данных игр (раньше — полоса под шапкой, сдвигавшая страницу): самоцвет и число у знака человека; нажатие открывает окно очереди */}
          {queue && (
            <button type="button" className="header-queue" aria-label={queue.label} data-tip={queue.label} onClick={queue.onOpen}>
              <i className={`svc-gem${queue.paused ? ' off' : ''}`} aria-hidden="true" /><b>{queue.count}</b>
            </button>
          )}
          {/* Внизу меню — только «Выйти». Язык здесь был вторым местом рядом с «Настройки → Вид и игра»: у вещи одно место */}
          <HeaderMenu items={menuItems} label={t.menu_more} person={person} onPerson={onPerson} onOpen={onMenuOpen} here={here} t={t}>
            {onLogout ? <button type="button" className="menu-logout" onClick={onLogout}>{t.logout}</button> : null}
          </HeaderMenu>
        </div>
      </div>
    </header>
  );
};

export default Header;
