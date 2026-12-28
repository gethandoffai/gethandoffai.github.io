#!/usr/bin/env node
// Checks for the static site (no dependencies, Node stdlib only).
// Run from the repo root: node tests/site-checks.js
// 1. internal links and src paths resolve to files on the static site
// 2. Stripe links match the price rules (the $99 link only on /ig and the email box; $150 trial link on Start buttons)
// 3. behaviour of the inline funnel scripts, run in a sandbox with mocked browser globals
// 4. the lead id (?l=) stays out of the Meta pixel, the Referer and the address bar, and still reaches the backend
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const PAY99 = '00wdR9gRw34U3Td6D52oE0e';
const PAY150 = 'eVqbJ1fNsdJyexRf9B2oE0f';
let failures = 0, passes = 0;
function check(name, ok, detail) {
  if (ok) { passes++; console.log('PASS  ' + name); }
  else { failures++; console.log('FAIL  ' + name + (detail ? '\n      ' + detail : '')); }
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const SCOPE = ['index.html', 'offer/index.html', 'go/index.html', 'stop/index.html', 'ig/index.html',
  'demos/index.html', 'get/index.html', 'welcome/index.html', 'hq/index.html', 'privacy/index.html'];

// Inline script bodies (no src attribute) in a page
function inlineScripts(rel) {
  const out = [];
  const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(read(rel)))) if (!/\ssrc=/.test(m[1] || '')) out.push(m[2]);
  return out;
}

