// Подпись под плиткой галереи (Кадры, Сцены, Избранное): название и число тусклой строкой под картинкой, а не поверх неё —
// кадр виден целиком, и ничто не лежит на лице или теле;
// sub — говорящие у сцены; bare — своего названия у неё нет, говорящие видны и на телефоне (gallery.css);
// veiled — «Без спойлеров»: место остаётся, чтобы плитка не прыгала при «Показать»
const TileCap = ({ name, sub, bare, count, veiled }) => {
  if (!name && !count) return null;
  return (
    <span className={`tile-cap${bare ? ' bare' : ''}${veiled ? ' veiled' : ''}`}>
      {name ? <span className="gallery-name">{name}{sub && <span className="tile-sub">{sub}</span>}</span> : <span />}
      {count && <span className="tile-cap-n">{count}</span>}
    </span>
  );
};

export default TileCap;
