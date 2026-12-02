import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import './styles.css';

createRoot(document.getElementById('root')!).render(<App />);

// 스모크 테스트용 훅
import { useStore } from './state/projectStore';
import { buildScheme } from './data/schemePresets';
import { PRESETS } from './sources/parametric/presets';
(window as any).__store = useStore;
(window as any).__scheme = buildScheme;
(window as any).__presets = PRESETS;
import { regionState } from './state/regions';
(window as any).__regions = regionState;
import * as autoDetect from './sources/region/autoDetect';
(window as any).__auto = autoDetect;