// ---- 1. internal links
function resolveTarget(fromRel, url) {
  let p = url.split('#')[0].split('?')[0];
  if (!p) return null;
  const base = p.startsWith('/') ? ROOT : path.join(ROOT, path.dirname(fromRel));
  let full = path.join(base, p);
  const candidates = p.endsWith('/') ? [path.join(full, 'index.html')] : [full, path.join(full, 'index.html')];
  return candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile()) ? null : candidates[0];
}
for (const rel of SCOPE) {
  const html = read(rel);
  const urls = [];
  const re = /\s(?:href|src)="([^"]+)"/g;
  let m;
  while ((m = re.exec(html))) {
    const u = m[1];
    if (/^(https?:|mailto:|tel:|data:|javascript:|#)/.test(u) || u.includes('${')) continue;
    urls.push(u);
  }
  const broken = urls.map((u) => [u, resolveTarget(rel, u)]).filter((x) => x[1]).map((x) => x[0] + ' -> missing ' + path.relative(ROOT, x[1]));
  check('links resolve: ' + rel, broken.length === 0, broken.join('\n      '));
}

// ---- 2. Stripe link policy
const ho = read('ho.js');
check('ho.js PAY99 is the $99 trial link', ho.includes("HO.PAY99 = 'https://buy.stripe.com/" + PAY99 + "'"));
check('ho.js PAY150 is the $150 trial link', ho.includes("HO.PAY150 = 'https://buy.stripe.com/" + PAY150 + "'"));
const stripeIn = (rel) => (read(rel).match(/buy\.stripe\.com\/[A-Za-z0-9]+/g) || []).map((s) => s.split('/')[1]);
check('/ig uses only the $99 link', stripeIn('ig/index.html').length > 0 && stripeIn('ig/index.html').every((id) => id === PAY99), JSON.stringify(stripeIn('ig/index.html')));
check('home and /get use only the $150 link', ['index.html', 'get/index.html'].every((r) => stripeIn(r).every((id) => id === PAY150)));
check('no other Stripe link in scope', SCOPE.every((r) => stripeIn(r).every((id) => id === PAY99 || id === PAY150)));

// ---- 3. script behaviour in a sandbox
function sandbox(opts) {
  const stored = Object.assign({}, opts.storage || {});
  const replaced = [];
  const beacons = [];
  const els = {};
  const el = (id) => (els[id] = els[id] || { id, href: '', textContent: '', hidden: false, addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; }, classList: { add() {}, remove() {}, toggle() {} }, style: {}, insertAdjacentHTML() {} });
  const ctx = {
    URL, URLSearchParams, Date, Math, JSON, Object, String, Number, Array, RegExp, Error,
    setTimeout: (fn) => { fn(); return 0; }, clearTimeout() {}, setInterval() { return 0; }, clearInterval() {},
    console, fetch: (u, o) => { if (opts.fetchLog) opts.fetchLog.push({ u: String(u), body: o && o.body }); return Promise.reject(new Error('no network in tests')); },
    localStorage: { getItem: (k) => (k in stored ? stored[k] : null), setItem: (k, v) => { stored[k] = String(v); }, removeItem: (k) => { delete stored[k]; } },
    navigator: { userAgent: opts.ua || 'Mozilla/5.0 (Macintosh)', sendBeacon: (u, b) => { beacons.push(b); return true; } },
    location: { hostname: 'gethandoff.net', pathname: opts.path || '/', search: opts.search || '', href: 'https://gethandoff.net' + (opts.path || '/') + (opts.search || ''), replace: (u) => replaced.push(u) },
    document: { referrer: opts.referrer || '', visibilityState: 'visible', addEventListener() {}, getElementById: el, querySelector() { return null; }, querySelectorAll() { return []; }, createElement: () => ({}), getElementsByTagName: () => [{ parentNode: { insertBefore() {} } }] },
  };
  ctx.window = ctx; ctx.fbq = undefined;
  ctx.window.addEventListener = () => {};
  vm.createContext(ctx);
  return { ctx, replaced, beacons, stored, el };
}
function runPage(rel, opts, pick) {
  const sb = sandbox(opts);
  vm.runInContext(ho, sb.ctx);
  for (const s of inlineScripts(rel).filter(pick)) vm.runInContext(s, sb.ctx);
  return sb;
}
// IG redirect on /demos: Instagram in-app browser goes to /ig/, keeping ref and the bio tag
{
  const sb = runPage('demos/index.html', { ua: 'Mozilla/5.0 Instagram 300', search: '?utm_content=bio&ref=ab-1' }, (s) => s.includes('Instagram'));
  const target = sb.replaced[0] || '';
  check('demos redirect keeps the ref', /ref=ab-1/.test(target), 'redirect target: ' + target);
  check('demos redirect keeps utm_content (bio attribution)', /utm_content=bio/.test(target), 'redirect target: ' + target);
}
{
  const sb = runPage('demos/index.html', { ua: 'Mozilla/5.0 Instagram', search: '?ref=x%22%3E%3Cscript%3E' }, (s) => s.includes('Instagram'));
  check('demos redirect encodes ref (no open redirect)', (sb.replaced[0] || '').startsWith('/ig/?ref=') && !/evil|\/\/|<|"/.test(sb.replaced[0] || ''), sb.replaced[0]);
}
// /ig: utm_content becomes the first-touch source when no source is stored yet
{
  const sb = runPage('ig/index.html', { path: '/ig/', search: '?utm_content=bio' }, (s) => s.includes('ho_ref'));
  check('/ig saves utm_content as the first-touch source', /bio/.test(sb.stored.ho_src || ''), 'ho_src: ' + sb.stored.ho_src);
}
// /ig: creator tag becomes a safe Stripe client_reference_id
{
  const sb = runPage('ig/index.html', { path: '/ig/', search: '?ref=Ab%20%3Cx%3E_1' }, (s) => s.includes('ho_ref'));
  const buy = sb.el('buy').href;
  const cref = new URL(buy).searchParams.get('client_reference_id');
  check('/ig client_reference_id is ig_<safe ref>', cref === 'ig_Abx_1' && buy.startsWith('https://buy.stripe.com/' + PAY99), 'got: ' + buy);
}
// /go: only our own destinations, never an outside address
{
  const sb = runPage('go/index.html', { path: '/go/', search: '?u=https%3A%2F%2Fevil.example&l=0123456789abcdef' }, (s) => s.includes('HO.BOOK') || s.includes('var q'));
  check('/go refuses an outside address (falls back to /offer)', sb.replaced.length === 1 && sb.replaced[0].startsWith('/offer/?l='), 'replaced: ' + JSON.stringify(sb.replaced));
}
// /stop: no unsubscribe call without a valid lead id
{
  const sb = runPage('stop/index.html', { path: '/stop/', search: '?l=<script>' }, (s) => s.includes('unsub'));
  check('/stop sends nothing for a bad lead id', sb.beacons.length === 0);
}

// ---- 4. lead id out of the pixel, the Referer and the address bar
const PIXEL_MARK = "fbq('init'";
const STRIP = "searchParams.delete('l')";
const LEAD = '0123456789abcdef';
function htmlFiles(dir, out) {
  for (const f of fs.readdirSync(dir)) {
    if (f.startsWith('.') || f === 'node_modules' || f === 'tests') continue;
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) htmlFiles(p, out);
    else if (f.endsWith('.html')) out.push(path.relative(ROOT, p));
  }
  return out;
}
const PIXEL_PAGES = htmlFiles(ROOT, []).filter((rel) => read(rel).includes(PIXEL_MARK));
const LEAD_PAGES = ['offer/index.html', 'go/index.html', 'stop/index.html'];

