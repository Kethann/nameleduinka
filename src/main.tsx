import { createRoot } from 'react-dom/client';
import { App } from './App';
import '@fontsource-variable/bricolage-grotesque';
import './styles.css';

// No StrictMode: the AR and room engines are started from taps (browsers only
// allow sound and motion access from a tap), not from effects that StrictMode
// would run twice.
createRoot(document.getElementById('root')!).render(<App />);
