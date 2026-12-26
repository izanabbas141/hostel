import { createContext, useCallback, useContext, useEffect, useState } from 'react';

export type Lang = 'en' | 'ur';
export type Translate = (text: string, values?: Record<string, string | number>) => string;
const fill = (text: string, values: Record<string, string | number> = {}) => text.replace(/\{(\w+)\}/g, (all, k: string) => String(values[k] ?? all));

/** The English text is the key, so a missing translation shows English, never an empty label. */
export const LangContext = createContext<{ lang: Lang; t: Translate; setLang: (l: Lang) => void }>({ lang: 'en', t: fill, setLang: () => {} });
export const useLang = () => useContext(LangContext);

/** Keeps the choice on this device and sets the page's language and direction. */
export function useLangState(urdu: Record<string, string>) {
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem('lang') === 'ur' ? 'ur' : 'en'));
  useEffect(() => { localStorage.setItem('lang', lang); document.documentElement.lang = lang; document.documentElement.dir = lang === 'ur' ? 'rtl' : 'ltr'; }, [lang]);
  const t = useCallback<Translate>((text, values) => fill((lang === 'ur' && urdu[text]) || text, values), [lang, urdu]);
  return { lang, t, setLang };
}
