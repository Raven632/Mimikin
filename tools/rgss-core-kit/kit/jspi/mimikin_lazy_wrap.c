// SPDX-License-Identifier: GPL-3.0-or-later
// Mimikin, сборка 3 ядра RGSS (JSPI): обёртка чтения файлов. Вкомпилирована в ядро вместе с RetroArch (заплатка
// kit/patches/retroarch-1.22.2-jspi.patch кладёт этот файл в emscripten/ и даёт компоновщику
// -Wl,--wrap=__wasi_fd_read,--wrap=__wasi_fd_pread): все чтения libc — fread (__stdio_read), read, readv, pread, preadv —
// идут сюда. Пара к library_mimikin_lazy.js.
//
// Перед чтением спрашиваем страницу, есть ли байты (файлы игры по запросу, api/src/rgss/player/lazyFs.js). Нет — ждём их
// импортом mimikin_lazy_wait: JSPI останавливает стек ядра (кадр цикла или main), а страница живёт дальше — рисует, ловит
// нажатия, показывает «Жду файл…». Пришли — обычное чтение.
//
// Почему ожидание — отдельный импорт, а не асинхронный fd_read: импорт WebAssembly.Suspending останавливает стек при КАЖДОМ
// вызове, даже если вернул число, а вне стека WebAssembly.promising сразу бросает SuspendError (проба 11.12.2026, Chromium 153
// и WebKit 26.6). Поэтому fd_read остаётся обычным, а останавливается только mimikin_lazy_wait — и только при промахе.
#include <stddef.h>
#include <wasi/api.h>

__wasi_errno_t __real___wasi_fd_read(__wasi_fd_t fd, const __wasi_iovec_t *iovs, size_t iovs_len, __wasi_size_t *nread);
__wasi_errno_t __real___wasi_fd_pread(__wasi_fd_t fd, const __wasi_iovec_t *iovs, size_t iovs_len,
                                      __wasi_filesize_t offset, __wasi_size_t *nread);

// library_mimikin_lazy.js.
// need: 0 — байты есть (или файл не из игры по запросу); 1 — нет, можно ждать (стек ядра — promising: кадр цикла или main);
//       2 — нет, но ждать нельзя (вызов не из цикла и не из main): узел возьмёт кусок прежним синхронным запросом.
//       offset < 0 — от текущей позиции потока; len — сколько байт просит чтение.
// wait: единственный импорт, который останавливает стек. 0 — байты пришли, иначе код ошибки WASI (EIO).
// resumed: стек снова идёт — с этого момента страница снова может просить его ждать (до него страница отвечает 2:
//          между приходом байтов и возвратом в стек могли бы выполниться чужие вызовы ядра).
int mimikin_lazy_need(int fd, double offset, double len);
int mimikin_lazy_wait(void);
void mimikin_lazy_resumed(void);

// Сколько ожиданий на одно чтение: страница ждёт сразу все куски чтения (не больше ~2 МБ), второе нужно, только если первые
// вытеснила память; дальше читаем как есть — узел возьмёт недостающее синхронно
#define MIMIKIN_WAITS 3

static double total_len(const __wasi_iovec_t *iovs, size_t iovs_len) {
  double s = 0;
  for (size_t i = 0; i < iovs_len; i++) s += (double)iovs[i].buf_len;
  return s;
}

static __wasi_errno_t await_bytes(__wasi_fd_t fd, double offset, double len) {
  for (int i = 0; i < MIMIKIN_WAITS && mimikin_lazy_need((int)fd, offset, len) == 1; i++) {
    int e = mimikin_lazy_wait();
    mimikin_lazy_resumed();
    if (e) return (__wasi_errno_t)e;
  }
  return 0;
}

__wasi_errno_t __wrap___wasi_fd_read(__wasi_fd_t fd, const __wasi_iovec_t *iovs, size_t iovs_len, __wasi_size_t *nread) {
  __wasi_errno_t e = await_bytes(fd, -1, total_len(iovs, iovs_len));
  if (e) return e;
  return __real___wasi_fd_read(fd, iovs, iovs_len, nread);
}

__wasi_errno_t __wrap___wasi_fd_pread(__wasi_fd_t fd, const __wasi_iovec_t *iovs, size_t iovs_len,
                                      __wasi_filesize_t offset, __wasi_size_t *nread) {
  __wasi_errno_t e = await_bytes(fd, (double)offset, total_len(iovs, iovs_len));
  if (e) return e;
  return __real___wasi_fd_pread(fd, iovs, iovs_len, offset, nread);
}
