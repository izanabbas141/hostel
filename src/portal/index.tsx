import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import '../admin/admin.css';
import './portal.css';
import { Portal } from './Portal.tsx';

createRoot(document.getElementById('root')!).render(<BrowserRouter basename="/portal"><Portal /></BrowserRouter>);
