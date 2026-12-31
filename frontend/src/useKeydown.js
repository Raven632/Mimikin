import { useEffect, useLayoutEffect, useRef } from 'react';

// Клавиши окна просмотра: один обработчик на document на всё время окна, а не новый на каждую отрисовку. Раньше эффект без списка
// зависимостей снимал и вешал его заново: клавиша будила спрятанную панель (useAutoHide), React успевал перерисовать окно между
// двумя слушателями того же нажатия, старый обработчик снимался, а новый этого нажатия уже не получал — P при спрятанной панели
// терялась. Обработчик зовёт onKey последней отрисовки: он видит свежее состояние
export function useKeydown(onKey) {
  const now = useRef(onKey);
  useLayoutEffect(() => { now.current = onKey; });
  useEffect(() => {
    const on = (e) => now.current(e);
    document.addEventListener('keydown', on);
    return () => document.removeEventListener('keydown', on);
  }, []);
}
