import { useState } from 'react';
import { IconChevronDown, IconStarSolid } from './icons';
import MetaLine from './MetaLine';
import Reveal from './Reveal';
import { hoursText } from '../friendsHere';

// «Друзья в этой игре»: свёрнутая строка под «Моя игра», внутри — по строке на друга, одни числа. Показываем только тех, кто сам
// показывает прогресс (взаимно), не скрыл игру и не заблокирован — это решает сервер, страница рисует то, что пришло. Мест,
// карт и дат нет: ни в ответе, ни здесь. Статус — только поставленный человеком руками

const stars = (n, t) => <span className="friends-rating" role="img" aria-label={t.friends.rating(n)}><IconStarSolid /> {n}</span>;

// id игры — для состояния «открыто»: другая игра снова открывается свёрнутой. always — лёжа на телефоне строки нет, раздел открыт
export default function FriendsHere({ t, id, data, always }) {
  const [openFor, setOpenFor] = useState(null);
  const F = t.friends;
  const open = openFor === id;
  const list = data?.friends || [];
  if (!list.length) return null;
  return (
    <>
      <button type="button" className="mine-fold friends-fold" data-friends="fold" aria-expanded={open} aria-controls="modal-friends" onClick={() => setOpenFor(open ? null : id)}>
        <span className="mine-fold-title">{F.title}</span>
        <span className="mine-fold-facts friends-names">{list.map((f) => f.name).join(', ')}</span>
        <span className="mine-fold-caret" aria-hidden="true"><IconChevronDown /></span>
      </button>
      <Reveal open={open || always} className="modal-friends-reveal">
        <section className="modal-friends" id="modal-friends" aria-labelledby="modal-friends-title" data-friends="list">
          <h3 className="modal-side-title" id="modal-friends-title">{F.title}</h3>
          <ul className="friends-rows">
            {list.map((f) => (
              <li key={f.name} className="friends-row" data-friends="row">
                <span className="friends-name">{f.name}</span>
                <MetaLine className="friends-facts" parts={[
                  hoursText(f.minutes, t),
                  f.endings && F.endings(f.endings.found, f.endings.total),
                  f.scenes && F.scenes(f.scenes.found, f.scenes.total),
                  f.rating > 0 && stars(f.rating, t),
                  f.status && <span className="friends-status">{F.status[f.status]}</span>,
                ]} />
              </li>
            ))}
          </ul>
        </section>
      </Reveal>
    </>
  );
}
