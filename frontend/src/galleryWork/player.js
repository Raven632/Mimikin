// Плеер покадровой анимации на холсте (режим «это устройство»): кадры готовит рабочий поток (work.js frame) скользящим окном
// вперёд, страница только рисует готовый ImageBitmap. Окно — сколько кадров влезает в бюджет памяти (w·h·4 на кадр), кадры
// позади закрываются сразу. Темп — тот же, что у <img>-плеера галереи: порядок показа seq и задержки delays (animTiming.js),
// иначе fps; скорость делит задержки. once — клип, который игра показывает один раз: на последнем кадре плеер встаёт (onEnd)
import { playLength, frameAt, delayAt, posOf, RETRY_MS } from '../animTiming.js';
import { CG_PREFIX } from './compose.js';
import { RECIPES_MAX, isAbort } from './work.js';
import { WAITS } from '../netWaits.js';

// Кадров в работе сразу: ближние уходят первыми
const INFLIGHT = 6;
// Первые столько кадров окна — «на экране» (раньше остальных в очереди сети); столько же — окно, пока размер кадра неизвестен
const NEAR = 3;
// Дальше этого вперёд не готовим, сколько бы памяти ни было: сеть и рабочий поток нужны и другим
const WINDOW_MAX = 240;
// Прошли столько пропавших кадров подряд (или все, кроме одного, если их меньше) — это уже не кадр пропал, а связь: плеер встаёт
const LOST_MAX = 6;
// Кадр ложится на холст к ближайшему обновлению экрана, а не по таймеру: в WebKit экран обновлялся 8–11 раз в секунду, а таймер
// рисовал 25–29 кадров (замер) — drawImage на каждый кадр, которого никто не увидит. Темп, onFrame (звуки кадров,
// номер на полосе) — по таймеру, как раньше. Нет requestAnimationFrame (node) — сразу
const later = () => typeof requestAnimationFrame === 'function';
const cancelPaint = (id) => { if (id && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id); };

// Номера кадров на позициях pos, pos+1, … по кругу показа, без повторов, не больше count; первым — кадр на pos
export function windowOf(a, pos, len, count) {
  const out = [];
  const seen = new Set();
  for (let k = 0; k < len && out.length < count; k++) {
    const i = frameAt(a, (pos + k) % len);
    if (!seen.has(i)) { seen.add(i); out.push(i); }
  }
  return out;
}

// Сколько кадров держать разобранными: бюджет / байты кадра, не меньше двух (этот и следующий) и не больше WINDOW_MAX
export const windowSize = (budget, bytes) => (bytes > 0 ? Math.max(2, Math.min(WINDOW_MAX, Math.floor(budget / bytes))) : NEAR);

// Порядок показа — только из настоящих номеров кадров; чужой — кадры подряд (как без seq)
export function timingOf(opts, n) {
  const seq = Array.isArray(opts.seq) && opts.seq.length >= 2 && opts.seq.every((i) => Number.isInteger(i) && i >= 0 && i < n) ? opts.seq : null;
  return { ...(seq ? { seq } : {}), ...(Array.isArray(opts.delays) ? { delays: opts.delays } : {}) };
}

