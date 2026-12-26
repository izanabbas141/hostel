import './shared/tokens.css';

// Visitors never download the dashboard, staff never download the public site, and residents download only the portal.
if (/^\/admin(\/|$)/.test(location.pathname)) void import('./admin/index.tsx');
else if (/^\/portal(\/|$)/.test(location.pathname)) void import('./portal/index.tsx');
else void import('./public/index.tsx');
