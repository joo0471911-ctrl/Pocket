const { chromium } = require('playwright'); const { spawn } = require('child_process'); const path = require('path'); const assert = require('assert');
const M = n => ({ id: 'm_' + n, name: n, mine: false, invite: null });
const SEED = { lang: 'bn', view: 'groups', groups: [{ id: 'g1', name: 'Family', mine: true, members: ['A', 'B', 'C'].map(M), expenses: [], payments: [] }],
  loans: [{ id: 'l1', lender: 'Me', borrower: 'Karim', amount: 1000, paid: 400, due: '', note: '', phone: '', lentOn: '2026-11-01', history: [{ date: '2026-11-02', amount: 400 }], mine: true }] };
(async () => {
  const server = spawn('python3', ['-m', 'http.server', '8130', '--bind', '127.0.0.1'], { cwd: path.join(__dirname, '..'), stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch(); let failed = 0;
  const check = async (n, f) => { try { await f(); console.log('PASS', n); } catch (e) { failed++; console.log('FAIL', n, e.message); } };
  const p = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(); p.setDefaultTimeout(6000); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  await p.addInitScript(v => { if (!localStorage.getItem('hisab-nikash-v1')) localStorage.setItem('hisab-nikash-v1', JSON.stringify(v)); }, SEED);
  await p.goto('http://127.0.0.1:8130/index.html');
  await check('header is one compact bar; dock has two buttons', async () => {
    assert.equal(await p.locator('header.top').count(), 1); assert.equal(await p.locator('.dock button').count(), 2);
    const h = await p.locator('header.top').boundingBox(); assert(h.height < 70, 'header height ' + h.height); });
  await check('account menu opens, closes on outside tap', async () => {
    assert(!(await p.locator('#acctMenu').isVisible())); await p.click('[data-act=menu]'); assert(await p.locator('#acctMenu').isVisible());
    await p.click('h1'); await p.waitForFunction(() => !document.getElementById('acctMenu').classList.contains('open')); });
  await check('accordion toggles, state survives reload', async () => {
    await p.click('[data-key=newGroup]'); assert(await p.locator('#fGroup').isVisible());
    await p.reload(); await p.waitForSelector('.gcard'); assert(await p.locator('#fGroup').isVisible());
    await p.click('[data-key=newGroup]'); await p.waitForFunction(() => !document.querySelector('#fGroup').offsetParent || getComputedStyle(document.querySelector('#fGroup').closest('.acc-i')).visibility === 'hidden'); });
  await check('group page: tabs switch, collapsed sections, tab state', async () => {
    await p.click('.gcard'); await p.waitForSelector('.seg');
    assert(await p.locator('.mrow').first().isVisible()); assert(!(await p.locator('#fExp').isVisible()));
    await p.click('[data-act=gtab][data-tab=pay]'); await p.waitForSelector('.slist');
    assert.equal(await p.locator('[aria-selected=true]').innerText(), 'কে কাকে কত দেবেন'); });
  await check('back to groups via back button, loans via dock', async () => {
    await p.click('.toolbar [data-act=nav]'); await p.waitForSelector('.gcard'); await p.click('.dock [data-view=loans]'); await p.waitForSelector('.stats'); });
  await check('loan edit: save changes, cannot go below repaid amount', async () => {
    await p.click('[data-act=loanEdit]'); await p.fill('[data-loanedit] [name=amount]', '300'); await p.click('[data-loanedit] button.primary');
    await p.waitForSelector('[data-loanedit]'); // rejected, still editing
    await p.fill('[data-loanedit] [name=amount]', '1500'); await p.fill('[data-loanedit] [name=phone]', '01711000000'); await p.fill('[data-loanedit] [name=borrower]', 'Karim Uddin');
    await p.click('[data-loanedit] button.primary'); await p.waitForSelector('text=Karim Uddin');
    const l = await p.evaluate(() => JSON.parse(localStorage.getItem('hisab-nikash-v1')).loans[0]);
    assert.equal(l.amount, 1500); assert.equal(l.paid, 400); assert.equal(l.phone, '01711000000'); assert.equal(l.history.length, 1); });
  await check('edit cancel', async () => { await p.click('[data-act=loanEdit]'); await p.click('[data-act=loanEditCancel]'); assert.equal(await p.locator('[data-loanedit]').count(), 0); });
  await check('English toggle keeps layout, no errors', async () => { await p.click('[data-act=lang]'); await p.waitForSelector('text=Total outstanding'); assert.equal(errs.length, 0, errs.join()); });
  await browser.close(); server.kill(); console.log(failed ? 'FAILED' : 'ALL PASSED'); process.exit(failed ? 1 : 0);
})();
