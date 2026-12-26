import { createRoot } from 'react-dom/client';
import '../shared/tokens.css';
import './public.css';
import { api } from '../shared/api.ts';
import { PublicSite, type SiteData } from './PublicSite.tsx';

const root = createRoot(document.getElementById('root')!);
const show = (site: SiteData) => root.render(<PublicSite site={site} />);
// The server writes the content into the page. In development it is fetched instead.
const written = JSON.parse(document.getElementById('site')?.textContent || 'null') as SiteData | null;
if (written) show(written);
else {
  const load = () => { root.render(<p className="wait">Loading…</p>); api<SiteData>('/site').then(show, (e: Error) => root.render(<div className="wait" role="alert"><p>{e.message}</p><button type="button" onClick={load}>Try again</button></div>)); };
  load();
}
