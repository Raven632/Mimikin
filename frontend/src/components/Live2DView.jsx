import { useEffect, useRef, useState } from 'react';
import { readSpineCover } from '../galleryView';
import { openRig } from './rigFrame';
import { saveRigCover } from './rigCapture';

// Проигрыватель модели Live2D для галереи: движение из файла «модель.model3.json#имя» идёт по кругу (или один раз), по центру и
// целиком. Играет проигрыватель самой игры (или загруженный владельцем) в рамке на адресе игр (rigFrame.js, api/src/rig/live2d.js):
// ядро и рисовальщик из папки игры на адресе библиотеки не исполняются. Касание проходит сквозь рамку и листает. Не играет (в игре
// нет проигрывателя, модель не открылась) — кадр, снятый раньше (still), и onFail(почему): галерея пишет причину
const filterBlur = 'blur(18px) brightness(0.55) saturate(0.7)';

export default function Live2DView({ game, album, file, speed = 1, hidden = false, loop = true, exp = -1, still = '', onClick, onFail }) {
  const host = useRef(null);
  const rig = useRef(null);
  // Рамка этого альбома не играет — ключ альбома (у следующего альбома своя рамка)
  const [failed, setFailed] = useState('');
  const name = file.slice(album.live2d.model.length + 1);
  // Рамка стартует один раз на альбом, а движение, повтор, выражение и скорость успевают сменить, пока она грузится: берём свежие.
  // sent — что рамка уже знает: первое движение и скорость она получает в init
  const now = useRef({ name, speed, loop, exp, onFail, covered: !!album.rigCover });
  const sent = useRef({ view: '', speed: 0 });
  useEffect(() => { now.current = { name, speed, loop, exp, onFail, covered: !!album.rigCover }; });

  // Рамка на альбом; смена движения и выражения (стрелки, меню) обходится без новой рамки и нового контекста WebGL
  useEffect(() => {
    let dead = false;
    const n = now.current;
    sent.current = { view: JSON.stringify([n.name, n.loop, n.exp]), speed: n.speed };
    const r = openRig(host.current, game.id, 'live2d', { mode: 'view', sets: [album.live2d], anim: n.name, loop: n.loop, exp: n.exp, speed: n.speed }, {
      fail: (why) => { if (dead) return; setFailed(album.key); now.current.onFail?.(why); },
    });
    rig.current = r;
    // Обложка плитки: кадр через 1,5 с после начала движения (не поза покоя), уменьшенный. Лист текстуры (части тела вперемешку)
    // обложкой не годится
    if (!readSpineCover(game.id, album.key) && !n.covered) {
      r.ready.then(() => r.snap(1500)).then((url) => { if (!dead && url) saveRigCover(game.id, album.key, url); }, () => {});
    }
    return () => {
      dead = true;
      // Рамку убираем сразу: контекстов WebGL в браузере считаные штуки, а листают альбомы подряд
      r.destroy();
      rig.current = null;
    };
  }, [game.id, album.key, album.live2d]);

  useEffect(() => {
    const key = JSON.stringify([name, loop, exp]);
    if (!rig.current || sent.current.view === key) return;
    sent.current.view = key;
    rig.current.send({ t: 'view', anim: name, loop, exp });
  }, [name, loop, exp]);
  useEffect(() => {
    if (!rig.current || sent.current.speed === speed) return;
    sent.current.speed = speed;
    rig.current.send({ t: 'speed', k: speed });
  }, [speed]);

  return (
    <div className="gallery-spine" style={hidden ? { filter: filterBlur } : undefined} onClick={onClick}>
      <div ref={host} className="rig-host" />
      {failed === album.key && still && <img className="gallery-spine-still" src={still} alt="" draggable="false" />}
    </div>
  );
}
