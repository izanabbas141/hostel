import compress from '@fastify/compress';
import cookie from '@fastify/cookie';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply } from 'fastify';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { fillBrand } from '../shared/brand.ts';
import { can, PERMISSIONS, type Permission } from '../shared/permissions.ts';
import type { Config } from './config.ts';
import type { Db } from './db/connection.ts';
import { sameText } from './lib/crypto.ts';
import { AppError, fail } from './lib/errors.ts';
import { getBrand } from './lib/settings.ts';
import { authRoutes, visitorCsrf } from './modules/auth/routes.ts';
import { findSession, type Session, type User } from './modules/auth/sessions.ts';
import { auditRoutes } from './modules/audit.ts';
import { backupRoutes } from './modules/backups.ts';
import { bookingRoutes } from './modules/bookings.ts';
import { dashboardRoutes } from './modules/dashboard.ts';
import { approvalRoutes } from './modules/billing/approvals.ts';
import { dueRoutes } from './modules/billing/dues.ts';
import { invoiceRoutes } from './modules/billing/invoices.ts';
import { paymentRoutes } from './modules/billing/payments.ts';
import { planRoutes } from './modules/billing/plans.ts';
import { inquiryRoutes } from './modules/inquiries.ts';
import { accountRoutes } from './modules/money/accounts.ts';
import { budgetRoutes } from './modules/money/budgets.ts';
import { expenseRoutes } from './modules/money/expenses.ts';
import { reportRoutes } from './modules/money/reports.ts';
import { salaryRoutes } from './modules/money/salaries.ts';
import { complaintRoutes } from './modules/operations/complaints.ts';
import { messRoutes } from './modules/operations/mess.ts';
import { noticeRoutes } from './modules/operations/notices.ts';
import { registerRoutes } from './modules/operations/register.ts';
import { portalRoutes } from './modules/portal.ts';
import { profileRoutes } from './modules/profiles.ts';
import { proofRoutes } from './modules/billing/proofs.ts';
import { assistantRoutes } from './modules/assistant.ts';
import { searchRoutes } from './modules/search.ts';
import { publicSite, websiteRoutes } from './modules/website.ts';
import { uploadRoutes } from './modules/uploads.ts';
import { residentRoutes } from './modules/residents.ts';
import { settingsRoutes } from './modules/settings.ts';
import { unitRoutes } from './modules/units.ts';
import { userRoutes } from './modules/users.ts';

export interface AppContext { db: Db; config: Config }
export type Module = (app: FastifyInstance, ctx: AppContext) => void;

/**
 * public: anyone. partial: signed in, even if a code or new password is still needed.
 * full: any finished sign-in. Anything else is a permission from the table in shared/permissions.ts.
 */
type Access = 'public' | 'partial' | 'full' | Permission;
declare module 'fastify' {
  interface FastifyContextConfig { access?: Access }
  interface FastifyRequest { user: User | null; session: Session | null }
}

const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "connect-src 'self'",
  "img-src 'self' data:",
  'frame-src https://www.google.com', "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'", "object-src 'none'",
];

/** Puts the website's content into the page, so it is on screen without waiting for another request. */
function fillPage(html: string, site: ReturnType<typeof publicSite>) {
  // The large first photo is asked for with the page, not after the script has run.
  const p = site.photos.find((x) => (x as { hero?: number }).hero) as { id: number; widths: number[] } | undefined;
  const early = p ? `<link rel="preload" as="image" type="image/avif" fetchpriority="high" imagesizes="100vw" imagesrcset="${p.widths.map((w) => `/api/photos/${p.id}/${w}.avif ${w}w`).join(', ')}">` : '';
  return html.replace('</head>', () => `${early}</head>`).replace('%SITE%', () => JSON.stringify(site).replaceAll('<', '\\u003c'));
}

