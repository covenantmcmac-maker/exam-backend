/**
 * The Netlify badge is injected by Netlify's edge at request time, so it can
 * never be reproduced in the source tree. This drives the built shell in jsdom
 * and injects the overlay the way Netlify does — late, and with inline styles
 * that do not use !important — to prove the guard in index.html wins.
 */
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');

// Serve from the built export; default matches build:pwa's output dir.
const DIST = process.argv[2] || path.resolve(__dirname, '..', 'dist');
const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');

let pass = 0;
let fail = 0;
const check = (n, c, d = '') => {
  if (c) { pass++; console.log('  ✓', n); }
  else { fail++; console.log('  ✗', n, d); }
};

const tick = () => new Promise((r) => setTimeout(r, 50));

const vc = new VirtualConsole();
const dom = new JSDOM(html, { runScripts: 'dangerously', virtualConsole: vc, pretendToBeVisual: true });
const { document, window } = dom.window;

const BADGE_STYLE = 'position:fixed;bottom:0;right:0;z-index:2147483647;width:201px;height:64px';

// 1. Netlify injects the badge after the document is parsed.
function inject(id, src) {
  const f = document.createElement('iframe');
  if (id) f.id = id;
  if (src) f.src = src;
  f.setAttribute('style', BADGE_STYLE);
  document.body.appendChild(f);
  return f;
}

// The sweep runs from a MutationObserver, which fires asynchronously — give it
// a tick before asserting, exactly like a real page load would.
(async () => {
inject('nl-badge-frame', '/.netlify/scripts/hud');
await tick();
check('badge injected after parse is removed', !document.getElementById('nl-badge-frame'));

// 2. Same overlay, id renamed — Netlify's ids are theirs to change.
inject('totally-new-badge-id', '/.netlify/scripts/other');
await tick();
check('renamed /.netlify/ overlay is still removed', !document.getElementById('totally-new-badge-id'));

// 2b. Signature match: fixed iframe, huge z-index, no /.netlify/ in the src
// and no known id — the badge's shape, whatever it ends up being called.
const anonymous = inject('', 'about:blank');
await tick();
check('an anonymous fixed high-z-index iframe is removed too', !anonymous.isConnected);

// 3. A legitimate iframe must be left alone.
const legit = document.createElement('iframe');
legit.id = 'real-content';
legit.setAttribute('style', 'position:static');
document.body.appendChild(legit);
check('a legitimate iframe is left alone', !!document.getElementById('real-content'));

// 4. CSS guard alone hides the known id even if the sweep never ran.
const cssOnly = document.createElement('iframe');
cssOnly.id = 'nl-badge-frame';
document.body.appendChild(cssOnly);
const cs = window.getComputedStyle(cssOnly);
check('CSS guard disables display + pointer-events',
  cs.display === 'none' && cs.pointerEvents === 'none',
  `display=${cs.display} pointer-events=${cs.pointerEvents}`);

// 5. The app's own boot elements are untouched.
check('boot splash logic still intact', /boot-splash/.test(html));
check('service worker registration still intact', /serviceWorker[\s\S]*register/.test(html));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
})();
