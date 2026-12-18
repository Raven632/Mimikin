// «Сейчас играют» (ghosts.js, usePlaying): тихая строка с точкой, только когда у игры кто-то есть. Считаются люди с включёнными
// призраками; обложку и кадры не закрывает — стоит в строке сведений карточки и окна игры
const PlayingNow = ({ n, t }) => (n > 0 ? <span className="card-playing" data-playing={n}><span className="playing-dot" aria-hidden="true" />{t.playing_now(n)}</span> : null);
export default PlayingNow;
