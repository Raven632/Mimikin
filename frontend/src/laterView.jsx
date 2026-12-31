import { useEffect, useState } from 'react';
import { isChunkError, loadChunk, reloadOnce, wakeChunks } from './chunkReload';
import { WindowWait } from './components/ChunkWait';

// Окно отдельным куском, который догружается сразу после Главной (App.jsx). К нажатию код уже в памяти, и окно рисуется в том же
// кадре, без ожидания: полёт обложки (windowFly.js) меряет его сразу. Не успел или нет сети — мимик (ChunkWait.jsx), пока кусок не приедет.
// Не lazy: он не знает, ждут ли ещё окно, и запоминает сбой навсегда
export function laterView(load, Wait = WindowWait) {
  let ready = null;
  let asked = null;
  const get = () => (asked ||= loadChunk(load).then((m) => (ready = m.default)).catch((e) => { asked = null; throw e; }));
  const Later = (props) => {
    const [View, setView] = useState(() => ready);
    useEffect(() => {
      if (View) return undefined;
      let waits = true;
      get().then((V) => { if (waits) setView(() => V); }, (e) => {
        // Ждать перестали — страницу под человеком не трогаем. Ждут — перезагружаем до того, как об ошибке узнает React: он снял бы всю
        // страницу, а с ней и записи в истории (layers.js), и этот шаг назад отменял перезагрузку: из «Библиотеки» оставалась «Страница сломалась»
        if (waits && !(isChunkError(e) && reloadOnce())) setView(() => { throw e; });
      });
      wakeChunks();
      return () => { waits = false; };
    }, [View]);
    return View ? <View {...props} /> : <Wait {...props} />;
  };
  Later.load = get;
  return Later;
}
