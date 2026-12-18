import { useEffect } from 'react';
import { PREVIEW_STEP, previewLeave, registerCard, usePreview } from '../coverPreview';

// Слой предпросмотра поверх обложки (coverPreview.js): кадры игры и чёрточки. Пока карточка не играет — ничего не рисует,
// поэтому на сетку из сотен карточек он не стоит ничего. Лежит поверх картинки обложки, а не меняет её: размер по-прежнему
// задаёт .card-cover (сетка не двигается), и кадры могут перетекать один в другой.
// id — «lib:<игра>» у карточки библиотеки, «shelf:<игра>» у плитки полки: одна игра бывает на странице дважды.
// off — карточке играть нельзя (режим выбора, игра «на полке», вид «Список»: обложка в нём 76 точек, кадр не разглядеть)
const CoverPreview = ({ id, game, off = false }) => {
  const now = usePreview(off ? '' : id);
  // Телефон: карточка библиотеки называет себя, чтобы её нашли после остановки прокрутки
  useEffect(() => {
    if (off || !id.startsWith('lib:')) return undefined;
    return registerCard(id, game);
  }, [id, game, off]);
  // Запретили, пока кадры идут (включили выбор), или карточка ушла со страницы — обложка возвращается
  useEffect(() => {
    if (off) previewLeave(id);
    return () => previewLeave(id);
  }, [id, off]);
  if (!now) return null;
  const { slides, at } = now;
  return (
    <>
      {/* Кадры лежат стопкой в порядке показа: новый проявляется поверх прежнего, и обложка между ними не просвечивает */}
      <div className="card-pv" aria-hidden="true" data-at={at}>
        {slides.map((src, i) => src && <img key={src} src={src} alt="" className={i <= at ? 'on' : ''} draggable={false} />)}
      </div>
      <div className="card-pv-ticks" aria-hidden="true" style={{ '--pv-step': `${PREVIEW_STEP}ms` }}>
        {slides.map((src, i) => <i key={src || 'cover'} className={i < at ? 'done' : i === at ? 'now' : ''} />)}
      </div>
    </>
  );
};

export default CoverPreview;
