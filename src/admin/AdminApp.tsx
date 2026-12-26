import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { matchPath, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import type { Permission } from '../../shared/permissions.ts';
import { api, getSession, type SessionInfo } from '../shared/api.ts';
import { useSite } from '../shared/site.ts';
import { Frame, SignIn } from './SignIn.tsx';
import { Problem, ROLE_NAMES } from './ui.tsx';
import { Account } from './pages/Account.tsx';
import { Activity, Backups, People, Settings } from './pages/Owner.tsx';
import { Home } from './pages/Home.tsx';
import { Approvals, Dues, InvoicePage, Invoices, NewInvoices, NewPayment, Payments } from './pages/Billing.tsx';
import { Accounts, Budgets, ExpensePage, Expenses, MonthClose, NewExpense, Recurring, Reports, Staff } from './pages/Money.tsx';
import { Print } from './pages/Print.tsx';
import { Bookings, Inquiries, Residents, Rooms } from './pages/Records.tsx';
import { ResidentPage, Settle } from './pages/Resident.tsx';

const SessionContext = createContext<{ session: SessionInfo; refresh: () => Promise<void> } | null>(null);
export function useSession() {
  const { session, refresh } = useContext(SessionContext)!;
  return { user: session.user!, can: (p: Permission) => session.permissions.includes(p), refresh };
}

const PAGES: { path: string; name: string; needs: Permission; page: () => React.JSX.Element; hidden?: true }[] = [
  { path: '/', name: 'Home', needs: 'dashboard.read', page: Home },
  { path: '/residents', name: 'Residents', needs: 'students.read', page: Residents },
  { path: '/rooms', name: 'Rooms and flats', needs: 'units.read', page: Rooms },
  { path: '/bookings', name: 'Bookings', needs: 'bookings.read', page: Bookings },
  { path: '/invoices', name: 'Invoices', needs: 'fees.read', page: Invoices },
  { path: '/payments', name: 'Payments', needs: 'fees.read', page: Payments },
  { path: '/dues', name: 'Dues', needs: 'dues.read', page: Dues },
  { path: '/approvals', name: 'Approvals', needs: 'approvals.request', page: Approvals },
  { path: '/expenses', name: 'Expenses', needs: 'expenses.request', page: Expenses },
  { path: '/budgets', name: 'Budgets', needs: 'budgets.read', page: Budgets },
  { path: '/accounts', name: 'Cash and accounts', needs: 'accounts.read', page: Accounts },
  { path: '/staff', name: 'Staff salaries', needs: 'salaries.read', page: Staff },
  { path: '/reports', name: 'Reports', needs: 'budgets.read', page: Reports },
  { path: '/inquiries', name: 'Inquiries', needs: 'inquiries.read', page: Inquiries },
  { path: '/users', name: 'Users', needs: 'users.manage', page: People },
  { path: '/activity', name: 'Audit log', needs: 'audit.read', page: Activity },
  { path: '/backups', name: 'Backups', needs: 'backups.manage', page: Backups },
  { path: '/settings', name: 'Settings', needs: 'settings.manage', page: Settings },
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

/** Signs out after the idle time. While someone is typing, it tells the server they are still here. */
function useIdle(minutes: number | undefined, signOut: () => void) {
  useEffect(() => {
    if (!minutes) return;
    let input = Date.now(), ping = Date.now();
    const seen = () => { input = Date.now(); };
    for (const e of ['pointerdown', 'keydown'] as const) addEventListener(e, seen, { passive: true });
    const timer = setInterval(() => {
      if (Date.now() - input > minutes * 60_000) signOut();
      else if (input > ping && Date.now() - ping > 120_000) { ping = Date.now(); void getSession().catch(() => {}); }
    }, 15_000);
    return () => { clearInterval(timer); for (const e of ['pointerdown', 'keydown'] as const) removeEventListener(e, seen); };
  }, [minutes, signOut]);
}

export function AdminApp() {
  const [menu, setMenu] = useState(false), [session, setSession] = useState<SessionInfo | null>(null), [error, setError] = useState(''), [message, setMessage] = useState('');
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
  if (session.user!.role === 'resident') return <Frame title="Resident portal"><p>The resident portal is not open yet.</p><button type="button" onClick={() => void signOut()}>Sign out</button></Frame>;

  const daily = pages.filter((p) => !p.hidden && !['/users', '/activity', '/backups', '/settings'].includes(p.path)), control = pages.filter((p) => !p.hidden && !daily.includes(p));
  const link = (p: { path: string; name: string }) => <NavLink key={p.path} to={p.path} end={p.path === '/'}>{p.name}</NavLink>;
  const fees = session.permissions.includes('fees.read');
  if (pathname.startsWith('/print/') && fees) return <SessionContext.Provider value={{ session, refresh }}><Routes><Route path="/print/:type/:id" element={<Print />} /></Routes></SessionContext.Provider>;
  return <SessionContext.Provider value={{ session, refresh }}>
    <a className="skip" href="#content">Skip to content</a>
    <div className="shell">
      <aside className={menu ? 'open' : undefined}>
        <p className="brand">{site.shortName}</p>
        <button type="button" className="menu-button" aria-expanded={menu} aria-controls="menu" onClick={() => setMenu(!menu)}>Menu</button>
        <nav id="menu" aria-label="Dashboard">{daily.map(link)}{control.length > 0 && <div className="nav-group">{control.map(link)}</div>}</nav>
        <div className="aside-foot"><NavLink to="/account">{session.user!.displayName || session.user!.username}<small>{ROLE_NAMES[session.user!.role]}</small></NavLink>
          <a href="/">View website</a><button type="button" onClick={() => void signOut()}>Sign out</button></div>
      </aside>
      <main id="content" ref={main} tabIndex={-1}><Routes>
        {pages.map((p) => <Route key={p.path} path={p.path} element={<p.page key={pathname} />} />)}
        <Route path="/account" element={<Account />} />
        <Route path="*" element={<><h1>Page not found</h1><p>This page does not exist, or your role cannot open it.</p></>} />
      </Routes></main>
    </div>
  </SessionContext.Provider>;
}
