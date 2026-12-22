import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { NAME } from './config.js';
import './index.css';
document.title = NAME;
createRoot(document.getElementById('root')).render(<App />);
