import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { readSound, writeSound } from './galleryView';
import { containIn, rate, volume } from './sceneFold';
import { FILM_SCALE, parseMix, filmOrigin, soundAt } from './filmCore';
import { setLevel, fadeLevel, release } from './soundLevel';
import { reducedMotion } from './windowFly';
import { galleryUrl } from './apiUrl';

// «Как кино» в Показе (GameGallery, FavoritesGallery) и в «Дальше похожие» (DriftView): наезд на лицо, долгий наплыв между
// кадрами и звук сцены. Здесь — хранилища выбора и хуки; чистая математика и выбор кадра — в filmCore.js (её проверяют юнит-тесты);
// вид — FilmBar.jsx
export { FILM_SCALE, FILM_FADE_MS, parseMix, filmOrigin, nextFilmIn, nextFilmItem, sceneOfFrame, soundAt } from './filmCore';

// Звук уходит и возвращается за это время (скрыли, пауза, кадр без сцены)
const HUSH_MS = 400;
// Возврат картинки к полному виду, когда кино остановили (пауза, увеличили, скрыли)
const BACK_MS = 300;

const get = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const put = (key, value) => { try { localStorage.setItem(key, value); } catch { /* без хранилища — до перезагрузки */ } };
const listeners = new Set();
const sub = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const ping = () => { for (const fn of listeners) fn(); };

// Включено ли «Как кино»: один выбор на все просмотры, по умолчанию выключено
const readFilm = () => get('rpg_film') === '1';
export const setFilmOn = (on) => { put('rpg_film', on ? '1' : '0'); ping(); };
export const useFilmOn = () => useSyncExternalStore(sub, readFilm);
// Звук галереи — тот же выбор, что у роликов-петель (rpg_gallery_sound): кнопка петель и окошко «Звук сцены» видят одно и то же
export const setGallerySound = (on) => { writeSound(on); ping(); };
export const useGallerySound = () => useSyncExternalStore(sub, readSound);

// Снимок для useSyncExternalStore должен быть тем же объектом, пока запись не менялась
let mixRaw = null;
let mixNow = null;
const readMix = () => {
  const raw = get('rpg_film_mix');
  if (mixNow === null || raw !== mixRaw) { mixRaw = raw; mixNow = parseMix(raw); }
  return mixNow;
};
export const setFilmMix = (patch) => { put('rpg_film_mix', JSON.stringify({ ...readMix(), ...patch })); ping(); };
export const useFilmMix = () => useSyncExternalStore(sub, readMix);

// Наезд на лицо: на картинке просмотра (:scope > img) анимируется свойство scale — transform занят увеличением и свайпом.
// on — кино идёт на этом кадре; face — рамка лица; ms — сколько длится наезд (шаг показа и наплыв); src — адрес показанной
// картинки. Звать после useGalleryImage: его слой с прежним кадром (.gallery-layer) надо поймать в том же layout-эффекте
export function useFilmMotion(viewRef, { on, face, ms, src }) {
  const ref = useRef({ el: null, anim: null, ms: 1, origin: '' });
  useLayoutEffect(() => {
    const st = ref.current;
    const view = viewRef.current;
    const el = view?.querySelector(':scope > img:not(.gallery-layer)');
    if (!view || !el || !window.CSS?.supports?.('scale', '1')) return;
    const progress = () => {
      const t = Number(st.anim?.currentTime);
      return Number.isFinite(t) ? Math.max(0, Math.min(1, t / st.ms)) : 1;
    };
    const was = st.anim && st.el === el ? progress() : 0;
    // Новый кадр на месте: копия прежнего (наплыв) стоит на том увеличении, на котором кадр ушёл, — без скачка
    if (st.el && st.el !== el && st.anim) {
      const keep = 1 + (FILM_SCALE - 1) * progress();
      view.querySelectorAll(':scope > .gallery-layer').forEach((l) => { l.style.transformOrigin = st.origin; l.style.scale = String(keep); });
    }
    if (st.el === el && st.anim) { st.anim.cancel(); st.anim = null; }
    st.el = el;
    if (!on || reducedMotion() || !el.naturalWidth) {
      // Остановили на том же кадре: картинка возвращается к целой за BACK_MS
      if (was > 0 && !reducedMotion()) {
        const from = 1 + (FILM_SCALE - 1) * was;
        el.animate([{ scale: from }, { scale: 1 }], { duration: BACK_MS, easing: 'ease-out' });
      }
      st.anim = null;
      return;
    }
    const o = filmOrigin(face, containIn(el, el.naturalWidth, el.naturalHeight), el.naturalWidth, el.naturalHeight);
    st.origin = `${Math.round(o.x)}px ${Math.round(o.y)}px`;
    st.ms = Math.max(1, ms);
    el.style.transformOrigin = st.origin;
    st.anim = el.animate([{ scale: 1 }, { scale: FILM_SCALE }], { duration: st.ms, easing: 'linear', fill: 'forwards' });
  }, [src, on, face, ms]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { ref.current.anim?.cancel(); }, []);
}

// Данные сцены для звука: по ключу, не больше SCENES штук в памяти страницы
const SCENES = 6;
const scenes = new Map();
const sceneData = (game, key, n) => {
  const k = `${game}|${key}|${n}`;
  if (scenes.has(k)) { const v = scenes.get(k); scenes.delete(k); scenes.set(k, v); return v; }
  const p = fetch(`/api/gallery/${encodeURIComponent(game)}/scene?key=${encodeURIComponent(key)}&n=${n}`)
    .then((r) => (r.ok ? r.json() : null)).catch(() => null)
    .then((d) => { if (!d) scenes.delete(k); return d; });
  scenes.set(k, p);
  while (scenes.size > SCENES) scenes.delete(scenes.keys().next().value);
  return p;
};
const audioUrl = (id, f) => galleryUrl(id, 'audio', f);
// Канал окошка «Звук сцены» для места звука: музыка, фон, голос
const chanOf = (slot) => (slot === 'bgm' ? 'music' : slot === 'bgs' ? 'bg' : slot === 'voice' || slot.startsWith('vloop') ? 'voice' : '');

