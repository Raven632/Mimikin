import { useRef, useState } from 'react';
import { useHeightTween } from '../useHeightTween';
import { tipOf } from '../richTip';
import { errorText } from '../apiError';
import { aboutErrors, makeAbout } from '../gameAboutData';

// Описание игры на «Обзоре» окна игры и «О чём игра» под ним (сервер: api/src/services/gameAbout.js): 2–3 строки без спойлеров
// на языке человека и описание с сайта в переводе — «Оригинал» показывает, как было. Платная кнопка нейросети «Пересказать» — в
// «Подсказках» (AiTools: всё платное окна игры в одном месте), здесь остаётся «Перевести описание», когда нейросети нет, а DeepL есть:
// это перевод того, что над ней. Сами — если владелец включил about_llm в «Настройках». Ни ключа нейросети, ни DeepL — одно описание.
// about — ответ окна (useAbout, gameAboutData.js)
// Длинное — точно больше трёх строк: в строку шириной 72ch входит знаков 85–90, три строки — около 260; с запасом 300.
// Четыре абзаца и больше — всегда длинное
const isLong = (text) => text.length > 300 || (text.match(/\n/g) || []).length > 2;

const GameAbout = ({ game, t, lang, owner, showToast, about }) => {
  const A = t.about_game;
  const { data } = about;
  const [busy, setBusy] = useState(false);
  // Свои выборы — у этой игры: перешли стрелкой на другую — снова свёрнуто и в переводе
  const [openId, setOpenId] = useState(null);
  const [origId, setOrigId] = useState(null);
  // «Читать полностью» разворачивает текст по высоте, а не скачком (обрезку по строкам CSS не анимирует)
  const descRef = useRef(null);
  useHeightTween(() => descRef.current, openId === game.id);
  if (!game.description) return null;
  const orig = origId === game.id;
  const translated = !!data?.desc && !orig;
  const text = translated ? data.desc : game.description;
  const long = isLong(text);
  const open = openId === game.id;
  // Кнопка владельца — только перевод DeepL (у нейросети цена в долларах, её кнопка в «Подсказках»): пусто или описание сменилось
  // (stale). Сколько знаков уйдёт — на кнопке
  const price = owner && data?.price && data.price.usd == null && (data.stale || (!data.about && !data.desc)) ? data.price : null;
  const make = async () => {
    setBusy(true);
    try {
      about.put(await makeAbout(game.id, lang));
      setOrigId(null);
    } catch (e) {
      showToast?.(errorText(t, e, aboutErrors(A)), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div ref={descRef} className={`modal-description${long && !open ? ' clamped' : ''}`} id="modal-description" lang={translated ? lang : undefined}>{text}</div>
      {(long || data?.desc) && (
        <div className="modal-desc-row">
          {long && (
            <button type="button" className="modal-desc-more" aria-expanded={open} aria-controls="modal-description" onClick={() => setOpenId(open ? null : game.id)}>
              {open ? t.desc_less : t.desc_more}
            </button>
          )}
          {/* Перевод описания: чей — подписью; «Оригинал» — как на сайте */}
          {data?.desc && (
            <>
              {translated && <span className="about-sign">{A.desc_by[data.engine] || A.desc_by.llm}</span>}
              <button type="button" className="modal-desc-more" aria-pressed={orig} onClick={() => setOrigId(orig ? null : game.id)}>{orig ? A.translation : A.original}</button>
            </>
          )}
        </div>
      )}
      {data?.about && (
        <section className="about-game" aria-label={A.title}>
          <h4 className="about-game-title">{A.title}</h4>
          {data.about.split('\n').filter(Boolean).map((line, i) => <p key={i} lang={lang}>{line}</p>)}
          <small className="about-sign">{A.sign}</small>
        </section>
      )}
      {price && (
        // Тихая ступень (.btn3.more): золотое слово, число знаков серым рядом
        <button type="button" className="btn3 more about-make" disabled={busy} aria-busy={busy || undefined} onClick={make}
          {...tipOf(A.make_deepl_name, t.feel.tip.p_about_deepl)}>
          {busy ? A.making : <>{A.make_deepl_name}{' '}<span className="about-price">{A.make_deepl_cost(price.chars)}</span></>}
        </button>
      )}
    </>
  );
};

export default GameAbout;
