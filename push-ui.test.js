// Browser test: push button appears only when cloud+logged in+vapid key; enabling subscribes and upserts.
const { chromium } = require('playwright'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const assert = require('assert');
async function openAcc(p, key) { const b = p.locator(`[data-key=${key}]`); if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click(); }
const src = fs.readFileSync(path.join(__dirname, 'app.test.js'), 'utf8');
const FAKE = src.slice(src.indexOf('const FAKE_SUPABASE = () => {') + 'const FAKE_SUPABASE = '.length, src.indexOf('const PNG'));
const FAKE_FN = FAKE.trim().replace(/;$/, '');
const WRAP = () => {
  const real = window.supabase.createClient; window.__push = [];
  window.supabase.createClient = (...a) => { const c = real(...a); const f = c.from;
    c.from = t => t !== 'push_subscriptions' ? f(t) : { async upsert(row, opt) { window.__push.push({ row, opt }); return { error: null }; } };
    return c; };
  let perm = 'default'; window.__asked = 0;
  Object.defineProperty(Notification, 'permission', { get: () => perm });
  Notification.requestPermission = async () => { window.__asked++; perm = window.__grant === false ? 'denied' : 'granted'; return perm; };
  const fakeSub = { toJSON: () => ({ endpoint: 'https://push.example/abc', keys: { p256dh: 'P', auth: 'A' } }) };
  window.__subOpts = null;
  PushManager.prototype.getSubscription = async () => null;
  PushManager.prototype.subscribe = async o => { window.__subOpts = o; return fakeSub; };
};
(async () => {
  const server = spawn('python3', ['-m', 'http.server', '8124', '--bind', '127.0.0.1'], { cwd: path.join(__dirname, '..'), stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch(); let failed = 0;
  const check = async (n, f) => { try { await f(); console.log('PASS', n); } catch (e) { failed++; console.log('FAIL', n, e.message); } };
  async function open(vapid, grant = true) {
    const ctx = await browser.newContext(); const p = await ctx.newPage(); p.setDefaultTimeout(6000); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: `window.HISAB_CONFIG={supabaseUrl:'http://fake',supabaseKey:'k'${vapid ? ",vapidPublicKey:'" + vapid + "'" : ''}};` }));
    await p.addInitScript('(' + FAKE_FN + ')()'); await p.addInitScript(WRAP); await p.addInitScript(g => { window.__grant = g; }, grant);
    await p.goto('http://127.0.0.1:8124/index.html');
    await p.fill('#fEmail [name=email]', 'me@example.com'); await p.click('#fEmail button');
    await p.waitForSelector('#fVerify'); await p.fill('#fVerify [name=code]', '123456'); await p.click('#fVerify button.primary');
    await p.waitForSelector('#fGroup'); await p.click('[data-act=nav][data-view=loans]'); await p.waitForSelector('.stats'); await openAcc(p, 'remSet');
    return { p, errs };
  }
  await check('no button without vapidPublicKey', async () => { const { p } = await open(null); assert.equal(await p.locator('[data-act=pushOn]').count(), 0); });
  await check('enable subscribes with key and upserts row', async () => {
    const { p, errs } = await open('BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSfUDm5mJ1uuh-8hWiVHkUNcPFWzYXJ5jc');
    await p.evaluate(() => navigator.serviceWorker.ready); await p.click('[data-act=pushOn]'); await p.waitForSelector('text=ফোনে রিমাইন্ডার চালু আছে');
    const r = await p.evaluate(() => window.__push);
    assert.equal(r.length, 1); assert.equal(r[0].row.endpoint, 'https://push.example/abc'); assert.equal(r[0].row.p256dh, 'P'); assert.equal(r[0].opt.onConflict, 'user_id,endpoint');
    assert.equal(await p.evaluate(() => window.__subOpts.userVisibleOnly), true);
    assert.equal(await p.evaluate(() => window.__subOpts.applicationServerKey.length), 65);
    assert.equal(errs.length, 0, errs.join());
  });
  await check('denied permission shows message, no upsert', async () => {
    const { p } = await open('BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSfUDm5mJ1uuh-8hWiVHkUNcPFWzYXJ5jc', false);
    await p.evaluate(() => navigator.serviceWorker.ready); await p.click('[data-act=pushOn]'); await p.waitForSelector('text=অনুমতি দেওয়া হয়নি');
    assert.equal((await p.evaluate(() => window.__push)).length, 0);
  });
  await browser.close(); server.kill(); console.log(failed ? 'FAILED' : 'ALL PASSED'); process.exit(failed ? 1 : 0);
})();