// canvas — холст на странице (его размер плеер ставит по кадру; вид — классами, как у <img>). opts — см. index.js.
// call(op, args, signal) — работа (рабочий поток или страница), budget — байты окна, warn(game, err) — одно предупреждение на игру
export function makePlayer(canvas, opts, { call, budget, warn }) {
  const files = Array.isArray(opts.files) ? opts.files.map(String) : [];
  const n = files.length;
  const a = timingOf(opts, n);
  const len = playLength(a, n);
  const job = { game: String(opts.game ?? ''), v: opts.v == null ? '' : String(opts.v), crypt: String(opts.crypt || '') };
  const fps = Number(opts.fps) > 0 ? Number(opts.fps) : 8;
  let speed = Number(opts.speed) > 0 ? Number(opts.speed) : 1;
  const ctx = canvas.getContext('2d');
  const have = new Map();    // номер кадра → ImageBitmap
  const asked = new Map();   // номер кадра → AbortController
  // Сбой сети: сколько раз кадр не пришёл (пришёл — забываем); кто ждёт повтора (номер → таймер); без кого пока играем (на их время
  // остаётся прежний кадр) и сколько таких прошли подряд; последняя ошибка
  const tries = new Map();
  const resting = new Map();
  const lost = new Set();
  let passed = 0, netErr = null;
  let pos = 0, shown = -1, playing = false, dead = false, broken = false, stalled = false, timer = 0, due = 0, painting = 0;
  let bytes = opts.w > 0 && opts.h > 0 ? opts.w * opts.h * 4 : 0;
  // Рецепты склеек запрошены для files[0 … warmed)
  let warmed = 0;
  const cg = files.some((f) => f.startsWith(CG_PREFIX));

  const now = () => performance.now();
  const hidden = () => typeof document !== 'undefined' && document.hidden;
  const delay = (p) => delayAt(a, p, fps, len) / speed;

  function setStall(on) {
    if (stalled === on) return;
    stalled = on;
    opts.onStall?.(on);
  }

  // Кадр i — текущий (shown). На холст — к обновлению экрана; сменился до него не раз — ляжет только последний. Первый кадр и
  // смена размера — сразу: окно меряет холст в onFrame
  function draw(i) {
    const bmp = have.get(i);
    if (!bmp || dead) return false;
    shown = i;
    if (!later() || canvas.width !== bmp.width || canvas.height !== bmp.height) paint();
    else if (!painting) painting = requestAnimationFrame(paint);
    opts.onFrame?.(i, pos);
    return true;
  }

  function paint() {
    cancelPaint(painting);
    painting = 0;
    // Текущий кадр окно не закрывает (оно начинается с него), но плеер могли закрыть
    const bmp = have.get(shown);
    if (!bmp || dead) return;
    // Смена размера сама очищает холст; при том же размере — стереть прежний кадр: у кадров с прозрачностью (фигура без фона)
    // иначе сквозь пустые места остаются следы прошлых кадров. <img> в режиме «сервер» меняет картинку целиком
    if (canvas.width !== bmp.width || canvas.height !== bmp.height) { canvas.width = bmp.width; canvas.height = bmp.height; } else ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0);
  }

  // Рецепты пачками по RECIPES_MAX до кадра upTo: один запрос на сотни кадров, а не по запросу на кадр
  function warm(upTo) {
    if (!cg) return;
    while (warmed < Math.min(n, upTo)) {
      const part = files.slice(warmed, warmed + RECIPES_MAX);
      warmed += part.length;
      call('recipes', { ...job, files: part }).catch(() => {});
    }
  }

  // Кадр i не пришёл из-за сети: ещё попытки с паузой, потом играем без него
  function miss(err, i) {
    const k = tries.get(i) || 0;
    tries.set(i, k + 1);
    if (k < WAITS.length) { resting.set(i, setTimeout(() => { resting.delete(i); pump(); }, WAITS[k])); return; }
    lost.add(i);
    netErr = err;
    // На паузе смотрят именно этот кадр — обойти его нечем
    if (!playing && i === frameAt(a, pos) && shown !== i) { fail(err, i); return; }
    // Анимация стояла и ждала именно его
    if (playing && stalled) { clearTimeout(timer); tick(); }
    pump();
  }

  function fail(err, i) {
    broken = true;
    pause();
    warn?.(job.game, err);
    opts.onError?.(err, i);
  }

  // Окно: что позади — закрыть и отменить, чего не хватает впереди — попросить (ближние — вне очереди)
  function pump() {
    if (dead || broken || !n) return;
    const want = windowOf(a, pos, len, windowSize(budget, bytes));
    const keep = new Set(want);
    for (const [i, bmp] of have) if (!keep.has(i)) { bmp.close(); have.delete(i); }
    for (const [i, ctl] of asked) if (!keep.has(i)) { ctl.abort(); asked.delete(i); }
    warm(Math.max(...want) + 1 + RECIPES_MAX / 4);
    want.forEach((i, k) => {
      if (asked.size >= INFLIGHT || have.has(i) || asked.has(i) || resting.has(i) || lost.has(i)) return;
      const ctl = new AbortController();
      asked.set(i, ctl);
      call('frame', { ...job, rel: files[i], priority: k < NEAR ? 'high' : 'low' }, ctl.signal).then((bmp) => {
        if (asked.get(i) !== ctl || dead) { bmp.close(); return; }
        asked.delete(i);
        tries.delete(i);
        if (!bytes) bytes = bmp.width * bmp.height * 4;
        have.set(i, bmp);
        if (i === frameAt(a, pos) && shown !== i) {
          // Первый кадр (или выбранный) — сразу, даже на паузе
          draw(i);
          if (playing) { setStall(false); due = now() + delay(pos); schedule(); }
        } else if (playing && stalled && i === frameAt(a, (pos + 1) % len)) {
          // Ждали именно его — не ждём следующей проверки
          clearTimeout(timer);
          tick();
        }
        pump();
      }, (err) => {
        if (asked.get(i) === ctl) asked.delete(i);
        if (dead || broken || isAbort(err)) return;
        if (err?.net) miss(err, i); else fail(err, i);
      });
    });
  }

  function schedule() {
    clearTimeout(timer);
    timer = 0;
    // Клип из одного кадра — картинка: таймеру нечего менять
    if (playing && !dead && len > 1) timer = setTimeout(tick, Math.max(0, due - now()));
  }

  function retry() {
    clearTimeout(timer);
    timer = setTimeout(tick, RETRY_MS);
  }

  function tick() {
    timer = 0;
    if (!playing || dead) return;
    // Вкладка в фоне — стоим (как <img>-плеер)
    if (hidden()) { retry(); return; }
    const cur = frameAt(a, pos);
    if (shown !== cur && !lost.has(cur)) {
      // Текущий ещё не показан (начало, выбор кадра): ждём его
      if (!draw(cur)) { setStall(true); pump(); retry(); return; }
      setStall(false);
      due = now() + delay(pos);
      schedule();
      return;
    }
    // Клип «один раз» отыграл последний показ — остаёмся на нём, а страница узнаёт, что игра встала
    if (opts.once && pos >= len - 1) { pause(); opts.onEnd?.(); return; }
    const next = (pos + 1) % len;
    const i = frameAt(a, next);
    if (!have.has(i) && !lost.has(i)) { setStall(true); pump(); retry(); return; }
    setStall(false);
    // Прошли место пропавшего — к следующему кругу просим его снова, но уже одной попыткой
    if (lost.delete(cur)) tries.set(cur, WAITS.length);
    pos = next;
    // Считаем пройденные, а не «впереди нет ни одного»: пока идём, впереди всегда есть только что спрошенный
    if (draw(i)) passed = 0;
    else if (++passed >= Math.max(1, Math.min(n - 1, LOST_MAX))) { fail(netErr, i); return; }
    pump();
    // Срок — от прежнего срока, а не от «сейчас»: таймер опаздывает на миллисекунды, и 25 кадров в секунду иначе стали бы 22.
    // После остановки (ждали кадр, вкладка в фоне) — темп заново, без рывка вдогонку
    const t = now();
    if (t - due > RETRY_MS) due = t;
    due += delay(pos);
    schedule();
  }

  function play() {
    if (dead || broken || playing || !n) return;
    playing = true;
    pump();
    if (shown === frameAt(a, pos)) { due = now() + delay(pos); schedule(); } else tick();
  }

  function pause() {
    playing = false;
    clearTimeout(timer);
    timer = 0;
    setStall(false);
  }

  // i — номер кадра в files (как у полосы кадров); позиция — его показ в порядке seq. at — сам показ, если его выбрали полосой
  // показов («Избранное»): кадр с повторами в seq иначе встал бы на свой первый показ
  function seek(i, at) {
    if (dead || !Number.isInteger(i) || i < 0 || i >= n) return;
    pos = posOf(a, i, Number.isInteger(at) && at >= 0 && at < len ? at : pos);
    // Выбрали пропавший — просим его снова
    if (lost.delete(i)) tries.set(i, WAITS.length);
    pump();
    if (draw(frameAt(a, pos))) {
      if (playing) { due = now() + delay(pos); schedule(); }
    } else if (playing) retry();
  }

  function setSpeed(x) {
    speed = Number(x) > 0 ? Number(x) : 1;
    if (playing && shown === frameAt(a, pos)) { due = now() + delay(pos); schedule(); }
  }

  // Всё отпустить: кадры закрыть, работу отменить. Картинка на холсте остаётся (следующий плеер на том же холсте начнёт без
  // чёрной вспышки); убирая холст со страницы, обнулите его размер — память холста на iPhone общая на страницу
  function destroy() {
    if (dead) return;
    pause();
    // Последний кадр — на холст до того, как его закроем: он остаётся на экране
    if (painting) paint();
    dead = true;
    for (const ctl of asked.values()) ctl.abort();
    asked.clear();
    for (const id of resting.values()) clearTimeout(id);
    resting.clear();
    for (const bmp of have.values()) bmp.close();
    have.clear();
  }

  pump();
  return { play, pause, seek, destroy, setSpeed };
}
