import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/index.css'
import App from './App.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import { loadLocale, savedLang } from './locales'
import { loadMe } from './me'
import { watchImages } from './imgFade'
import { watchBlur } from './blurBake'
import { watchChunkErrors } from './chunkReload'

// Картинки проявляются по событию load (imgFade.js); слушатель — до первой отрисовки
watchImages()
// Размытие под H и «размывать» — испечённой копией вместо CSS filter (blurBake.js); тоже до первой отрисовки
watchBlur()
// Старый кусок сборки после выкладки — один тихий перезагруз (chunkReload.js)
watchChunkErrors()

// Тексты выбранного языка и ответ «кто вошёл» — до первой отрисовки: без первых App нечего показать, а без вторых человек
// на миг увидел бы кнопки владельца
Promise.all([loadLocale(savedLang()), loadMe()]).then(() => {
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  )
})
