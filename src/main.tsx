import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { installChunkReload } from './lib/chunkReload';
import '@fontsource-variable/bricolage-grotesque';
import './styles.css';

// No StrictMode: the AR and room engines are started from taps (browsers only
// allow sound and motion access from a tap), not from effects that StrictMode
// would run twice.
// A tab left open across a deploy reloads once to pick up the new build.
installChunkReload();

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
