import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'framer-motion';
import './public.css';
import { PublicSite } from './PublicSite.tsx';

createRoot(document.getElementById('root')!).render(<MotionConfig reducedMotion="user"><PublicSite /></MotionConfig>);
