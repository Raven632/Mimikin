// Кадр просмотра так и не загрузился (galleryNet.js): что случилось и «Ещё раз». Под кадром лежит его миниатюра — строка внизу, а не
// поверх неё; mid — посередине (плеер сцены: миниатюры нет, а внизу реплика). Файла больше нет — повторять нечего, кнопки нет.
// text — не про кадр, а своё (ветка сцены): тогда кнопка есть всегда, что она делает, решает onAgain. high — наверху: на экране выбор, и
// меню на семь-девять вариантов на телефоне закрывало бы «Ещё раз» посередине
const PictureNote = ({ t, why, onAgain, mid, high, text }) => (why ? (
  <p className={`gallery-view-note${high ? ' high' : mid ? '' : ' low'}`} role="status" onClick={(e) => e.stopPropagation()}>
    {text || (why === 'gone' ? t.gallery_pic_gone : why === 'net' ? t.gallery_pic_net : t.gallery_pic_bad)}
    {(text || why !== 'gone') && <button type="button" className="state-action" onClick={onAgain}>{t.retry}</button>}
  </p>
) : null);

export default PictureNote;