// A. the three lead pages send no Referer carrying the URL
for (const rel of LEAD_PAGES) {
  const html = read(rel), meta = html.indexOf('<meta name="referrer" content="no-referrer">');
  const firstScript = html.indexOf('<script'), firstLink = html.indexOf('<link');
  check('no-referrer meta before any script or link: ' + rel, meta >= 0 && (firstScript < 0 || meta < firstScript) && (firstLink < 0 || meta < firstLink));
}
// B. every page with the pixel takes ?l= out of the address bar before the pixel runs
{
  const bad = PIXEL_PAGES.filter((rel) => {
    const html = read(rel), init = html.indexOf(PIXEL_MARK), strip = html.indexOf(STRIP);
    return !(strip >= 0 && strip < init && /history\.replaceState/.test(html.slice(0, init)));
  });
  check('every pixel page strips ?l= before its pixel init (' + PIXEL_PAGES.length + ' pages)', bad.length === 0, 'missing on: ' + bad.join(', '));
}
// C. the lead pages' own code takes the lead id from the saved value, not the address bar
for (const rel of LEAD_PAGES) {
  const html = read(rel), end = html.indexOf('</script>', html.indexOf(STRIP));
  check('page code reads the saved lead id, not the URL: ' + rel, end > 0 && !/get\(['"]l['"]\)/.test(html.slice(end)));
}
check('ho.js takes the lead id from the saved value, not the URL', /HO_LEAD_FROM_URL/.test(ho) && !/HO\.setLead\(q\.get\('l'\)\)/.test(ho));
// Guard: the home page keeps its Referer (tour.js and the home page read document.referrer for first-touch source)
check('home page keeps its Referer (first-touch source reads document.referrer)', /document\.referrer/.test(read('index.html')) && !/no-referrer/.test(read('index.html')));

// E. run the lead pages in the sandbox in page order (head snippet, pixel, ho.js, page code):
// what the pixel sees at init, what the address bar ends on, what the backend gets
function flow(rel, opts) {
  const fetchLog = [], fbqLog = [];
  const sb = sandbox(Object.assign({ fetchLog }, opts));
  const ctx = sb.ctx;
  ctx.fbq = function () { fbqLog.push({ args: Array.from(arguments), href: ctx.location.href }); };
  ctx.history = { replaceState(s, t, u) {
    const n = new URL(u, ctx.location.href);
    ctx.location.href = n.href; ctx.location.pathname = n.pathname; ctx.location.search = n.search; ctx.location.hash = n.hash;
  } };
  const scripts = inlineScripts(rel);
  const head = scripts.find((s) => s.includes('searchParams.delete'));
  const pixel = scripts.find((s) => s.includes(PIXEL_MARK));
  const errors = [];
  const run = (code) => { try { vm.runInContext(code, ctx); } catch (e) { errors.push(String(e)); } };
  if (head) run(head);
  if (pixel) run(pixel);
  run(ho);
  scripts.filter((s) => s !== head && s !== pixel).forEach(run);
  return { ctx, sb, fetchLog, fbqLog, errors };
}
const pixelSawLead = (f) => f.fbqLog.length === 0 || f.fbqLog.some((c) => c.href.includes(LEAD) || /[?&]l=/.test(c.href));
{
  const f = flow('offer/index.html', { path: '/offer/', search: '?l=' + LEAD + '&utm_source=x' });
  check('offer: address bar ends without l, keeps utm_source', !/[?&]l=/.test(f.ctx.location.href) && /utm_source=x/.test(f.ctx.location.href), 'final: ' + f.ctx.location.href + ' ' + f.errors.join(';'));
  check('offer: pixel init and track see no lead id', f.fbqLog.length > 0 && !pixelSawLead(f), JSON.stringify(f.fbqLog));
  check('offer: backend request still carries the lead id', f.fetchLog.some((x) => x.u.includes('a=offer&l=' + LEAD)), JSON.stringify(f.fetchLog) + ' ' + f.errors.join(';'));
}
{
  const f = flow('go/index.html', { path: '/go/', search: '?l=' + LEAD + '&u=buy&e=ab&utm_source=x' });
  check('go: pixel init and track see no lead id', f.fbqLog.length > 0 && !pixelSawLead(f), JSON.stringify(f.fbqLog));
  check('go: backend request still carries the lead id', f.fetchLog.some((x) => x.u.includes('a=offer&l=' + LEAD)), JSON.stringify(f.fetchLog) + ' ' + f.errors.join(';'));
  check('go: onward link to /offer/ keeps the lead id', (f.sb.replaced[0] || '').startsWith('/offer/?l=' + LEAD), 'replaced: ' + JSON.stringify(f.sb.replaced));
}
{
  const f = flow('stop/index.html', { path: '/stop/', search: '?l=' + LEAD + '&utm_source=x' });
  check('stop: address bar ends without l, pixel sees no lead id', !/[?&]l=/.test(f.ctx.location.href) && f.fbqLog.length > 0 && !pixelSawLead(f), 'final: ' + f.ctx.location.href + ' ' + JSON.stringify(f.fbqLog));
  check('stop: unsubscribe request still carries the lead id', f.fetchLog.some((x) => (x.body || '').includes(LEAD)), JSON.stringify(f.fetchLog) + ' ' + f.errors.join(';'));
}

console.log('\n' + passes + ' passed, ' + failures + ' failed');
process.exit(failures ? 1 : 0);
