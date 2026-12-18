import { useEffect, useId, useRef, useState } from 'react';
import { IconChevronDown } from './icons';
import Reveal from './Reveal';

// Сообщения окна игры (вышло обновление, «Источники не ответили», найденные сейвы, «Не запускается», «Похоже, это…», игра на полке)
// стоят в одном месте — под рядом «Играть», выше «Продолжить», — и каждое свёрнуто в строку: значок, суть, одно главное действие
// (ступень 2: золото в окне одно, «Играть») и «Подробнее» — оно раскрывает на месте весь прежний блок сообщения. Раньше они шли
// россыпью то выше, то ниже «Продолжить» и сдвигали «Играть» и вкладки
const SHOWN = 3;

// Одна строка. children — раскрытое содержимое (нет — «Подробнее» не нужно). Открытая строка сама главную кнопку не показывает:
// она есть в раскрытом блоке, и две одинаковые рядом только путали бы
// extra — то, что видно и в свёрнутой строке: ход загрузки и отказ (без них нажатие на кнопку строки выглядело бы мёртвым).
// moreLabel — слово на кнопке раскрытия вместо «Подробнее» («Посмотреть» у картинок друзей)
// autoOpen — блок раскрывается сам, пока что-то идёт и это надо видеть (поиск данных). Состояние держится на игре: родитель
// ставит key с id игры, иначе при переходе стрелкой к соседней игре открытый блок остался бы открытым
export const Notice = ({ kind, icon, text, action, extra, autoOpen, moreLabel, children, t }) => {
  // Выбор человека (null — не трогал) важнее автораскрытия; пока выбора нет, блок открыт, если autoOpen
  const [chosen, setChosen] = useState(null);
  const open = chosen ?? !!autoOpen;
  const id = useId();
  const N = t.game_notice;
  return (
    <div className={`game-notice${kind ? ` ${kind}` : ''}${open ? ' open' : ''}`}>
      <div className="game-notice-row">
        <span className="game-notice-icon" aria-hidden="true">{icon}</span>
        <span className="game-notice-text">{text}</span>
        <span className="game-notice-acts">
          {!open && action}
          {children && (
            <button type="button" className="btn3 more game-notice-more" aria-expanded={open} aria-controls={id} onClick={() => setChosen(!open)}>
              {open ? N.less : (moreLabel || N.details)}<span className="notice-caret" aria-hidden="true"><IconChevronDown /></span>
            </button>
          )}
        </span>
      </div>
      {extra}
      <Reveal open={open}><div className="game-notice-body" id={id}>{children}</div></Reveal>
    </div>
  );
};

// Место сообщений. Показывает не больше SHOWN строк — по порядку, в каком они стоят (дети уже расставлены по важности: не
// запускается, найденные сейвы, обновление, источники, «Похоже, это…»); остальные — за «Ещё N». Сколько строк на самом деле
// отрисовано, знают только сами дети (каждый сам решает, показываться ли), поэтому считаем их в готовом дереве
export const Notices = ({ t, children }) => {
  const box = useRef(null);
  const [n, setN] = useState(0);
  const [all, setAll] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const count = () => setN(el.querySelectorAll(':scope > .game-notice').length);
    count();
    const watch = new MutationObserver(count);
    watch.observe(el, { childList: true });
    return () => watch.disconnect();
  }, []);
  return (
    <div ref={box} className={`game-notices${all ? ' all' : ''}`} role="group" aria-label={t.game_notice.group}>
      {children}
      {n > SHOWN && (
        <button type="button" className="btn3 more game-notices-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? t.game_notice.less : t.game_notice.more(n - SHOWN)}<span className="notice-caret" aria-hidden="true"><IconChevronDown /></span>
        </button>
      )}
    </div>
  );
};
