import './shared/tokens.css';
import { applyTheme } from './shared/theme.ts';

applyTheme();
// Staff download only the dashboard, and residents only the portal. Visitors have their own page, index.html.
if (/^\/portal(\/|$)/.test(location.pathname)) void import('./portal/index.tsx');
else void import('./admin/index.tsx');
