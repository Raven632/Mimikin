// Скрипты, которые ставятся в страницу каждой игры (api/public/*.js), — без комментариев и пробелов: 1 МБ rpg-fixes.js больше
// чем вдвое меньше, а браузер разбирает меньше текста. Жмёт тот же минификатор, что и сборку сайта (Vite). Работает только при
// сборке образа (Dockerfile, этап 1); исходники в api/public остаются как есть — их читают тесты и dev.
//   node build-ingame.mjs <папка с исходниками> <куда>
// Имена верхнего уровня не трогаем (toplevel: false): это обычный скрипт, а не модуль, и игра видит его имена. Имена функций и
// классов тоже: движок и плагины узнают сцены по constructor.name
import fs from 'node:fs'
import path from 'node:path'
import { minifySync } from 'vite'

const [, , from, to] = process.argv
const names = { function: true, class: true }
for (const file of fs.readdirSync(from).filter((f) => f.endsWith('.js'))) {
  const { code, errors } = minifySync(file, fs.readFileSync(path.join(from, file), 'utf8'), {
    module: false,
    compress: { target: 'es2020', keepNames: names },
    mangle: { toplevel: false, keepNames: names },
    codegen: { removeWhitespace: true, legalComments: 'none' },
  })
  // Ошибка разбора — сборка образа падает, а не отдаёт игре пустой файл
  if (errors.length || !code) throw new Error(`${file}: ${errors.map((e) => e.message).join('; ') || 'пусто'}`)
  fs.writeFileSync(path.join(to, file), code)
  console.log(`${file}: ${fs.statSync(path.join(from, file)).size} → ${Buffer.byteLength(code)}`)
}
