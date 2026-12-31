import { IconStarSolid } from './icons';

// Оценка игры — одинаковая под обложкой в Библиотеке, на полках Главной и на сцене: своя, залитая золотая звезда. Нет её — null: в части
// строки (MetaLine) её зовут как функцию, иначе пустая часть оставила бы отступ
const GameScore = ({ game, t }) => (game.rating > 0
  ? <span className="card-score mine" data-tip={t.card_my_rating(game.rating)} aria-label={t.card_my_rating(game.rating)}><IconStarSolid /> {game.rating}</span>
  : null);

export default GameScore;
