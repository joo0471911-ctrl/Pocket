const fs = require('fs');
const { chromium } = require('playwright'); const { spawn } = require('child_process'); const path = require('path'); const assert = require('assert');
async function openAcc(p, key) { const b = p.locator(`[data-key=${key}]`); if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click(); }
const M = n => ({ id: 'm_' + n, name: n, mine: false, invite: null });
const SEED = { lang: 'bn', view: 'group', groupId: 'g1', groups: [{ id: 'g1', name: 'Translatetor', mine: true, members: ['Joni', 'Jowel', 'Rifat', 'Dewan'].map(M), expenses: [], payments: [] }], loans: [] };
(async () => {
  const server = spawn('python3', ['-m', 'http.server', '8125', '--bind', '127.0.0.1'], { cwd: path.join(__dirname, '..'), stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch(); let failed = 0;
  const check = async (n, f) => { try { await f(); console.log('PASS', n); } catch (e) { failed++; console.log('FAIL', n, e.message); } };
  const p = await (await browser.newContext()).newPage(); p.setDefaultTimeout(6000); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  await p.addInitScript(v => { if (!localStorage.getItem('hisab-nikash-v1')) localStorage.setItem('hisab-nikash-v1', JSON.stringify(v)); }, SEED);
  await p.goto('http://127.0.0.1:8125/index.html');
  const txt = s => p.locator(s).first().innerText();
  await check('amount inputs hidden in equal mode', async () => { await openAcc(p, 'newExp'); assert(!(await p.locator('.splitamt').first().isVisible())); });
  await check('custom split: fills equal, shows remaining, mismatch rejected', async () => {
    await p.fill('#fExp [name=desc]', 'Goru gor'); await p.fill('#fExp [name=amount]', '12000'); await p.check('#fExp [name=payer][value=m_Dewan]');
    await p.uncheck('#fExp [name=share][value=m_Jowel]'); await p.uncheck('#fExp [name=share][value=m_Dewan]');
    await p.check('#fExp [name=mode][value=custom]');
    assert(await p.locator('#fExp [name=amt_m_Joni]').isVisible());
    assert.equal(await p.inputValue('#fExp [name=amt_m_Joni]'), '6000');
    await p.fill('#fExp [name=amt_m_Rifat]', '5000');
    assert((await txt('[data-split-left]')).includes('১,০০০'), await txt('[data-split-left]'));
    await p.click('#fExp button.primary');
    await p.waitForSelector('text=যোগফল মোট খরচের সমান');
  });
  await check('5000 / 7000 split gives right balances and shows detail', async () => {
    await p.fill('#fExp [name=desc]', 'Goru gor'); await p.fill('#fExp [name=amount]', '12000'); await p.check('#fExp [name=payer][value=m_Dewan]');
    await p.uncheck('#fExp [name=share][value=m_Jowel]'); await p.uncheck('#fExp [name=share][value=m_Dewan]');
    await p.check('#fExp [name=mode][value=custom]');
    await p.fill('#fExp [name=amt_m_Rifat]', '5000'); await p.fill('#fExp [name=amt_m_Joni]', '7000');
    assert((await txt('[data-split-left]')).includes('ঠিক আছে'));
    await p.click('#fExp button.primary');
    await p.waitForSelector('text=ভাগ: ');
    const led = await p.locator('.ledger').first().innerText();
    assert(/Dewan[\s\S]*১২,০০০/.test(led) && /Rifat[\s\S]*৫,০০০/.test(led) && /Joni[\s\S]*৭,০০০/.test(led), led);
    assert(/Jowel[\s\S]*মিটে/.test(led), led);
  });
  await check('record payment with date, shows in history, balance drops', async () => { await openAcc(p, 'payRec');
    await p.selectOption('#fPay [name=from]', 'm_Rifat'); await p.selectOption('#fPay [name=to]', 'm_Dewan');
    await p.fill('#fPay [name=amount]', '5000'); await p.fill('#fPay [name=date]', '2026-12-01');
    await p.click('#fPay button.primary');
    await p.waitForSelector('[data-act=delPay]');
    const hist = await p.locator('[data-act=delPay]').first().locator('xpath=ancestor::div[contains(@class,"xcard")]').innerText();
    assert(hist.includes('Rifat') && hist.includes('৫,০০০') && hist.includes('২০২৬') || hist.includes('2026'), hist);
    const led = await p.locator('.ledger').first().innerText();
    assert(/Rifat[\s\S]*মিটে/.test(led), led);
  });
  await check('settling the rest shows settled-on date; same member twice rejected; delete payment', async () => {
    await p.selectOption('#fPay [name=from]', 'm_Joni'); await p.selectOption('#fPay [name=to]', 'm_Dewan');
    await p.fill('#fPay [name=amount]', '7000'); await p.fill('#fPay [name=date]', '2026-12-03'); await p.click('#fPay button.primary');
    await p.click('[data-act=gtab][data-tab=pay]'); await p.waitForSelector('text=সব হিসাব মিটে গেছে'); await p.click('[data-act=gtab][data-tab=bal]');
    await p.selectOption('#fPay [name=from]', 'm_Joni'); await p.selectOption('#fPay [name=to]', 'm_Joni'); await p.fill('#fPay [name=amount]', '10'); await p.click('#fPay button.primary');
    await p.waitForSelector('text=দুইজন আলাদা সদস্য');
    await p.locator('[data-act=delPay]').first().click();
    await p.waitForFunction(() => document.querySelectorAll('[data-act=delPay]').length === 1);
    assert((await p.locator('body').innerText()).includes('Joni') );
  });
  await check('no page errors', async () => assert.equal(errs.length, 0, errs.join()));

  {
    const src = fs.readFileSync(path.join(__dirname, 'app.test.js'), 'utf8');
    const FAKE_FN = src.slice(src.indexOf('const FAKE_SUPABASE = () => {') + 'const FAKE_SUPABASE = '.length, src.indexOf('const PNG')).trim().replace(/;$/, '');
    const c = await (await browser.newContext()).newPage(); c.setDefaultTimeout(6000); const cerrs = []; c.on('pageerror', e => cerrs.push(e.message)); c.on('dialog', d => d.accept());
    await c.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: "window.HISAB_CONFIG={supabaseUrl:'http://fake',supabaseKey:'k'};" }));
    await c.addInitScript('(' + FAKE_FN + ')()');
    await c.goto('http://127.0.0.1:8125/index.html');
    await check('cloud: custom split and dated payment are saved and shown', async () => {
      await c.fill('#fEmail [name=email]', 'me@example.com'); await c.click('#fEmail button');
      await c.waitForSelector('#fVerify'); await c.fill('#fVerify [name=code]', '123456'); await c.click('#fVerify button.primary');
      await c.waitForSelector('#fGroup');
      await openAcc(c, 'newGroup'); await c.fill('#fGroup [name=name]', 'Trip'); await c.fill('#fGroup [name=members]', 'Me, Anis, Bela'); await c.click('#fGroup button.primary');
      await c.waitForSelector('#fExp', { state: 'attached' }); await openAcc(c, 'newExp');
      await c.fill('#fExp [name=desc]', 'Cow'); await c.fill('#fExp [name=amount]', '12000');
      await c.uncheck('#fExp [name=share][value]:nth-of-type(1)').catch(() => {});
      const boxes = c.locator('#fExp [name=share]'); await boxes.nth(0).uncheck();
      await c.check('#fExp [name=mode][value=custom]');
      const ids = await boxes.evaluateAll(l => l.map(x => x.value));
      await c.fill(`#fExp [name="amt_${ids[1]}"]`, '5000'); await c.fill(`#fExp [name="amt_${ids[2]}"]`, '7000');
      await c.click('#fExp button.primary'); await c.waitForSelector('text=ভাগ: ');
      const row = await c.evaluate(() => window.__DB.expenses[0]);
      assert.deepEqual(Object.values(row.split_amounts).sort(), [5000, 7000]); assert.equal(row.share_members.length, 2);
      await openAcc(c, 'payRec'); await c.selectOption('#fPay [name=from]', ids[1]); await c.selectOption('#fPay [name=to]', ids[0]);
      await c.fill('#fPay [name=amount]', '5000'); await c.fill('#fPay [name=date]', '2026-12-01'); await c.click('#fPay button.primary');
      await c.waitForSelector('[data-act=delPay]');
      assert.equal((await c.evaluate(() => window.__DB.payments[0].paid_on)), '2026-12-01');
      await c.locator('[data-act=delPay]').click(); await c.waitForFunction(() => !document.querySelector('[data-act=delPay]'));
      assert.equal((await c.evaluate(() => window.__DB.payments.length)), 0);
      assert.equal(cerrs.length, 0, cerrs.join());
    });
  }
  await browser.close(); server.kill(); console.log(failed ? 'FAILED' : 'ALL PASSED'); process.exit(failed ? 1 : 0);
})();
