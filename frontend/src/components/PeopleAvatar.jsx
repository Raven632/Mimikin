import { avatarOf } from '../avatarGrid';

// Значок вместо буквы: у человека нет своей картинки. Рисуется на странице (SVG 16×16, чёткие края), цвет — от исходного имени
export default function PeopleAvatar({ person, size = 'md' }) {
  const { rects, role } = avatarOf(person.src || person.name, person.gender);
  return (
    <span className={`whois-face whois-face-${size} avatar`} data-role={role || undefined} aria-hidden="true">
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        {rects.map(([x, y, w, fill]) => <rect key={`${x}-${y}`} x={x} y={y} width={w} height="1" fill={fill} />)}
      </svg>
    </span>
  );
}