export async function buildApp(ctx: AppContext) {
  const { db, config } = ctx;
  const app = Fastify({
    trustProxy: config.trustProxy, bodyLimit: 20_000, logger: { level: process.env.LOG_LEVEL || 'error' },
    frameworkErrors: (error, _req, reply) => { void (reply as FastifyReply).code(error.statusCode ?? 400).send({ error: 'Bad request', code: 'invalid' }); },
  });
  app.removeContentTypeParser('text/plain');
  app.decorateRequest('user', null);
  app.decorateRequest('session', null);

  // An API route without a declared access level stops the server from starting.
  const routes: { method: string; url: string; access: Access }[] = [];
  app.addHook('onRoute', (route) => {
    if (!route.url.startsWith('/api/')) return;
    const access = route.config?.access;
    if (!access || !(['public', 'partial', 'full'].includes(access) || PERMISSIONS.includes(access as Permission)))
      throw new Error(`${route.method} ${route.url} has no access level.`);
    for (const method of [route.method].flat()) if (method !== 'HEAD') routes.push({ method, url: route.url, access });
  });
  app.decorate('apiRoutes', routes);

  await app.register(cookie);
  await app.register(compress, { threshold: 1024 });

  app.addHook('onRequest', async (req, reply) => {
    const isApi = req.url.startsWith('/api/'), https = req.protocol === 'https' || Boolean(config.publicOrigin?.startsWith('https:'));
    reply.headers({
      'Content-Security-Policy': isApi ? "default-src 'none'; frame-ancestors 'none'" : [...CSP, ...(https ? ['upgrade-insecure-requests'] : [])].join('; '),
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin', 'Cross-Origin-Opener-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
      ...(https ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
      ...(isApi ? { 'Cache-Control': 'no-store' } : {}),
    });
    if (!isApi || req.is404) return;

    const found = findSession(db, req.cookies.session);
    req.session = found?.session ?? null;
    req.user = found?.user ?? null;

    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      let host: string | null = null;
      try { host = new URL(req.headers.origin ?? '').host; } catch { /* missing or malformed */ }
      if (!host || (host !== req.host && req.headers.origin !== config.publicOrigin)) fail('Origin not allowed', 403, 'origin');
    }
    // Unknown /api addresses fall through to the website's file route, which has no access level.
    const access = req.routeOptions.config.access ?? fail('Not found', 404, 'not_found');
    if (access !== 'public') {
      if (!req.user) fail('Please sign in.', 401, 'signed_out');
      if (access !== 'partial') {
        if (req.session!.stage !== 'full') fail('Finish signing in first.', 403, 'stage');
        if (access !== 'full' && !can(req.user!.role, access)) fail('Your role does not allow this.', 403, 'forbidden');
      }
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const expected = req.session?.csrf ?? (req.cookies.visitor ? visitorCsrf(ctx, req.cookies.visitor) : null);
      const sent = req.headers['x-csrf-token'];
      if (!expected || typeof sent !== 'string' || !sameText(sent, expected)) fail('This page is out of date. Please try again.', 403, 'csrf');
    }
  });

  app.setErrorHandler((error: FastifyError | Error, req, reply) => {
    if (error instanceof AppError)
      return reply.code(error.status).send({ error: error.message, code: error.code, ...(error.fields ? { fields: error.fields } : {}) });
    if (error.message.includes('UNIQUE constraint')) return reply.code(409).send({ error: 'This record already exists.', code: 'duplicate' });
    if (error.message.includes('FOREIGN KEY constraint'))
      return reply.code(409).send({ error: 'This record is used by history, or the selected record does not exist.', code: 'in_use' });
    // Messages from the database's own rules, such as "Payments cannot be changed", are written for people.
    if ('errcode' in error && error.errcode === 1811) return reply.code(409).send({ error: error.message, code: 'rule' });
    const status = 'statusCode' in error ? error.statusCode ?? 500 : 500;
    if (status < 500) {
      const message = { 413: 'Request too large', 415: 'JSON required' }[status] ?? 'Bad request';
      return reply.code(status).send({ error: message, code: 'invalid' });
    }
    req.log.error({ err: error, method: req.method, route: req.routeOptions.url }, 'Request failed');
    return reply.code(500).send({ error: 'Something went wrong on the server. Please try again.', code: 'server' });
  });

  for (const register of [authRoutes, dashboardRoutes, unitRoutes, residentRoutes, bookingRoutes, planRoutes, invoiceRoutes, paymentRoutes,
    approvalRoutes, dueRoutes, expenseRoutes, salaryRoutes, accountRoutes, budgetRoutes, reportRoutes, inquiryRoutes, profileRoutes, uploadRoutes, complaintRoutes, registerRoutes, messRoutes, noticeRoutes, proofRoutes, portalRoutes, websiteRoutes, searchRoutes, assistantRoutes,
    userRoutes, settingsRoutes, auditRoutes, backupRoutes]) register(app, ctx);

  // The built website. Hashed files are cached for a year; the page itself is always checked.
  // The website and the signed-in pages are separate, so visitors never download the dashboard.
  const index = resolve(config.distDir, 'index.html'), signedIn = resolve(config.distDir, 'app.html');
  const MIME: Record<string, string> = {
    '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.webp': 'image/webp', '.avif': 'image/avif',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json; charset=utf-8',
    '.onnx': 'application/octet-stream', '.wasm': 'application/wasm', '.ico': 'image/x-icon',
  };
  if (existsSync(config.distDir) && !process.env.VERCEL) {
    const { default: staticFiles } = await import('@fastify/static');
    await app.register(staticFiles, {
      root: config.distDir, wildcard: true, index: false,
      setHeaders: (res, path) => { res.header('Cache-Control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache'); },
    });
  }
  app.setNotFoundHandler((req, reply) => {
    const path = req.url.split('?')[0]!;
    if (path.startsWith('/api/') || path === '/api') return reply.code(404).send({ error: 'Not found', code: 'not_found' });
    if (process.env.VERCEL && ['GET', 'HEAD'].includes(req.method) && !['/index.html', '/app.html', '/'].includes(path)) {
      const file = resolve(config.distDir, path.replace(/^\/+/, ''));
      if (file.startsWith(config.distDir + sep) && existsSync(file) && statSync(file).isFile()) {
        const mime = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
        return reply.header('Cache-Control', /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache').type(mime).send(readFileSync(file));
      }
    }
    if (!['GET', 'HEAD'].includes(req.method) || (extname(path) && !['/index.html', '/app.html'].includes(path))) return reply.code(404).type('text/plain').send('Not found');
    return page(reply, /^\/(admin|portal)(\/|$)/.test(path) || path === '/app.html');
  });
  const page = (reply: FastifyReply, app = false) => {
    if (!existsSync(index)) return reply.code(404).type('text/plain').send('Run npm run build first, or use npm run dev.');
    const html = fillBrand(readFileSync(app ? signedIn : index, 'utf8'), getBrand(db));
    return reply.header('Cache-Control', 'no-cache').type('text/html; charset=utf-8').send(app ? html : fillPage(html, publicSite(db)));
  };
  for (const url of ['/', '/index.html']) app.get(url, (_req, reply) => page(reply));
  return app;
}
declare module 'fastify' {
  interface FastifyInstance { apiRoutes: { method: string; url: string; access: Access }[] }
}
