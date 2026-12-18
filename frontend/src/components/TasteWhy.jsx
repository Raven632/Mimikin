import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLayer } from '../layers';
import { floatScale } from '../floatPlace';
import { whyKind } from '../tasteFeed';
import { galleryUrl } from '../apiUrl';

// «Почему эта глава» (Лента → «По вкусу»): лист под меткой главы. «По вкусу» — три кадра из журнала, на которые похожи кадры главы
// (сервер кладёт их в why; кадры под «Не показывать» и вне строгого отсева туда не попадают), и строка про круг. «Наугад» — одна
// строка. Чёрный лист с золотой рамкой, как «Как открыть сцену» (UnlockHint): Escape закрывает лист, а не окно «Галерея»;
// нажатие мимо закрывает и дальше не идёт. Миниатюры размывает H: лист лежит внутри окна, и .covers-hidden действует на него.
// anchor — ref метки; round — { taste, random } этого круга
const TasteWhy = ({ anchor, chapter, round, t, onClose }) => {
  const W = t.taste;
  const rootRef = useRef(null);
  const [place, setPlace] = useState(null);
  const why = chapter.pick === 'taste' ? chapter.why || [] : [];
  useLayer(rootRef, onClose, { history: false, trap: false });
  // Под меткой; у нижнего края — над ней. Размер окна сменился — заново
  useLayoutEffect(() => {
    const put = () => {
      const box = rootRef.current;
      const raw = anchor.current?.getBoundingClientRect();
      if (!raw || !box) return;
      // Метка — в точках экрана, лист ставится в точках вёрстки: на широком экране страница увеличена (floatPlace.js)
      const k = floatScale(box);
      const a = { left: raw.left / k, top: raw.top / k, bottom: raw.bottom / k };
      const vw = window.innerWidth / k;
      const vh = window.innerHeight / k;
      const w = box.offsetWidth;
      const left = Math.max(12, Math.min(vw - w - 12, a.left));
      const below = a.bottom + 8 + box.offsetHeight < vh - 12;
      setPlace(below ? { left, top: a.bottom + 8 } : { left, bottom: vh - a.top + 8 });
    };
    put();
    window.addEventListener('resize', put);
    return () => window.removeEventListener('resize', put);
  }, [anchor, why.length]);
  // Нажатие мимо — закрыть; сам клик дальше не идёт: иначе он открыл бы кадр под пальцем. Повторное касание метки тоже закрывает
  useEffect(() => {
    const down = (e) => {
      if (rootRef.current?.contains(e.target)) return;
      const swallow = (x) => { x.stopPropagation(); x.preventDefault(); };
      document.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => document.removeEventListener('click', swallow, { capture: true }), 400);
      onClose();
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [onClose]);
  return (
    <div ref={rootRef} className="taste-why" role="dialog" aria-label={W.why_look} style={place || { visibility: 'hidden' }} onClick={(e) => e.stopPropagation()}>
      {chapter.pick === 'taste' ? (
        <>
          <p>{W[`why_${whyKind(why)}`]}</p>
          {why.length > 0 && (
            <div className="taste-why-pics">
              {why.map((w) => <img key={`${w.game}\n${w.file}`} src={galleryUrl(w.game, 'thumb', w.file)} alt="" loading="lazy" />)}
            </div>
          )}
          <p className="taste-why-mix">{W.why_mix(round.taste, round.random)}</p>
        </>
      ) : <p>{W.why_random}</p>}
    </div>
  );
};

export default TasteWhy;
