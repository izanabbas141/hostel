import { useEffect, useState } from 'react';
import { DEFAULT_BRAND } from '../../shared/brand.ts';
import { api } from './api.ts';

const meta = (selector: string) => document.querySelector<HTMLMetaElement>(selector)?.content;
export interface Site {
  name: string; shortName: string;
  phone: string | null; whatsapp: string | null; email: string | null; address: string | null; mapsUrl: string | null; assistant: boolean;
}
/** The server writes the name into the page, so it is right from the first paint. */
const initial = (): Site => ({
  name: meta('meta[property="og:site_name"]') ?? DEFAULT_BRAND.name, shortName: meta('meta[name="application-name"]') ?? DEFAULT_BRAND.shortName,
  phone: null, whatsapp: null, email: null, address: null, mapsUrl: null, assistant: false,
});
export function useSite() {
  const [site, setSite] = useState(initial);
  useEffect(() => {
    api<Record<string, any>>('/site').then((s) => setSite({
      name: s['brand.name'], shortName: s['brand.short_name'], phone: s['contact.phone'] ?? null, whatsapp: s['contact.whatsapp'] ?? null,
      email: s['contact.email'] ?? null, address: s['contact.address'] ?? null, mapsUrl: s['contact.maps_url'] ?? null, assistant: s['assistant.enabled'] === true,
    })).catch(() => { /* the page still works with the built-in name */ });
  }, []);
  return site;
}
