import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './admin.css';
import { AdminApp } from './AdminApp.tsx';

createRoot(document.getElementById('root')!).render(<BrowserRouter basename="/admin"><AdminApp /></BrowserRouter>);
