import { lazy, Suspense, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Who } from './Assistant.tsx';

/** The chat itself is downloaded only when somebody opens it. */
const Assistant = lazy(() => import('./Assistant.tsx'));
export function AssistantButton({ who, label, lang = 'en', className, go }: { who: Who; label: ReactNode; lang?: 'en' | 'ur'; className?: string; go?: (to: string) => void }) {
  const [open, setOpen] = useState(false), button = useRef<HTMLButtonElement>(null);
  return <><button type="button" ref={button} className={className} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)}>{label}</button>
    {open && createPortal(<Suspense fallback={null}><Assistant who={who} lang={lang} {...(go ? { go } : {})} onClose={() => { setOpen(false); button.current?.focus(); }} /></Suspense>, document.body)}</>;
}
