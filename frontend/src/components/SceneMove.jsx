import { useLayoutEffect, useRef } from 'react';
import { moveFrames } from '../sceneMove';

// Движение картинки сцены — слой над готовым кадром (SceneView): в конце, при любой другой картинке и при переходе его просто снимают,
// и на экране остаётся готовый кадр. from — картинка, что стояла до этого ('' — чёрное), dim — сила её затемнения. size — размер файла
// картинки: рамка по нему совпадает с тем, как картинка вписана в экран. Ход, после которого картинка ещё не на месте (to), в конце не
// снимается: её уведёт следующий.
// decoding=sync — картинка слоя рисуется вместе с ним, а не кадром позже: иначе мигнуло бы чёрным
const SceneMove = ({ m, onEnd }) => {
  const { at, to, o, u } = m.mv;
  const el = useRef(null);
  useLayoutEffect(() => {
    const run = el.current.animate(moveFrames(m.mv), { duration: m.ms, fill: 'both' });
    run.onfinish = () => { if (!to) onEnd(m.n); };
    return () => run.cancel();
  }, [m.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const before = m.from && (!at || u || o !== undefined)
    ? <img className="scene-pic" src={m.from} style={m.dim ? { opacity: 1 - m.dim } : undefined} alt="" draggable={false} decoding="sync" /> : null;
  if (!at) return <div ref={el} className="scene-move">{before}</div>;
  return (
    <div className="scene-move">
      {before}
      <div className="scene-screen" style={{ '--sw': m.size[0], '--sh': m.size[1] }}>
        <img ref={el} className="scene-pic scene-ride" src={m.src} alt="" draggable={false} decoding="sync" />
      </div>
    </div>
  );
};

export default SceneMove;
