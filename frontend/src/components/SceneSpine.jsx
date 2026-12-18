import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { openRig } from './rigFrame';
import { usedAnims } from '../rigMessage';

// Врезки Spine в плеере сцены (шаги spine): одна рамка на сцену поверх картинки и под тоном экрана. Наборы играет рантайм самой
// игры в рамке на адресе игр (rigFrame.js, api/src/rig/spine.js): там слои, очередь, скины и место по картинке. Плеер (SceneView)
// пишет сюда состояние слоёв — sync(слои, прыжок) — и ждёт ответа внутри settled(). Лениво: у игры без Spine ни этот файл, ни
// рамка не грузятся. Любой сбой (в игре нет рантайма, нет WebGL, потерян контекст) прячет врезку, а реплики, звук и картинки
// идут дальше
const SceneSpine = forwardRef(function SceneSpine({ game, spines, steps, rect, speed, initial }, ref) {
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
  // Подгрузка заранее: набор, что понадобится в ближайших репликах, рамка кладёт в кэш браузера, не разбирая
  const warm = (i) => { if (!me.failed) me.rig?.send({ t: 'warm', i }); };

  useImperativeHandle(ref, () => ({ sync, warm, ready: () => me.first }));

  // Плеер мог начать до того, как этот файл загрузился: берём состояние слоёв, каким оно уже стало
  useEffect(() => {
    me.failed = false;
    me.rig = openRig(host.current, game.id, 'spine', { mode: 'scene', sets: spines, used: usedAnims(steps), speed, rect }, {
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

  // Картинка под врезкой сменилась — врезка встаёт по новому месту (размер сцены рамка видит сама); скорость — всем слоям.
  // Прямоугольник приходит новым массивом на каждой перерисовке окна: в рамку — только когда он другой
  const placed = useRef(JSON.stringify(rect ?? null));
  useEffect(() => {
    const now = JSON.stringify(rect ?? null);
    if (now === placed.current) return;
    placed.current = now;
    me.rig?.send({ t: 'place', rect });
  }, [rect]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { me.rig?.send({ t: 'speed', k: speed }); }, [speed]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={host} className="scene-spine" />;
});

export default SceneSpine;
