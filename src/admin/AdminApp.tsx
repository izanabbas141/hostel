import { useCallback, useEffect, useRef, useState } from 'react';
import { matchPath, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import type { Permission } from '../../shared/permissions.ts';
import { api, getSession, type SessionInfo } from '../shared/api.ts';
import { AssistantButton } from '../shared/AssistantButton.tsx';
import { useSite } from '../shared/site.ts';
import { SessionContext, useIdle } from './session.ts';
import { Frame, SignIn } from './SignIn.tsx';
import { SearchBox } from './Search.tsx';
import { Problem, ROLE_NAMES } from './ui.tsx';
import { Account } from './pages/Account.tsx';
import { Activity, Backups, People, Settings } from './pages/Owner.tsx';
import { Home } from './pages/Home.tsx';
import { Approvals, Dues, InvoicePage, Invoices, NewInvoices, NewPayment, Payments } from './pages/Billing.tsx';
import { Accounts, Budgets, ExpensePage, Expenses, MonthClose, NewExpense, Recurring, Reports, Staff } from './pages/Money.tsx';
import { AssistantReview } from './pages/Assistant.tsx';
import { BedMap } from './pages/Beds.tsx';
import { ComplaintPage, Complaints, Mess, Notices, Register } from './pages/Operations.tsx';
import { CheckOut } from './pages/Profile.tsx';
import { Proofs } from './pages/Proofs.tsx';
import { Print } from './pages/Print.tsx';
import { Bookings, Inquiries, Residents, Rooms } from './pages/Records.tsx';
import { Website } from './pages/Website.tsx';
import { ResidentPage, Settle } from './pages/Resident.tsx';

const PAGES: { path: string; name: string; needs: Permission; page: () => React.JSX.Element; hidden?: true; group?: string }[] = [
  { path: '/', name: 'Home', needs: 'dashboard.read', page: Home },
  { path: '/residents', name: 'Residents', needs: 'students.read', page: Residents, group: 'Residents and rooms' },
  { path: '/beds', name: 'Bed map', needs: 'units.read', page: BedMap, group: 'Residents and rooms' },
  { path: '/rooms', name: 'Rooms and flats', needs: 'units.read', page: Rooms, group: 'Residents and rooms' },
  { path: '/bookings', name: 'Bookings', needs: 'bookings.read', page: Bookings, group: 'Residents and rooms' },
  { path: '/inquiries', name: 'Inquiries', needs: 'inquiries.read', page: Inquiries, group: 'Residents and rooms' },
  { path: '/complaints', name: 'Complaints', needs: 'complaints.manage', page: Complaints, group: 'Daily work' },
  { path: '/register', name: 'Daily register', needs: 'register.manage', page: Register, group: 'Daily work' },
  { path: '/mess', name: 'Mess', needs: 'mess.manage', page: Mess, group: 'Daily work' },
  { path: '/notices', name: 'Notices', needs: 'notices.manage', page: Notices, group: 'Daily work' },
  { path: '/invoices', name: 'Invoices', needs: 'fees.read', page: Invoices, group: 'Fees' },
  { path: '/payments', name: 'Payments', needs: 'fees.read', page: Payments, group: 'Fees' },
  { path: '/payment-proofs', name: 'Payment proofs', needs: 'fees.read', page: Proofs, group: 'Fees' },
  { path: '/dues', name: 'Dues', needs: 'dues.read', page: Dues, group: 'Fees' },
  { path: '/approvals', name: 'Approvals', needs: 'approvals.request', page: Approvals, group: 'Fees' },
  { path: '/expenses', name: 'Expenses', needs: 'expenses.request', page: Expenses, group: 'Money' },
  { path: '/budgets', name: 'Budgets', needs: 'budgets.read', page: Budgets, group: 'Money' },
  { path: '/accounts', name: 'Cash and accounts', needs: 'accounts.read', page: Accounts, group: 'Money' },
  { path: '/staff', name: 'Staff', needs: 'salaries.read', page: Staff, group: 'Money' },
  { path: '/reports', name: 'Reports', needs: 'budgets.read', page: Reports, group: 'Money' },
  { path: '/website', name: 'Website', needs: 'settings.manage', page: Website, group: 'Owner' },
  { path: '/assistant', name: 'Assistant', needs: 'settings.manage', page: AssistantReview, group: 'Owner' },
  { path: '/users', name: 'Users', needs: 'users.manage', page: People, group: 'Owner' },
  { path: '/activity', name: 'Audit log', needs: 'audit.read', page: Activity, group: 'Owner' },
  { path: '/backups', name: 'Backups', needs: 'backups.manage', page: Backups, group: 'Owner' },
  { path: '/settings', name: 'Settings', needs: 'settings.manage', page: Settings, group: 'Owner' },
  { path: '/complaints/:id', name: 'Complaint', needs: 'complaints.manage', page: ComplaintPage, hidden: true },
  { path: '/residents/:id/checkout', name: 'Check-out', needs: 'students.read', page: CheckOut, hidden: true },
  { path: '/residents/:id', name: 'Resident', needs: 'students.read', page: ResidentPage, hidden: true },
  { path: '/residents/:id/settle', name: 'Check-out settlement', needs: 'fees.write', page: Settle, hidden: true },
  { path: '/invoices/new', name: 'Create monthly invoices', needs: 'fees.write', page: NewInvoices, hidden: true },
  { path: '/invoices/:id', name: 'Invoice', needs: 'fees.read', page: InvoicePage, hidden: true },
  { path: '/expenses/new', name: 'Add expense', needs: 'expenses.request', page: NewExpense, hidden: true },
  { path: '/expenses/monthly', name: 'Monthly bills', needs: 'expenses.read', page: Recurring, hidden: true },
  { path: '/expenses/:id', name: 'Expense', needs: 'expenses.request', page: ExpensePage, hidden: true },
  { path: '/accounts/close', name: 'Close a month', needs: 'budgets.read', page: MonthClose, hidden: true },
  { path: '/payments/new', name: 'Record payment', needs: 'fees.write', page: NewPayment, hidden: true },
];

export function AdminApp() {
  const [menu, setMenu] = useState(false), [session, setSession] = useState<SessionInfo | null>(null), [error, setError] = useState(''), [message, setMessage] = useState(''), [finding, setFinding] = useState(false);
  const site = useSite(), { pathname } = useLocation(), navigate = useNavigate(), main = useRef<HTMLElement>(null);
  const refresh = useCallback(async () => {
    try { setSession(await getSession()); setError(''); setMessage(''); } catch (e) { setError((e as Error).message); }
  }, []);
  const signOut = useCallback(async (why = '') => {
    await api('/logout', 'POST').catch(() => {});
    await refresh();
    setMessage(why);
    navigate('/'); // the next person starts on their own home page
  }, [refresh, navigate]);
  const idleOut = useCallback(() => void signOut('You were signed out because the dashboard was not used for a while.'), [signOut]);
  useEffect(() => {
    void refresh();
    const out = () => void refresh().then(() => setMessage('Your session ended. Please sign in again.'));
    addEventListener('signed-out', out);
    return () => removeEventListener('signed-out', out);
  }, [refresh]);
  const full = session?.stage === 'full';
  useEffect(() => setMenu(false), [pathname]);
  const staff = full && session.user!.role !== 'resident' && !pathname.startsWith('/print/');
  useEffect(() => {
    if (!staff) { setFinding(false); return; }
    // Not over an open form, which may hold unsaved work.
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!document.querySelector('dialog[open]')) setFinding(true); } };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [staff]);
  useIdle(full ? session.idleMinutes : undefined, idleOut);

  const pages = full ? PAGES.filter((p) => session.permissions.includes(p.needs)) : [];
  const title = pathname === '/account' ? 'My account' : PAGES.find((p) => p.path === pathname)?.name ?? PAGES.find((p) => matchPath(p.path, pathname))?.name ?? 'Dashboard';
  useEffect(() => {
    if (!full) return;
    document.title = `${title} · ${site.name}`;
    main.current?.scrollTo?.(0, 0); window.scrollTo(0, 0);
  }, [full, title, site.name]);

  if (!session) return <Frame title="Sign in">{error ? <Problem retry={() => void refresh()}>{error}</Problem> : <p>Loading…</p>}</Frame>;
  if (!full) return <SignIn session={session} message={message} refresh={refresh} />;
  if (session.user!.role === 'resident') { location.replace('/portal'); return <Frame title="Resident portal"><p>Opening your portal…</p></Frame>; }

  const shown = pages.filter((p) => !p.hidden), groups = [...new Set(shown.map((p) => p.group))];
  const link = (p: { path: string; name: string }) => <NavLink key={p.path} to={p.path} end={p.path === '/'}>{p.name}</NavLink>;
  const fees = session.permissions.includes('fees.read');
  if (pathname.startsWith('/print/') && fees) return <SessionContext.Provider value={{ session, refresh }}><Routes><Route path="/print/:type/:id" element={<Print />} /></Routes></SessionContext.Provider>;
  return <SessionContext.Provider value={{ session, refresh }}>
    <a className="skip" href="#content">Skip to content</a>
    <div className="shell">
      <aside className={menu ? 'open' : undefined}>
        <p className="brand">{site.shortName}</p>
        <button type="button" className="find-button" onClick={() => setFinding(true)}>Search <kbd>Ctrl K</kbd></button>
        {site.assistant && <AssistantButton who="staff" label={<span>Ask<span className="wide-only"> the assistant</span></span>} className="find-button" go={navigate} />}
        <button type="button" className="menu-button" aria-expanded={menu} aria-controls="menu" onClick={() => setMenu(!menu)}>Menu</button>
        <nav id="menu" aria-label="Dashboard">{groups.map((g) => (g ? <div key={g} className="nav-group" role="group" aria-label={g}><p aria-hidden="true">{g}</p>{shown.filter((p) => p.group === g).map(link)}</div> : shown.filter((p) => !p.group).map(link)))}</nav>
        <div className="aside-foot"><NavLink to="/account">{session.user!.displayName || session.user!.username}<small>{ROLE_NAMES[session.user!.role]}</small></NavLink>
          <a href="/">View website</a><button type="button" onClick={() => void signOut()}>Sign out</button></div>
      </aside>
      <main id="content" ref={main} tabIndex={-1}><Routes>
        {pages.map((p) => <Route key={p.path} path={p.path} element={<p.page key={pathname} />} />)}
        <Route path="/account" element={<Account />} />
        <Route path="*" element={<><h1>Page not found</h1><p>This page does not exist, or your role cannot open it.</p></>} />
      </Routes></main>
    </div>
    {finding && <SearchBox onClose={() => setFinding(false)} />}
  </SessionContext.Provider>;
}
