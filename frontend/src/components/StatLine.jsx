// Строка состояния героини: «название число», у окна игры ещё и сдвиг с первого сейва. Названия — на языке интерфейса, если
// перевод известен (heroineStats.js), название из игры — подсказкой на нём
const StatLine = ({ list, lang }) => {
  const fmt = (n) => n.toLocaleString(lang === 'en' ? 'en-US' : lang === 'de' ? 'de-DE' : 'ru-RU');
  return (
    <span className="stat-line">
      {list.map((x, i) => (
        <span key={`${x.name}-${i}`} className="stat-pair">
          <span className="stat-name" data-tip={x.orig && x.orig !== x.name ? x.orig : undefined}>{x.name}</span> <b>{fmt(x.value)}</b>
          {x.delta ? <small className="stat-delta">{x.delta > 0 ? '+' : '−'}{fmt(Math.abs(x.delta))}</small> : null}
        </span>
      ))}
    </span>
  );
};

export default StatLine;
