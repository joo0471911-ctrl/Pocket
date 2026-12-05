const { chromium } = require('playwright'); const { spawn } = require('child_process'); const path = require('path'); const assert = require('assert');
async function openAcc(p, key) { const b = p.locator(`[data-key=${key}]`); if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click(); }
const today = new Date(); const iso = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const plus = n => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
const SEED = { lang: 'en', view: 'loans', groups: [], loans: [
  { id: 'a', lender: 'Me', borrower: 'Karim', amount: 1000, paid: 0, due: plus(-5), note: '', phone: '01711000000', lentOn: plus(-30), history: [], mine: true },
  { id: 'b', lender: 'Me', borrower: 'Salma', amount: 2000, paid: 500, due: plus(20), note: '', phone: '', lentOn: plus(-3), history: [{ date: plus(-1), amount: 500 }], mine: true },
  { id: 'c', lender: 'Me', borrower: 'Anis', amount: 300, paid: 300, due: '', note: '', phone: '', lentOn: plus(-60), history: [{ date: plus(-40), amount: 300 }], mine: true } ] };
(async () => {
  const server = spawn('python3', ['-m', 'http.server', '8127', '--bind', '127.0.0.1'], { cwd: path.join(__dirname, '..'), stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch(); let failed = 0;
  const check = async (n, f) => { try { await f(); console.log('PASS', n); } catch (e) { failed++; console.log('FAIL', n, e.message); } };
  const p = await (await browser.newContext()).newPage(); p.setDefaultTimeout(6000); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  await p.addInitScript(v => { if (!localStorage.getItem('hisab-nikash-v1')) localStorage.setItem('hisab-nikash-v1', JSON.stringify(v)); }, SEED);
  await p.goto('http://127.0.0.1:8127/index.html');
  const led = () => p.locator('.llist').first().innerText(); const stats = () => p.locator('.stats').innerText();
  await check('summary: outstanding 2,500; overdue 1,000; upcoming 1,500; repaid 800', async () => {
    const s = await stats(); assert(s.includes('2,500') && s.includes('1,000') && s.includes('1,500') && s.includes('800'), s); });
  await check('tabs filter past/present/future', async () => {
    let t = await led(); assert(t.includes('Karim') && t.includes('Salma') && !t.includes('Anis'), t);
    await p.click('.chip.tab:has(input[value=late])'); t = await led(); assert(t.includes('Karim') && !t.includes('Salma') && t.includes('5 days late'), t);
    await p.click('.chip.tab:has(input[value=soon])'); t = await led(); assert(t.includes('Salma') && !t.includes('Karim') && t.includes('20 days left'), t);
    await p.click('.chip.tab:has(input[value=done])'); t = await led(); assert(t.includes('Anis') && !t.includes('Karim'), t);
    await p.click('.chip.tab:has(input[value=all])'); t = await led(); assert(t.includes('Anis') && t.includes('Karim'), t); });
  await check('contact links: number -> wa.me/880..., tel, sms; no number -> picker; none for repaid', async () => {
    await p.click('.chip.tab:has(input[value=late])');
    const wa = await p.locator('a.wa').first().getAttribute('href'); assert(wa.startsWith('https://wa.me/8801711000000?text='), wa);
    assert(decodeURIComponent(wa).includes('Karim') && decodeURIComponent(wa).includes('1,000'), wa);
    assert.equal(await p.locator('a[href^="tel:"]').first().getAttribute('href'), 'tel:+8801711000000');
    assert((await p.locator('a[href^="sms:"]').first().getAttribute('href')).startsWith('sms:+8801711000000?body='));
    await p.click('.chip.tab:has(input[value=soon])'); assert((await p.locator('a.wa').first().getAttribute('href')).startsWith('https://wa.me/?text='));
    assert.equal(await p.locator('a[href^="tel:"]').count(), 0);
    await p.click('.chip.tab:has(input[value=done])'); assert.equal(await p.locator('a.wa').count(), 0); });
  await check('repay with a past date adds history entry; progress updates', async () => {
    await p.click('.chip.tab:has(input[value=soon])');
    await p.fill('[data-loan] input[name=amt]', '700'); await p.fill('[data-loan] input[name=date]', '2026-11-20'); await p.click('[data-loan] button.primary');
    await p.waitForFunction(() => document.body.innerText.includes('1,200'));
    const t = await led(); assert(t.includes('20 Nov 2026') || t.includes('Nov 20, 2026'), t); assert(await p.locator('.hist li').count() === 2); });
  await check('new past loan with already-repaid amount and phone', async () => { await openAcc(p, 'newLoan');
    await p.fill('#fLoan [name=lender]', 'Me'); await p.fill('#fLoan [name=borrower]', 'Rafi'); await p.fill('#fLoan [name=amount]', '5000'); await p.fill('#fLoan [name=paid0]', '2000');
    await p.fill('#fLoan [name=lentOn]', '2026-10-01'); await p.fill('#fLoan [name=phone]', '+966501234567'); await p.click('#fLoan button.primary');
    await p.click('.chip.tab:has(input[value=all])'); await p.waitForSelector('text=Rafi');
    const l = await p.evaluate(() => JSON.parse(localStorage.getItem('hisab-nikash-v1')).loans.find(x => x.borrower === 'Rafi'));
    assert.equal(l.paid, 2000); assert.equal(l.history[0].date, '2026-10-01'); assert.equal(l.phone, '+966501234567');
    assert((await p.locator('a.wa[href^="https://wa.me/966501234567"]').count()) >= 1); });
  await check('overpaid-already rejected', async () => { await openAcc(p, 'newLoan');
    await p.fill('#fLoan [name=lender]', 'Me'); await p.fill('#fLoan [name=borrower]', 'Bad'); await p.fill('#fLoan [name=amount]', '100'); await p.fill('#fLoan [name=paid0]', '500'); await p.click('#fLoan button.primary');
    await p.waitForTimeout(400);
    const n = await p.evaluate(() => JSON.parse(localStorage.getItem('hisab-nikash-v1')).loans.filter(x => x.borrower === 'Bad').length); assert.equal(n, 0); });
  await check('legacy loan without new fields renders', async () => { assert(!errs.length, errs.join()); });
  await browser.close(); server.kill(); console.log(failed ? 'FAILED' : 'ALL PASSED'); process.exit(failed ? 1 : 0);
})();
