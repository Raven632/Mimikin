// Пустая обложка — одна на весь интерфейс: знак мимика тусклым золотом на тёмном, как в окне игры. Раньше их было пять:
// «RPG», «RPGM», имя сайта, булавка и римская цифра, которая у той же игры менялась после сортировки.
// name — подпись под знаком (в библиотеке имя папки: по нему игру узнают); className — место в своей рамке (shelf-empty и т. п.)
import BrandMark from './BrandMark';

const CoverEmpty = ({ name, size = 32, className = '' }) => (
  <span className={`cover-empty${className ? ` ${className}` : ''}`}>
    <BrandMark size={size} />
    {name && <span className="cover-empty-name">{name}</span>}
  </span>
);

export default CoverEmpty;
