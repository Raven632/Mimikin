import { effectiveStatus } from '../gameStatus';

// Шапка вкладки «Библиотека»: название и сводка. Картинки последней игры здесь нет: в полосу попадал обрывок
// обложки с куском чужого названия, крупнее самого слова «Библиотека»
const LibraryMast = ({ games, t }) => {
  // По тому же статусу, что чипы под шапкой: «N начато», «Не начато» и «В планах» вместе — вся библиотека
  const started = games.filter((g) => !['new', 'wish'].includes(effectiveStatus(g))).length;
  const hours = Math.round(games.reduce((sum, g) => sum + (g.playtime || 0), 0) / 3600);
  return (
    <section className="lib-mast">
      <div className="lib-mast-text">
        <h1>{t.lib_title}</h1>
        <p className="lib-mast-stats">{t.lib_stats(games.length, started, hours)}</p>
      </div>
    </section>
  );
};

export default LibraryMast;
