import { tipOf } from '../richTip';

// «Искать по смыслу» (libraryWords.js): кнопка с ценой и строка над выдачей — что нашлось, сколько стоило, «Сбросить». Кнопка стоит там,
// где обычный поиск дал мало или ничего (строка WordsLine и пустой экран App.jsx): платный поиск предлагаем, когда он нужен, а не всегда.
// Цена — только владельцу: платит он; остальным про деньги не говорим

// Мало результатов: после такого поиска человек часто ищет не название, а «игру про ...», и один-три случайных попадания — не ответ.
// Больше трёх — обычный поиск, скорее всего, нашёл нужное, и платное предложение только мешало бы
export const WORDS_FEW = 3;

// Цена одного поиска из той же оценки, что показывает сервер (GET /api/library-search); null — не владелец или цены нет
const priceOf = (words) => {
  const p = words.info;
  return p?.owner && p.usd ? p.usd[p.peak ? 1 : 0] : null;
};

// Кнопка поиска. Нельзя искать (деньги на сегодня кончились и подобное) — вместо неё причина, а не серая кнопка без объяснения
export function WordsGo({ words, t, query, className = '' }) {
  const W = t.words;
  const F = t.feel;
  const p = words.info;
  if (p && !p.allowed) return <span className="words-why">{W.why[p.reason] || W.why.failed}</span>;
  const usd = priceOf(words);
  return (
    <button type="button" className={`words-go ${className}`.trim()} disabled={words.busy}
      {...tipOf(W.go, F.tip.words, usd != null ? { paid: F.paid(F.per_search(F.cents(usd))) } : undefined)}
      onClick={() => words.search(query)}>
      {W.go}
      {usd != null && <span className="words-go-cost">{W.go_cost(usd)}</span>}
    </button>
  );
}

// Строка над выдачей. Ход, ошибка и итог — вместо предложения; пока искали буквами и нашлось мало — предложение. Пустого поиска и
// обычной выдачи в десятки игр она не касается. found — сколько игр видно сейчас, total — сколько их в библиотеке
export function WordsLine({ words, t, query, found, total }) {
  const W = t.words;
  const res = words.res;
  const p = words.info;
  let text = null;
  let action = null;
  let note = null;
  if (words.busy) {
    text = W.looking;
  } else if (res) {
    const owner = p?.owner;
    const price = res.cached ? W.cached : res.usd > 0 ? `${W.spent(W.go_cost(res.usd))}` : '';
    text = res.items.length ? `${W.meaning(res.items.length, res.total)}${owner && price ? `. ${price}` : ''}` : W.empty;
    if (res.cut) note = W.cut(res.sent, res.total);
    action = <button type="button" className="words-reset" onClick={words.clear}>{W.clear}</button>;
  } else if (words.error) {
    text = W.why[words.error] || W.why.failed;
    // Нельзя искать — WordsGo сказал бы ту же причину второй раз
    if (found > 0 && (!p || p.allowed)) action = <WordsGo words={words} t={t} query={query} />;
  } else if (words.shown && query && found > 0 && found <= WORDS_FEW) {
    text = W.found_few(found, total);
    action = <WordsGo words={words} t={t} query={query} />;
  }
  if (text == null) return null;
  return (
    <div className="words-line" role={words.error ? 'alert' : 'status'}>
      <p className="words-text">{text}{note && <small>{note}</small>}</p>
      {action}
    </div>
  );
}
