// SPDX-License-Identifier: GPL-3.0-or-later
// Mimikin, сборка 3 ядра RGSS (JSPI): JS-часть ожидания файлов игры. Вкомпилирована в ядро (--js-library, заплатка
// kit/patches/retroarch-1.22.2-jspi.patch). Пара к mimikin_lazy_wrap.c.
//
// Файлы игры по запросу (api/src/rgss/player/lazyFs.js) — узлы MEMFS со своим read(). Узел ставит крючок
// node.lazyNeed(position, len): null — байты уже в памяти страницы, иначе Promise, который исполнится, когда они придут
// (отклонится — не пришли). Вся логика кусков, повторов, тайм-аутов и памяти — там, у страницы: её можно менять без пересборки
// ядра. Здесь только то, что нельзя сделать снаружи:
//   - mimikin_lazy_need — синхронный вопрос перед каждым чтением libc: 0 — читай; 1 — ждать можно; 2 — ждать нельзя (стек не
//     promising: обработчик события, наш FS.readFile), узел возьмёт кусок прежним синхронным запросом;
//   - mimikin_lazy_wait — единственный импорт с __async: при JSPI это WebAssembly.Suspending, стек ядра стоит до прихода байтов;
//   - кадр главного цикла и main идут через LZ.call: функция цикла RetroArch (emscripten_mainloop) и main — в JSPI_EXPORTS, из
//     таблицы они приходят уже в обёртке WebAssembly.promising. Пока такой вызов стоит, новый кадр не начинается
//     (registerPreMainLoop): иначе ядро вошло бы само в себя посреди кадра. Так же — пока стоит main (RetroArch ставит цикл до
//     загрузки игры);
//   - сбой внутри promising приходит отклонённым Promise, а не исключением: LZ.fail отдаёт его в Module.onAbort, после этого
//     кадров больше нет. ExitStatus — штатный выход (emscripten_force_exit в кадре): onExit уже вызван, его пропускаем.
// Крючки страницы (необязательные): Module.lazyGate() — Promise, пока игра на паузе: байты пришли, а шаг игра сделает только
// после паузы; Module.onLazyIdle() — стоявший вызов закончился (страница отдаёт ядру отложенные нажатия).
// Внутренние символы Emscripten ($setMainLoop, $getWasmTableEntry, $registerPreMainLoop) — версия emsdk закреплена (4.0.8),
// шаг frontend набора проверяет результат.
addToLibrary({
  $LZ__deps: ['$registerPreMainLoop'],
  $LZ__postset: 'registerPreMainLoop(() => !LZ.busy && !LZ.dead);\nModule["LZ"] = LZ;',
  $LZ: {
    // running — сейчас синхронно идёт стек promising (ему можно ждать); busy — начатый вызов promising ещё не закончился
    // (стоит или идёт); dead — ядро упало посреди вызова, кадров больше нет
    running: false,
    busy: false,
    dead: false,
    pending: null,
    suspends: 0,
    outside: 0,
    waitMs: 0,
    waitMax: 0,
    failures: 0,
    fail(e) {
      if (e && (e.name === 'ExitStatus' || e === 'unwind')) return;
      LZ.dead = true;
      LZ.failures++;
      var text = String((e && (e.message || e)) || e);
      try { if (Module['onAbort']) Module['onAbort'](text); } catch (_) { /* страница сама разберётся */ }
    },
    // Вызов функции из WebAssembly.promising (кадр цикла, callMain). Без остановки кончается сразу, как в сборке 2: следующий
    // проход цикла (лишние проходы темпа «По звуку») можно начинать тут же
    call(f) {
      LZ.busy = true;
      LZ.running = true;
      var s0 = LZ.suspends;
      var p;
      try {
        p = f();
      } catch (e) {
        LZ.running = false;
        LZ.busy = false;
        LZ.fail(e);
        return undefined;
      }
      LZ.running = false;
      if (LZ.suspends === s0) {
        LZ.busy = false;
        return p && typeof p.then == 'function' ? p.then(null, LZ.fail) : p;
      }
      return Promise.resolve(p).then(null, LZ.fail).finally(() => {
        LZ.busy = false;
        LZ.running = false;
        try { if (Module['onLazyIdle']) Module['onLazyIdle'](); } catch (_) { /* нажатия подождут следующего раза */ }
      });
    },
    stats() {
      return { busy: LZ.busy, suspends: LZ.suspends, outside: LZ.outside, waitMs: Math.round(LZ.waitMs), waitMax: Math.round(LZ.waitMax), failures: LZ.failures };
    },
  },

  // Перед каждым чтением libc (mimikin_lazy_wrap.c). offset < 0 — от позиции потока
  mimikin_lazy_need__deps: ['$LZ', '$FS'],
  mimikin_lazy_need: (fd, offset, len) => {
    var stream = FS.getStream(fd);
    var node = stream && stream.node;
    if (!node || typeof node.lazyNeed != 'function') return 0;
    var need = node.lazyNeed(offset >= 0 ? offset : stream.position, len);
    if (!need) return 0;
    if (!LZ.running) {
      LZ.outside++;
      return 2;
    }
    LZ.pending = need;
    return 1;
  },

  // Единственный импорт, который останавливает стек: только при промахе. Пока стоим, running = false — чужие вызовы ядра
  // (обработчики событий RetroArch) ждать не могут; снова true — из стека, mimikin_lazy_resumed
  mimikin_lazy_wait__deps: ['$LZ'],
  mimikin_lazy_wait__async: true,
  mimikin_lazy_wait: () => {
    var need = LZ.pending;
    LZ.pending = null;
    LZ.running = false;
    LZ.suspends++;
    var t0 = performance.now();
    var code = 0;
    return Promise.resolve(need)
      .then(() => 0, () => {{{ cDefs.EIO }}})
      .then((c) => {
        code = c;
        var gate = Module['lazyGate'] ? Module['lazyGate']() : null;
        return gate || null;
      })
      .then(() => {
        var ms = performance.now() - t0;
        LZ.waitMs += ms;
        if (ms > LZ.waitMax) LZ.waitMax = ms;
        return code;
      }, () => code);
  },
  mimikin_lazy_resumed__deps: ['$LZ'],
  mimikin_lazy_resumed: () => {
    LZ.running = true;
  },

  // fsync. В libwasi.js Emscripten 4.0.8 у fd_sync __async: при JSPI (это ASYNCIFY=2) он тоже WebAssembly.Suspending и
  // останавливает стек на каждом вызове — и вне promising (запись сейва или настроек из обработчика страницы) ядро упало бы.
  // Синхронизировать нам нечего: MEMFS и узлы страницы, без IDBFS — как ветка без ASYNCIFY там же. Обёртку ошибок
  // (ErrnoError -> код), которую libwasi.js ставит своим функциям, здесь — сами
  fd_sync__deps: ['$SYSCALLS', '$FS'],
  fd_sync__async: false,
  fd_sync: (fd) => {
    try {
      var stream = SYSCALLS.getStreamFromFD(fd);
      if (stream.stream_ops?.fsync) return stream.stream_ops.fsync(stream);
      return 0;
    } catch (e) {
      if (!(e instanceof FS.ErrnoError)) throw e;
      return e.errno;
    }
  },

  // Кадр цикла — через LZ.call. Функция цикла из таблицы уже в обёртке promising: она в JSPI_EXPORTS (getWasmTableEntry
  // заворачивает такие сам). Иначе — как emscripten_set_main_loop в libeventloop.js
  emscripten_set_main_loop__deps: ['$setMainLoop', '$getWasmTableEntry', '$LZ'],
  emscripten_set_main_loop: (func, fps, simulateInfiniteLoop) => {
    var f = getWasmTableEntry(func);
    setMainLoop(() => LZ.call(f), fps, simulateInfiniteLoop);
  },
});