// Движок звука кино вне React: по месту (музыка, фон, голос по кругу) один играющий элемент; смена файла — наплыв 1 с, тот же
// файл играет дальше. Не запустилось (Safari без касания) — следующее нажатие в просмотре повторит
function createFilmAudio() {
  const e = { game: '', loops: {}, leaving: new Set(), voice: null, voiceKey: '', blocked: false, on: false, alive: true };
  const levelOf = (slot, step, mix) => {
    const ch = chanOf(slot);
    return ch && mix[ch] === false ? 0 : volume(step.vol) * mix.volume;
  };
  const play = (el) => el.play().catch(() => { e.blocked = true; });
  const hush = (el, ms, then) => {
    const stop = fadeLevel(el, 0, ms, () => { e.leaving.delete(stop); then?.(); });
    e.leaving.add(stop);
  };
  e.apply = ({ game, at, on, mix }) => {
    e.on = on && !!at;
    if (e.game !== game) { e.drop(); e.game = game; }
    const slots = new Set([...Object.keys(e.loops), ...(e.on ? Object.keys(at.want) : [])]);
    for (const slot of slots) {
      const w = e.on ? at.want[slot] : null;
      const cur = e.loops[slot];
      if (!w) {
        if (cur) { delete e.loops[slot]; hush(cur, e.on ? 1000 : HUSH_MS, () => { cur.pause(); release(cur); }); }
        continue;
      }
      const target = levelOf(slot, w, mix);
      if (cur && cur.dataset.f === w.f) {
        if (cur.paused) { setLevel(cur, 0); play(cur); }
        fadeLevel(cur, target, 200);
        continue;
      }
      if (cur) hush(cur, 1000, () => { cur.pause(); release(cur); });
      const el = new Audio(audioUrl(game, w.f));
      el.loop = true;
      el.dataset.f = w.f;
      el.playbackRate = rate(w.pitch);
      setLevel(el, 0);
      e.loops[slot] = el;
      play(el);
      fadeLevel(el, target, 1000);
    }
    // Голос реплики: один раз при появлении кадра
    const key = e.on && at.voice ? `${at.voice.f}` : '';
    if (key && key !== e.voiceKey) {
      e.voiceKey = key;
      if (e.voice) { e.voice.pause(); release(e.voice); }
      const el = new Audio(audioUrl(game, at.voice.f));
      setLevel(el, levelOf('voice', at.voice, mix));
      e.voice = el;
      el.addEventListener('ended', () => { release(el); if (e.voice === el) e.voice = null; });
      play(el);
    } else if (!key) e.voiceKey = '';
    if (!e.on && e.voice) { const v = e.voice; e.voice = null; hush(v, HUSH_MS, () => { v.pause(); release(v); }); }
  };
  e.resume = () => {
    if (!e.on || !e.blocked) return;
    e.blocked = false;
    for (const el of Object.values(e.loops)) if (el.paused) play(el);
  };
  e.drop = () => {
    for (const stop of e.leaving) stop();
    e.leaving.clear();
    for (const el of [...Object.values(e.loops), e.voice]) if (el) { el.pause(); release(el); }
    e.loops = {};
    e.voice = null;
    e.voiceKey = '';
  };
  return e;
}

// Звук сцены кадра. scene — { key, n } (sceneOfFrame или поле scene от сервера), file — кадр. Возвращает { kinds, none }: чего в сцене
// есть (окошко «Звук сцены» тускло показывает остальное) и нет ли у кадра сцены вовсе. on — кино идёт, звук включён, не скрыто;
// load — сцену читаем и при выключенном звуке: окошко должно знать, что в ней есть, прежде чем человек включит звук
export function useFilmSound({ on, load = on, game, scene, file }) {
  const mix = useFilmMix();
  const [audio] = useState(createFilmAudio);
  const key = scene ? `${game}|${scene.key}|${scene.n}` : '';
  const [loaded, setLoaded] = useState({ key: '', data: null });
  useEffect(() => {
    if (!load || !scene) return undefined;
    let alive = true;
    sceneData(game, scene.key, scene.n).then((data) => { if (alive) setLoaded({ key, data }); });
    return () => { alive = false; };
  }, [key, load]); // eslint-disable-line react-hooks/exhaustive-deps
  const at = useMemo(() => (loaded.key === key && loaded.data ? soundAt(loaded.data, file) : null), [loaded, key, file]);
  // Новая сцена ещё грузится — прежний звук играет дальше, а не стихает на время запроса
  const pending = on && !!scene && loaded.key !== key;
  useEffect(() => { if (!pending) audio.apply({ game, at, on, mix }); }, [audio, game, at, on, mix, pending]);
  useEffect(() => {
    const again = () => audio.resume();
    document.addEventListener('pointerdown', again, true);
    document.addEventListener('keydown', again, true);
    return () => { document.removeEventListener('pointerdown', again, true); document.removeEventListener('keydown', again, true); };
  }, [audio]);
  useEffect(() => () => audio.drop(), [audio]);
  return { kinds: at?.kinds || { music: false, bg: false, voice: false }, none: !scene || (loaded.key === key && !loaded.data) };
}
