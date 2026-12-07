import { createRoot } from 'react-dom/client';
import { startApp } from './startApp';
import './index.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root element not found');
}

void startApp(createRoot(container), () => import('./AppRoot'));
