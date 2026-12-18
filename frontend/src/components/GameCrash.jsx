import { useEffect, useRef, useState } from 'react';
import { copyText } from '../copyText';
import { SHUT, gridPath } from '../brandGrid';
import { crashReport, deviceWords, troubleDay } from '../gameTrouble';
import { fmtSize } from '../formatUnits';

// Мимик с закрытой крышкой — тот же знак «готово, больше нет» (mimicMood), здесь — «игра закрылась»
const LID = gridPath(SHUT, '#');

// Экран поверх остановившейся игры (GameFrame): что сломалось и что можно сделать. Движок уже встал, его собственная
// красная надпись под нами не нужна — слой почти непрозрачный. «Продолжить: <место>» — как главная строка окна игры (та же точка, latestOf); только когда есть сейв или момент
// hang — тот же экран для сторожа зависания (rpg:stuck { file, bytes }): игра не упала, а перестала догружаться, другой только текст.
// На экране — только имя файла: длинный путь переносился посреди слова; полный путь остаётся в отчёте («Скопировать»)
// before — игра уже падала на старте раньше ({ since, where }, loadTrouble): тогда сказано когда и где, а первая кнопка — «В библиотеку»:
// ещё один запуск того же вряд ли поможет
const GameCrash = ({ t, crash, hang = null, before = null, canResume, place = '', onRestart, onResume, onLeave }) => {
  const C = t.game_crash;
  const ref = useRef(null);
  const [note, setNote] = useState('');
  useEffect(() => { ref.current?.querySelector('.confirm-ok')?.focus(); }, []);
  // Escape — в библиотеку: игра под нами не движется, ей он не нужен
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); onLeave(); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onLeave]);
  const copy = async () => setNote((await copyText(crashReport(crash))) ? C.copied : C.copy_failed);
  const again = !!before && !hang;
  // Остановилась игра на RPG Maker XP, VX или VX Ace (страница-плеер шлёт engine 'RGSS1|2|3'): с места её не открыть — запуск
  // с сейва и моменты умеет только MV/MZ, «Продолжить» запустил бы её с титула под чужим словом. Остаётся «Перезапустить»
  const resumable = canResume && !hang && !/^RGSS/.test(crash.engine || '');
  const where = before ? deviceWords(before.where, t) : null;
  const why = hang ? C.hang_why(hang.file.split('/').pop(), fmtSize(hang.bytes, t).replace(' ', '\u00a0')) : crash.plugin ? C.in_plugin(crash.plugin) : crash.message ? C.error(crash.message.slice(0, 160)) : '';
  return (
    <div className="game-crash" ref={ref}>
      <div className="game-crash-box" role="alertdialog" aria-modal="true" aria-labelledby="game-crash-title" aria-describedby="game-crash-text">
        <svg className="game-crash-mark" width="48" height="48" viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true" focusable="false"><path fill="currentColor" d={LID} /></svg>
        <h2 id="game-crash-title" className="confirm-title">{hang ? C.hang_title : C.title}</h2>
        {why && <p className="game-crash-why">{why}</p>}
        <p id="game-crash-text" className="confirm-text">{hang ? C.hang_text : C.text}</p>
        {again && <p className="game-crash-why">{C.same_before(troubleDay(before.since, t), where.os, where.browser)}</p>}
        <div className="confirm-actions game-crash-actions">
          {again && <button type="button" className="confirm-ok" onClick={onLeave}>{C.leave}</button>}
          <button type="button" className={again ? 'confirm-cancel' : 'confirm-ok'} onClick={onRestart}>{C.restart}</button>
          {resumable && <button type="button" className="confirm-cancel" onClick={onResume}>{t.continue_label}{place ? `: ${place}` : ''}</button>}
          <button type="button" className="confirm-cancel" onClick={copy}>{C.copy}</button>
        </div>
        {note && <p className="game-crash-note" role="status">{note}</p>}
        {!again && <button type="button" className="game-crash-leave" onClick={onLeave}>{C.leave}</button>}
      </div>
    </div>
  );
};

export default GameCrash;
