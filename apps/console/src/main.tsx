import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'framer-motion';
import { WorkspaceProvider } from './data/workspace';
import { App } from './App';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <MotionConfig reducedMotion="user">
    <WorkspaceProvider>
      <App />
    </WorkspaceProvider>
  </MotionConfig>,
);
