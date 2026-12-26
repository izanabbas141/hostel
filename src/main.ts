import './shared/tokens.css';

// Visitors never download the dashboard, and staff never download the public site.
if (/^\/admin(\/|$)/.test(location.pathname)) void import('./admin/index.tsx');
else void import('./public/index.tsx');
