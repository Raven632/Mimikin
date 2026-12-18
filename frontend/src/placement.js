import { useEffect, useLayoutEffect } from 'react';
import { floatScale } from './floatPlace';
import { planPlacement } from './placePlan';

// Одно правило места для списков и меню, привязанных к кнопке (Picker, «Фильтры», «Вид», меню шапки, «⋯» окна игры, «Почему»,
// подсказки поиска, панель тегов). Раньше каждый открывался вниз и упирался в край окна — до последней строки приходилось
// крутить страницу. Теперь: влезает вниз — вниз; не влезает, а вверх влезает — вверх; не влезает нигде — туда, где места больше,
// с потолком высоты (список крутится внутри). По горизонтали окошко прижимается внутрь экрана. Страницу ради окошка не крутим.
// Все числа — в одних единицах (точки вёрстки): вызывающий делит замеры экрана на масштаб страницы (floatScale)

// Верх видимой части: низ липкой шапки, пока она на экране
const topInset = () => {
  const h = document.querySelector('[data-app-head]');
  return h ? Math.max(0, h.getBoundingClientRect().bottom) : 0;
};

// Нижний вырез экрана в точках: --safe-bottom задан как env(...), числом его не прочесть — меряем пробой
let probe;
const safeBottom = () => {
  if (!probe) {
    probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;left:0;top:0;width:0;visibility:hidden;pointer-events:none;height:var(--safe-bottom, 0px)';
  }
  document.body.appendChild(probe);
  const h = probe.getBoundingClientRect().height;
  probe.remove();
  return h;
};

// Ближайший предок с собственной прокруткой или обрезкой по высоте (тело окна игры): окошко внутри него не должно выходить за его край
const clipParent = (box) => {
  for (let el = box.parentElement; el && el !== document.body; el = el.parentElement) {
    const o = getComputedStyle(el).overflowY;
    if (o !== 'visible') return el;
  }
  return null;
};

// Окошко (position: absolute) считает от своего родителя с позицией: именно от его края работают top/bottom: 100%
const apply = (box) => {
  if (!box.isConnected || getComputedStyle(box).position !== 'absolute') return;
  const parent = box.offsetParent;
  if (!parent || parent === document.body) return;
  // Меряем в «чистом» виде: без своего потолка, сдвига и переворота. Зазор — как задан в стилях окошка (top: calc(100% + N))
  // Прокрутку внутри списка запоминаем: без потолка браузер сбросит её в 0
  const kept = [box, ...box.querySelectorAll('*')].filter((el) => el.scrollTop > 0).map((el) => [el, el.scrollTop]);
  box.style.maxHeight = '';
  box.style.translate = '';
  box.style.top = '';
  box.style.bottom = '';
  box.removeAttribute('data-side');
  const k = floatScale(box);
  const p = parent.getBoundingClientRect();
  const r = box.getBoundingClientRect();
  // Зазор считается от нижнего края родителя; если в стилях top: 100% без зазора (подсказки поиска), он 0
  const gap = Math.max(0, box.offsetTop - parent.offsetHeight);
  // Видимая часть: при щипковом зуме и экранной клавиатуре она сдвинута и меньше окна
  const vv = window.visualViewport;
  const vx = vv?.offsetLeft ?? 0;
  const vy = vv?.offsetTop ?? 0;
  const vw = vv?.width ?? window.innerWidth;
  const vh = vv?.height ?? window.innerHeight;
  let lo = Math.max(topInset(), vy);
  let hi = vy + vh - safeBottom();
  const clip = clipParent(box);
  if (clip) {
    const c = clip.getBoundingClientRect();
    lo = Math.max(lo, c.top);
    hi = Math.min(hi, c.bottom);
  }
  const plan = planPlacement({
    anchor: { top: p.top / k, bottom: p.bottom / k },
    box: { width: box.offsetWidth, height: box.offsetHeight, left: (r.left - vx) / k },
    view: { width: vw / k, height: hi / k, top: lo / k, bottom: hi / k },
    gap,
  });
  if (plan.side === 'up') {
    box.style.top = 'auto';
    box.style.bottom = `calc(100% + ${gap}px)`;
    box.setAttribute('data-side', 'up');
  }
  if (plan.cap != null) box.style.maxHeight = `${plan.cap}px`;
  if (plan.dx) box.style.translate = `${plan.dx}px 0`;
  // Анимация входа растёт от кнопки: у окошка над ней — от нижнего края (motion.css: --oy)
  kept.forEach(([el, t]) => { el.scrollTop = t; });
  box.style.setProperty('--oy', plan.side === 'up' ? '100%' : '0%');
};

// ref — окошко; on — оно сейчас в разметке. Меряем до показа (layout-эффект) и заново при прокрутке и смене размера окна —
// не чаще кадра. Что на телефоне стоит листом (position: fixed), правило не трогает
// dep — что меняет высоту окошка, пока оно открыто (подсказки поиска растут и сжимаются от набранного): тогда меряем заново
export const usePlacement = (ref, on = true, dep = null) => {
  useLayoutEffect(() => {
    if (on && ref.current) apply(ref.current);
  }, [ref, on, dep]);
  useEffect(() => {
    if (!on) return undefined;
    let raf = 0;
    const again = (e) => {
      // Крутят список внутри окошка — само окошко не двигается
      if (raf || (e?.target instanceof Node && ref.current?.contains(e.target))) return;
      raf = requestAnimationFrame(() => { raf = 0; if (ref.current) apply(ref.current); });
    };
    window.addEventListener('resize', again);
    window.addEventListener('scroll', again, true);
    window.visualViewport?.addEventListener('resize', again);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', again);
      window.removeEventListener('scroll', again, true);
      window.visualViewport?.removeEventListener('resize', again);
    };
  }, [ref, on]);
};
