import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import PracticeApp from './PracticeApp';
import '../styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PracticeApp />
  </StrictMode>,
);

// Offline support: the planner's service worker (one level up) covers this app too.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL });
  });
}
