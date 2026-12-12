// The editor in a React app of its own: the app keeps workbooks on the device, opens the file
// a person picks (or a blank document), and downloads what they made. `pnpm dev` here runs it.

import { createRoot } from 'react-dom/client';

import '@usual-office/editor/fonts.css';
import '@usual-office/editor/style.css';

import { App } from './App.tsx';
import './app.css';

const root = document.getElementById('root');
if (!root) throw new Error('The page has no #root.');
createRoot(root).render(<App />);
