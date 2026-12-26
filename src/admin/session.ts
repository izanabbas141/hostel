import { createContext, useContext, useEffect } from 'react';
import type { Permission } from '../../shared/permissions.ts';
import { getSession, type SessionInfo } from '../shared/api.ts';

export const SessionContext = createContext<{ session: SessionInfo; refresh: () => Promise<void> } | null>(null);
export function useSession() {
  const { session, refresh } = useContext(SessionContext)!;
  return { user: session.user!, can: (p: Permission) => session.permissions.includes(p), refresh };
}

/** Signs out after the idle time. While someone is typing, it tells the server they are still here. */
export function useIdle(minutes: number | undefined, signOut: () => void) {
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
