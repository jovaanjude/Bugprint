import { createRoot } from 'react-dom/client';
import { bugprint } from '@bugprint/sdk';
import { App } from './App';
import './styles.css';

// Initialise before anything else so the first navigation and requests are captured.
bugprint.init({
  appId: 'demo-shop',
  build: import.meta.env.MODE,
  allow: { bodies: ['/api/pay', '/api/price', '/api/cart', '/api/cart/*'], state: ['cart', 'order'] },
});

// No StrictMode: its doubled dev-only effects would add events a production build never produces.
createRoot(document.getElementById('root')!).render(<App />);
