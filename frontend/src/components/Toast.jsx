// action — кнопка в тосте, например «Отменить» после удаления: { label, onClick }
import { useLayoutEffect, useRef } from 'react';
import { useToast } from './toastStore';

const Toast = () => {
  const { message, type, visible, action } = useToast();
  const ref = useRef(null);
  // Показан при открытом меню «⋯» — на телефоне сверху (controls.css) и там же до конца: закрыли меню — сообщение не прыгает вниз
  useLayoutEffect(() => {
    if (visible) ref.current.toggleAttribute('data-up', !!document.querySelector('.modal-more-list:not(.leaving)'));
  }, [visible, message]);
  return (
    <div ref={ref} className={`toast ${type} ${visible ? 'show' : ''}${action ? ' has-action' : ''}`} role="status" aria-live="polite">
      <span>{message}</span>
      {action && (
        <button type="button" className="toast-action" tabIndex={visible ? 0 : -1} onClick={action.onClick}>{action.label}</button>
      )}
    </div>
  );
};

export default Toast;
