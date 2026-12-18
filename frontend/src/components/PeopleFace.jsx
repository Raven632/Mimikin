import { useState } from 'react';
import { facePic } from '../facePic';
import { useHidden } from '../hiddenTags';
import { faceStyle, picUrl } from '../peopleData';
import PeopleAvatar from './PeopleAvatar';

// Лицо человека во «Кто есть кто»: окно из листа лиц игры (обычно 4×2); листа нет — картинка из игры (pic: голова кадра в рост,
// голова из её сцен, спрайт карты, враг; сервер — services/peoplePics.js), при «Без спойлеров» — её ранний вид u0 (какой — facePic.js);
// спрайт — крупными пикселями. Нет и её (или не загрузилась) — значок-бюст (PeopleAvatar). Кого ещё не встретили (при «Без спойлеров») —
// силуэт, ни лист, ни картинку тогда не просим
// t — только в карточке: там лицо крупно и само ничего не открывает, и размытое по скрытому тегу снимается нажатием, как любая
// закрытая картинка (табличка «Показать», общий data-veil). В списке нажатие по лицу открывает карточку
export default function PeopleFace({ game, person, veiled, noSpoil, size = 'md', t }) {
  const [broken, setBroken] = useState('');
  const hid = useHidden();
  if (veiled) {
    return (
      <span className={`whois-face whois-face-${size} veiled`} aria-hidden="true">
        <svg viewBox="0 0 24 24"><path d="M12 3.5a4.2 4.2 0 1 1 0 8.4 4.2 4.2 0 0 1 0-8.4Zm-8 17c.6-4 3.8-6.6 8-6.6s7.4 2.6 8 6.6v.5H4z" /></svg>
      </span>
    );
  }
  if (person.face) return <span className={`whois-face whois-face-${size}`} role="img" aria-label={person.name} style={faceStyle(game.id, person.face)} />;
  const pic = facePic(person.pic, noSpoil);
  if (pic && broken !== pic.src) {
    // Голова из сцены со скрытым тегом при «Размывать»: своё размытие, не data-veil — иначе общее нажатие (hiddenTags.js) снимало бы его
    // вместо того, чтобы открыть карточку, нажатой по лицу в списке
    const key = `face:${game.id}:${person.id}`;
    const blur = pic.v && hid.mode === 'blur' && !hid.shown.has(key);
    const veil = blur && t ? { 'data-veil': key, 'data-veil-label': t.hidden_show, 'data-tip': t.hidden_by(pic.v) } : null;
    return (
      <span className={`whois-face whois-face-${size} pic${pic.px ? ' px' : ''}${pic.cg ? ' cg' : ''}${blur && !veil ? ' veil-face' : ''}`} {...veil}>
        <img src={picUrl(game.id, pic.src)} alt={person.name} loading="lazy" decoding="async" onError={() => setBroken(pic.src)} />
      </span>
    );
  }
  return <PeopleAvatar person={person} size={size} />;
}
