// После vite build: рядом с кодом и стилями сборки — готовые .br и .gz (раздаёт api/src/utils/siteFiles.js). Только встроенный zlib
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const dir = path.join(process.argv[2] || 'dist', 'assets')
let raw = 0, br = 0, gz = 0
for (const name of fs.readdirSync(dir).filter((f) => /\.(js|css)$/.test(f))) {
  const body = fs.readFileSync(path.join(dir, name))
  if (body.length < 1024) continue
  const b = zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length } })
  const g = zlib.gzipSync(body, { level: 9 })
  fs.writeFileSync(path.join(dir, `${name}.br`), b)
  fs.writeFileSync(path.join(dir, `${name}.gz`), g)
  raw += body.length; br += b.length; gz += g.length
}
console.log(`сжато заранее: ${(raw / 1024).toFixed(0)} КБ → br ${(br / 1024).toFixed(0)}, gzip ${(gz / 1024).toFixed(0)}`)
