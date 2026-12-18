// Свёртка звука и кадра сцены и мелкие помощники плеера: вынесено из SceneView без изменений, чтобы «Как кино» (film.js)
// считало звук сцены тем же правилом, что и плеер сцены
// Где в элементе el картинка размером w×h, вписанная целиком (object-fit: contain), — в точках вёрстки
export const containIn = (el, w, h) => {
  const W = el.offsetWidth;
  const H = el.offsetHeight;
  const r = Math.min(W / w, H / h);
  return { x: (W - w * r) / 2, y: (H - h * r) / 2, w: w * r, h: h * r };
};
// Канал по кругу: музыка, фон, голос по кругу (вздохи, дыхание) — у голоса свой на каждый канал плагина
export const slotOf = (s) => (s.kind === 'vloop' ? `vloop${s.ch || 0}` : s.kind);
export const LOOPED = (s) => s.kind === 'bgm' || s.kind === 'bgs' || s.kind === 'vloop';
export const rate = (pitch) => Math.max(0.5, Math.min(2, (pitch || 100) / 100));
export const volume = (v) => Math.max(0, Math.min(1, (v ?? 90) / 100));
// Состояние экрана к реплике: шаги до to (сама реплика — to) свёрнуты без пауз — картинка, анимация, ролики, врезки,
// затемнение и звуки по кругу (старые шаги fx tint из кэша пропускаем: тон экрана сцена не накладывает). seg — где начинается отрезок этой реплики: голос из него звучит вместе с ней, а разовая
// анимация, начатая раньше, уже доиграла. Вспышки, тряска и одиночные звуки не повторяются — иначе наслоились бы
export const fold = (steps, to, seg) => {
  const st = { pic: -1, box: undefined, anim: null, once: false, vids: [], ends: [], spine: new Map(), dark: null, want: {}, voice: null };
  // Слои роликов без повтора, конца которых игра дождалась (vwait): с keep стоят последним кадром, без keep уже погасли
  let done = new Set();
  for (let j = 0; j < to; j++) {
    const s = steps[j];
    if (s.k === 'pic') { st.pic = s.i < 0 ? -2 : s.i; st.box = s.box; st.anim = null; }
    else if (s.k === 'spine' || s.k === 'l2d') { if (s.off) st.spine.delete(s.id); else st.spine.set(s.id, s); }
    else if (s.k === 'anim') { st.anim = s; st.once = !s.loop && j < seg; }
    else if (s.k === 'vid') {
      const was = new Map(st.vids.map((v) => [v.s, v.f]));
      done = new Set([...done].filter((slot) => s.v.some((v) => v.s === slot && v.f === was.get(slot))));
      st.vids = s.v;
    }
    else if (s.k === 'vwait') { const v = st.vids.find((x) => x.s === s.s); if (v && !v.loop && !v.nx) done.add(s.s); }
    else if (s.k === 'fx' && s.t === 'fade') st.dark = s.o ? s : null;
    else if (s.k === 'snd' && LOOPED(s)) st.want[slotOf(s)] = s;
    else if (s.k === 'snd' && s.kind === 'voice') st.voice = j >= seg ? s : null;
    else if (s.k === 'stop' && s.kind === 'voice') { for (const kind of Object.keys(st.want)) if (kind.startsWith('vloop')) st.want[kind] = null; st.voice = null; }
    else if (s.k === 'stop') st.want[s.kind] = null;
  }
  st.ends = st.vids.filter((v) => done.has(v.s) && v.keep).map((v) => v.s);
  st.vids = st.vids.filter((v) => !done.has(v.s) || v.keep);
  return st;
};

