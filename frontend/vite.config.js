import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Язык и первые ответы сервера страница просит сразу, пока едет и разбирается код: раньше они ждали его по цепочке — код, потом
// «кто вошёл», потом «настроена ли», потом игры, и каждый шаг стоил ещё одного обращения к серверу. Ответы забирает early.js.
// Выбор языка — тот же, что в locales/index.js (savedLang). Тело ответа читаем сразу: у «кто вошёл» срок 8 с, как в me.js, и на
// медленной сети он вышел бы раньше, чем приедет код, — непрочитанный ответ браузер тогда выбрасывает
const earlyRequests = () => ({
  name: 'mimikin-early',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(_html, { bundle }) {
      const langs = {};
      for (const chunk of Object.values(bundle)) { const m = /\/locales\/(ru|en|de)\.js$/.exec(chunk.facadeModuleId || ''); if (m) langs[m[1]] = `/${chunk.fileName}`; }
      const code = `(()=>{const L=${JSON.stringify(langs)};let s;try{s=localStorage.getItem('rpg_lang')}catch{}`
        + `if(!L[s])s=(navigator.languages?.length?navigator.languages:[navigator.language]).map((x)=>String(x).toLowerCase().split('-')[0]).find((x)=>L[x])||'en';`
        + `const l=document.createElement('link');l.rel='modulepreload';l.href=L[s];document.head.append(l);`
        + `const e=window.__early={};for(const u of ['/api/me','/api/setup/status','/api/games','/api/hide-tags']){`
        + `e[u]=fetch(u,u==='/api/me'?{signal:AbortSignal.timeout(8000)}:{}).then(async(r)=>new Response(await r.arrayBuffer(),r));e[u].catch(()=>{})}})()`;
      if (Object.keys(langs).length !== 3) throw new Error('mimikin-early: не нашлись куски языков');
      return [{ tag: 'script', children: code, injectTo: 'head' }];
    },
  },
})

// Всё, что нужно до первой отрисовки, — одним файлом: иначе общие с окнами мелочи расходились по двум десяткам кусков по 1–5 КБ
let start = null
const startup = (ctx) => {
  if (start) return start;
  start = new Set();
  const entry = path.resolve(import.meta.dirname, 'src/main.jsx');
  const go = (id) => { if (start.has(id)) return; start.add(id); for (const dep of ctx.getModuleInfo(id)?.importedIds || []) if (!dep.endsWith('.css')) go(dep); };
  go(entry);
  start.delete(entry);
  return start;
}

export default defineConfig({
  plugins: [react(), earlyRequests()],
  build: {
    rolldownOptions: {
      output: {
        // React и socket.io — своим файлом: код библиотеки меняется с каждой выкладкой, а они — раз в месяцы, и браузер не качает их заново
        codeSplitting: { groups: [
          { name: 'vendor', test: /node_modules[\\/](react|react-dom|scheduler|socket\.io|engine\.io|@socket\.io)/, priority: 2 },
          { name: (id, ctx) => (startup(ctx).has(id) ? 'app' : null), priority: 1 },
        ] },
      },
    },
  },
  server: {
    host: true,
    port: 5173,
    allowedHosts: ['docker', '.ts.net', 'localhost'],
    watch: {
      // КРИТИЧЕСКИ ВАЖНО: Заставит Vite проверять файлы каждую секунду, 
      // что обязательно при работе через сетевой диск Y:
      usePolling: true, 
      interval: 500,
      ignored: [
        '**/games/**', 
        '**/_tmp_uploads/**', 
        '**/.audio-cache/**',
        '**/_saves/**'
      ]
    },
    proxy: {
      '/api': {
        target: 'http://rpg-library:3000', 
        changeOrigin: true,
      },
      // Шрифт перевода (api/public/fonts) — для предпросмотра на экране «Картинки»
      '/fonts': {
        target: 'http://rpg-library:3000',
        changeOrigin: true,
      },
      '/socket.io': {
        target: 'http://rpg-library:3000',
        ws: true, 
      },
      '/media': {
        target: 'http://rpg-library:3000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/media/, '') 
      }
    }
  }
})
