import { useEffect, useRef, useState } from 'react';
import { readSpineCover } from '../galleryView';
import { openRig } from './rigFrame';
import { saveRigCover } from './rigCapture';

// Проигрыватель набора Spine для галереи: анимация из файла «скелет.json#имя» идёт по кругу, по центру и целиком. Играет рантайм
// самой игры в рамке на адресе игр (rigFrame.js); касание проходит сквозь рамку и листает. Не играет (в игре нет рантайма,
// набор не открылся) — кадр, снятый раньше (still), и onFail(почему): галерея пишет причину
const filterBlur = 'blur(18px) brightness(0.55) saturate(0.7)';

export default function SpineView({ game, album, file, speed = 1, hidden = false, still = '', onClick, onFail }) {
  const host = useRef(null);
  const rig = useRef(null);
  // Рамка этого альбома не играет — ключ альбома (у следующего альбома своя рамка)
  const [failed, setFailed] = useState('');
  const name = file.slice(album.spine.skeleton.length + 1);
  // Рамка стартует один раз на альбом, а анимацию и скорость успевают сменить, пока она грузится: берём свежие. sent — что
  // рамка уже знает: первую анимацию и скорость она получает в init
  const now = useRef({ name, speed, onFail, covered: !!album.rigCover });
  const sent = useRef({ name: '', speed: 0 });
  useEffect(() => { now.current = { name, speed, onFail, covered: !!album.rigCover }; });

  // Рамка на альбом; смена анимации (стрелки) обходится без новой рамки и нового контекста WebGL
  useEffect(() => {
    let dead = false;
    sent.current = { name: now.current.name, speed: now.current.speed };
    const r = openRig(host.current, game.id, 'spine', { mode: 'view', sets: [album.spine], anim: now.current.name, speed: now.current.speed }, {
      fail: (why) => { if (dead) return; setFailed(album.key); now.current.onFail?.(why); },
    });
    rig.current = r;
    // Обложка плитки: кадр чуть после начала (не поза покоя), уменьшенный
    if (!readSpineCover(game.id, album.key) && !now.current.covered) {
      r.ready.then(() => r.snap(700)).then((url) => { if (!dead && url) saveRigCover(game.id, album.key, url); }, () => {});
    }
    return () => {
      dead = true;
      // Рамку убираем сразу: контекстов WebGL в браузере считаные штуки, а листают альбомы подряд
      r.destroy();
      rig.current = null;
    };
  }, [game.id, album.key, album.spine]);

  useEffect(() => {
    if (!rig.current || sent.current.name === name) return;
    sent.current.name = name;
    rig.current.send({ t: 'view', anim: name });
  }, [name]);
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
