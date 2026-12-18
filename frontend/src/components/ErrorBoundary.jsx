import { Component } from 'react';
import { locale, savedLang } from '../locales';
import { isChunkError, reloadOnce } from '../chunkReload';

// Единственная на всё приложение (main.jsx). Ошибка при отрисовке — React снимает всё дерево, и без неё человек видит
// пустую чёрную страницу и не знает, что помогает перезагрузка. Тексты — на сохранённом языке: App с его выбором уже снят.
// Саму ошибку пишем в консоль (React делает это сам) — человеку она ничего не скажет
export default class ErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  // Не вышел старый кусок после выкладки — тихо перезагружаем один раз; страница при этом остаётся пустой на долю секунды
  componentDidCatch(error) {
    if (isChunkError(error)) reloadOnce();
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const t = locale(savedLang());
    return (
      <div className="app-crash" role="alert">
        <p>{t.crash_text}</p>
        <button type="button" className="meta-status-btn" onClick={() => window.location.reload()}>{t.crash_reload}</button>
      </div>
    );
  }
}
