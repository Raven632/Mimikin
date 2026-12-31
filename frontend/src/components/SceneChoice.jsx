import { playable, isLocked } from '../sceneRoute';
import { optionName } from '../sceneName';
import { IconLock } from './icons';

// Выбор в плеере сцены (SceneView) — варианты кнопками, как окно выбора в игре: нажал — играет ветка этого варианта.
// Узкое меню у правого края внизу, середина CG свободна; на телефоне стоя — во всю ширину в чёрном поле под картинкой.
// Слева у варианта — «клавиша» с цифрой (1–9 берут вариант сразу). Подсвеченный вариант (lit) — рамка и заливка золотом,
// его берёт Enter и отсчёт в очереди (count — мс, полоска по нижнему краю). taken — варианты, что уже брали в этом показе
// (точка у цифры); ends[k] — после варианта сцена кончается. Копию сцены из списка ('copy') и слишком длинную ветку ('big')
// плеер не играет: вариант бледный и не нажимается, под подписью — почему. question — реплика перед выбором (тихой строкой);
// faint — «Без текста»: кнопки остаются, иначе дальше не пройти, но бледнее, пока их не коснулись. «Без спойлеров»: вариант,
// которого в игре не выбирали (step.lk), — с замком и подписью «Не выбирали в игре»; после первого нажатия (armed — его номер)
// подпись зовёт нажать ещё раз, и только второе нажатие играет ветку. loading — номер взятого варианта, чья ветка ещё грузится
const SceneChoice = ({ s, step, lang, question, lit, taken, ends, faint, count, armed = -1, loading = -1, onLit, onPick, onHold }) => {
  const many = step.o.length >= 4;
  return (
    // Нажатие на меню не листает сцену (корень листает по нажатию)
    <div className={`scene-choose${faint ? ' faint' : ''}`} role="group" aria-label={s.choice} lang={lang}
      onClick={(e) => e.stopPropagation()} onPointerMove={(e) => { if (e.pointerType === 'mouse') onHold(); }}>
      {question && (
        <p className="scene-choose-q">{question.who && <b>{question.who}</b>}{question.text}</p>
      )}
      <div className={`scene-choose-list${many ? ' many' : ''}`}>
        {step.o.map((label, k) => {
          const ok = playable(step, k);
          const shut = ok && isLocked(step, k, taken);
          const why = k === loading ? s.choice_load : shut ? (armed === k ? s.choice_again : s.choice_shut) : ok ? (ends[k] ? s.choice_end : '') : step.b?.[k] === 'copy' ? s.choice_copy : step.b?.[k] === 'big' ? s.choice_big : '';
          const counting = count > 0 && k === lit;
          return (
            <button key={k} type="button" className={`scene-choose-opt${k === lit ? ' lit' : ''}${ok ? '' : ' off'}${counting ? ' counting' : ''}${shut ? ' shut' : ''}${shut && armed === k ? ' armed' : ''}`}
              aria-disabled={ok ? undefined : 'true'} style={counting ? { '--count': `${count}ms` } : undefined}
              onPointerEnter={(e) => { if (ok && e.pointerType === 'mouse') onLit(k); }} onFocus={() => { if (ok) onLit(k); }}
              onClick={(e) => { e.currentTarget.blur(); if (ok) onPick(k); }}>
              <span className="scene-choose-key" aria-hidden="true">{k < 9 ? k + 1 : ''}{taken.has(k) && <i className="scene-choose-dot" />}</span>
              <span className="scene-choose-label">
                {optionName(label, k, s)}
                {why && <small>{why}</small>}
              </span>
              {shut && <span className="scene-choose-lock" aria-hidden="true"><IconLock /></span>}
              {taken.has(k) && <span className="sr-only">{`, ${s.choice_seen}`}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default SceneChoice;
