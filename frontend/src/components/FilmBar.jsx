import { useEffect, useRef, useState } from 'react';
import { useLayer } from '../layers';
import { IconSound, IconMute } from './icons';
import { SeekLine } from './VideoSeek';
import { useGallerySound, setGallerySound, useFilmMix, setFilmMix } from '../film';
import { tidyTitle } from '../sceneName';

// «Как кино» на панели показа: кнопка звука сцены справа, на месте «Заполнить» или звука петли (сам переключатель «Как кино» — строкой
// меню «Ещё», ViewerMore). Родитель рисует кнопку, пока кино включено. Она открывает окошко «Звук сцены»: общий звук галереи, громкость и
// три канала (чего в сцене нет — тускло). sound — { kinds, none } от useFilmSound, title — имя сцены кадра. Нажатие мимо и Esc закрывают
// окошко; реплику и кадр оно не листает
const FilmBar = ({ t, sound, title: raw = '' }) => {
  const f = t.film;
  const title = tidyTitle(raw);
  const mix = useFilmMix();
  const soundOn = useGallerySound();
  const [open, setOpen] = useState(null);       // null — закрыто, иначе { bottom, left } окошка в точках окна
  const btn = useRef(null);
  const pop = useRef(null);
  const shown = open !== null;
  useLayer(pop, () => setOpen(null), { active: shown, history: false, trap: false });
  useEffect(() => {
    if (!shown) return undefined;
    const down = (e) => {
      if (pop.current?.contains(e.target) || btn.current?.contains(e.target)) return;
      setOpen(null);
      // Нажатие мимо только закрывает окошко: кадр под ним не листаем
      const swallow = (c) => { c.preventDefault(); c.stopPropagation(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 500);
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [shown]);
  const toggle = (e) => {
    e.stopPropagation();
    // Над всей панелью: на телефоне она в несколько рядов, и окошко не должно закрывать ни один из них
    const bar = btn.current.closest('.gallery-bar') || btn.current;
    const r = btn.current.getBoundingClientRect();
    setOpen((v) => (v ? null : { bottom: window.innerHeight - bar.getBoundingClientRect().top + 8, left: Math.max(158, Math.min(window.innerWidth - 158, r.left + r.width / 2)) }));
  };
  // Строка окошка: подпись слева, золотой переключатель справа (как в макете и в настройках)
  const row = (key, label) => (
    <label className={`catalog-check film-row${sound.kinds[key] ? '' : ' none'}`}>
      <span>{sound.kinds[key] ? label : f.none(label)}</span>
      <input type="checkbox" role="switch" checked={mix[key] && sound.kinds[key]} disabled={!sound.kinds[key] || !soundOn} onChange={(e) => setFilmMix({ [key]: e.target.checked })} />
    </label>
  );
  return (
    <>
      <button ref={btn} type="button" className="gallery-play film-sound" aria-haspopup="dialog" aria-expanded={shown} aria-label={f.sound} onClick={toggle} data-tip={f.sound}>
        {soundOn ? <IconSound /> : <IconMute />}
      </button>
      {shown && (
        <div ref={pop} className="film-pop" role="dialog" aria-label={title ? f.sound_of(title) : f.sound} style={{ bottom: open.bottom, left: open.left }} onClick={(e) => e.stopPropagation()}>
          <p className="film-pop-title"><b>{f.sound}</b>{title ? ` ${f.sound_of(title).slice(f.sound.length).trim()}` : ''}</p>
          <label className="catalog-check film-row">
            <span>{f.on}</span>
            <input type="checkbox" role="switch" checked={soundOn} onChange={(e) => setGallerySound(e.target.checked)} />
          </label>
          {sound.none ? <p className="film-row none">{f.no_scene}</p> : (
            <>
              <div className="film-row film-volume">
                <span>{f.quiet}</span>
                <SeekLine className="film-vol" value={mix.volume * 10} max={10} step={1} label={f.volume} valueText={`${Math.round(mix.volume * 100)}%`} onSeek={(v) => setFilmMix({ volume: Math.round(v) / 10 })} />
                <span>{f.loud}</span>
              </div>
              {row('music', f.music)}
              {row('bg', f.bg)}
              {row('voice', f.voice)}
            </>
          )}
        </div>
      )}
    </>
  );
};

export default FilmBar;
