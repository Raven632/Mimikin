import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { openRig } from './rigFrame';

// Модели Live2D в плеере сцены (шаги l2d): одна рамка на сцену поверх картинки и под тоном экрана — рядом с SceneSpine, тем же
// способом. Модели играет проигрыватель самой игры (или загруженный владельцем) в рамке на адресе игр (rigFrame.js,
// api/src/rig/live2d.js): там слои, цепочки движений, очередь, выражения, переезды и место по картинке или по экрану игры. Плеер
// (SceneView) пишет сюда состояние слоёв — sync(слои, прыжок) — и ждёт ответа внутри settled(). Лениво: у игры без Live2D ни этот
// файл, ни рамка не грузятся. Любой сбой (в игре нет проигрывателя, нет WebGL, потерян контекст) прячет модели, а реплики, звук и
// картинки идут дальше
const SceneLive2D = forwardRef(function SceneLive2D({ game, l2ds, screen, rect, speed, initial }, ref) {
  const host = useRef(null);
  // Всё живое — вне React: ответы рамки не должны перерисовывать окно. waits — кто ждёт ответа на sync с этим номером
  const me = useRef({ rig: null, token: 0, waits: new Map(), failed: false, first: null }).current;

  // Ответ на sync с номером token: дождались его и всех прежних (новый вызов отменяет старый — на него рамка не ответит)
  const settle = (token) => {
    for (const [k, done] of [...me.waits]) if (k <= token) { me.waits.delete(k); done(); }
  };
  const sync = (map, jump) => {
    if (me.failed || !me.rig) return Promise.resolve();
    const token = ++me.token;
    return new Promise((done) => {
      me.waits.set(token, done);
      me.rig.send({ t: 'sync', token, map: [...map], jump: !!jump });
    });
  };
  // Подгрузка заранее: модель, что понадобится в ближайших репликах, рамка кладёт в кэш браузера, не разбирая
  const warm = (i) => { if (!me.failed) me.rig?.send({ t: 'warm', i }); };

  useImperativeHandle(ref, () => ({ sync, warm, ready: () => me.first }));

  // Плеер мог начать до того, как этот файл загрузился: берём состояние слоёв, каким оно уже стало
  useEffect(() => {
    me.failed = false;
    me.rig = openRig(host.current, game.id, 'live2d', { mode: 'scene', sets: l2ds, speed, rect, screen }, {
      fail: () => {
        me.failed = true;
        if (host.current) host.current.style.display = 'none';
        settle(Infinity);
      },
      message: (m) => { if (m.t === 'synced') settle(m.token); },
    });
    me.first = sync(initial ? initial() : new Map(), false);
    return () => {
      me.rig.destroy();
      me.rig = null;
      settle(Infinity);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Картинка под моделью сменилась или размер экрана игры — модель встаёт по новому месту (размер сцены рамка видит сама); скорость —
  // всем слоям. Прямоугольник приходит новым массивом на каждой перерисовке окна: в рамку — только когда он другой
  const placed = useRef(JSON.stringify([rect ?? null, screen ?? null]));
  useEffect(() => {
    const now = JSON.stringify([rect ?? null, screen ?? null]);
    if (now === placed.current) return;
    placed.current = now;
    me.rig?.send({ t: 'place', rect, screen });
  }, [rect, screen]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { me.rig?.send({ t: 'speed', k: speed }); }, [speed]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={host} className="scene-spine scene-live2d" />;
});

export default SceneLive2D;
