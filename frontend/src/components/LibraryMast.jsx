import { useState } from 'react';
import { getCoverUrl } from '../coverUrl';
import { hiddenTagOf, useHidden } from '../hiddenTags';

// Шапка вкладки «Библиотека»: название, сводка и справа картинка последней запущенной игры, как у Steam. Во всю ширину картинка
// растягивалась и уходила под поиск, а смена при каждом наведении на игру мелькала — теперь она одна и стоит на месте.
// «Скрыть обложки» убирает картинку совсем: она всё равно выдавала бы, во что играют. Размытие при уходе прячет её через
// .covers-hidden (library.css). Игра со скрытым тегом («Не показывать», hiddenTags.js) в шапку не встаёт: при «размывать» её
// карточка закрыта, а здесь та же обложка была бы крупно и резко; открыл её «Показать» — можно
const LibraryMast = ({ games, start, blurCovers, t }) => {
  const hid = useHidden();
  const fits = (g) => !!g?.cover && (!hiddenTagOf(g.tags, hid) || hid.shown.has(`game:${g.id}`));
  const game = fits(start) ? start : games.find((g) => fits(g) && !g.shelf);
  const url = !blurCovers && game ? getCoverUrl(game, 720) : null;
  // Картинка проявляется, когда загрузилась, а не появляется по кускам
  const [loaded, setLoaded] = useState(null);

  const started = games.filter((g) => g.playtime > 0).length;
  const hours = Math.round(games.reduce((sum, g) => sum + (g.playtime || 0), 0) / 3600);
  return (
    <section className="lib-mast">
      {url && (
        <div className="lib-mast-art" aria-hidden="true">
          <img key={url} src={url} alt="" className={loaded === url ? 'on' : ''} onLoad={() => setLoaded(url)} />
        </div>
      )}
      <div className="lib-mast-text">
        <h1>{t.lib_title}</h1>
        <p className="lib-mast-stats">{t.lib_stats(games.length, started, hours)}</p>
      </div>
    </section>
  );
};

export default LibraryMast;
