// Browser tests: local mode (incl. v1 migration) and cloud mode against an in-memory fake of supabase-js.
// Run: node tests/app.test.js   (needs playwright; serves the folder on :8123)
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const assert = require('assert');
async function openAcc(p, key) { const b = p.locator(`[data-key=${key}]`); if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click(); }

const FAKE_SUPABASE = () => {
  const DB = { groups: [], group_members: [], expenses: [], payments: [], loans: [] };
  let user = null, listener = null, tick = 0, pendingEmail = null;
  const files = {};
  const uid = () => crypto.randomUUID();
  window.__DB = DB; window.__files = files;
  const exec = (b) => {
    const t = b.table;
    const match = r => b.filters.every(([c, v]) => r[c] === v);
    if (b.action === 'select') {
      let rows = DB[t].map(r => ({ ...r }));
      if (t === 'groups') rows = rows.map(g => ({ ...g,
        group_members: DB.group_members.filter(m => m.group_id === g.id),
        expenses: DB.expenses.filter(e => e.group_id === g.id),
        payments: DB.payments.filter(p => p.group_id === g.id) }));
      return { data: rows, error: null };
    }
    if (b.action === 'insert') {
      const rows = Array.isArray(b.payload) ? b.payload : [b.payload];
      rows.forEach(r => {
        const row = { id: uid(), created_at: String(1000 + tick++).padStart(8, '0'), ...r };
        if (t === 'groups') row.created_by = user.id;
        if (t === 'group_members') { row.invite_code = Math.random().toString(36).slice(2, 12); row.user_id = row.user_id ?? null; }
        if (t === 'loans') { row.owner_id = user.id; row.paid = r.paid ?? 0; }
        if (t === 'expenses' || t === 'payments') row.created_by = user.id;
        if (t === 'loans' && row.amount <= 0) return;
        DB[t].push(row);
      });
      return { data: null, error: null };
    }
    if (b.action === 'update') { DB[t].filter(match).forEach(r => Object.assign(r, b.payload)); return { data: null, error: null }; }
    if (b.action === 'delete') { DB[t] = DB[t].filter(r => !match(r)); return { data: null, error: null }; }
  };
  const from = t => {
    const b = { table: t, action: 'select', filters: [], payload: null };
    const api = {
      select() { b.action = 'select'; return api; }, order() { return api; },
      insert(p) { b.action = 'insert'; b.payload = p; return api; },
      update(p) { b.action = 'update'; b.payload = p; return api; },
      delete() { b.action = 'delete'; return api; },
      eq(c, v) { b.filters.push([c, v]); return api; },
      then(res, rej) { try { res(exec(b)); } catch (e) { rej(e); } }
    };
    return api;
  };
  const client = {
    auth: {
      async signInWithOtp({ email }) { pendingEmail = email; return { data: {}, error: null }; },
      async verifyOtp({ email, token }) {
        if (token !== '123456') return { data: null, error: { message: 'bad' } };
        user = { id: 'u-me', email }; return { data: { user }, error: null };
      },
      async getSession() { return { data: { session: user ? {} : null } }; },
      async getUser() { return { data: { user } }; },
      async signOut() { user = null; listener && listener('SIGNED_OUT'); return { error: null }; },
      onAuthStateChange(cb) { listener = cb; return { data: { subscription: {} } }; }
    },
    from,
    rpc: async (name, args) => {
      const m = DB.group_members.find(x => x.invite_code === args.p_code && !x.user_id);
      if (!m) return { data: null, error: { message: 'invalid or used invite code' } };
      m.user_id = user.id; return { data: m.group_id, error: null };
    },
    storage: { from: () => ({
      async upload(p, blob) { files[p] = blob.size; return { error: null }; },
      async createSignedUrl(p) { return { data: { signedUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' }, error: null }; },
      async remove(ps) { ps.forEach(p => delete files[p]); return { error: null }; } }) },
    channel() { const c = { on() { return c; }, subscribe() { return c; } }; return c; },
    removeAllChannels() {}
  };
  window.supabase = { createClient: () => client };
};

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const V1 = { lang: 'bn', view: 'groups', groups: [{ id: 'g1', name: 'Old flat', members: ['Rahim', 'Karim', 'Salma'],
  expenses: [{ id: 'e1', desc: 'Rent', amount: 3000, payer: 'Rahim', shares: ['Rahim', 'Karim', 'Salma'] }],
  payments: [{ from: 'Karim', to: 'Rahim', amount: 400 }] }],
  loans: [{ id: 'l1', lender: 'Rahim', borrower: 'Salma', amount: 500, paid: 100, due: '2099-01-01', note: '' }] };

let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log('PASS', name); } catch (e) { failures++; console.log('FAIL', name, '\n   ', e.message.split('\n')[0]); }
}

(async () => {
  const server = spawn('python3', ['-m', 'http.server', '8123', '--bind', '127.0.0.1'], { cwd: path.join(__dirname, '..'), stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const URL = 'http://127.0.0.1:8123/index.html';
  const text = async (p, sel) => (await p.locator(sel).first().innerText()).replace(/\s+/g, ' ');

  // ---- local mode ----
  {
    const ctx = await browser.newContext({ acceptDownloads: true });
    const p = await ctx.newPage(); p.setDefaultTimeout(6000); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
    await p.addInitScript(v => { if (!localStorage.getItem('hisab-nikash-v1')) localStorage.setItem('hisab-nikash-v1', JSON.stringify(v)); }, V1);
    await p.goto(URL);
    await check('local: v1 data migrates, balances use ids', async () => {
      await p.click('.gcard');
      const t = await text(p, '.ledger');
      // Rahim paid 3000, owes 1000, got 400 back => +1600; Karim -1000+400 = -600; Salma -1000
      assert(t.includes('Rahim') && t.includes('১,৬০০'), t);
      assert(t.includes('৬০০') && t.includes('১,০০০'), t);
    });
    await check('local: add expense with receipt, shares by member id', async () => {
      await openAcc(p, 'newExp'); await p.fill('#fExp [name=desc]', 'Tea'); await p.fill('#fExp [name=amount]', '90');
      await p.setInputFiles('#fExp [name=photo]', { name: 'r.png', mimeType: 'image/png', buffer: PNG });
      await p.click('#fExp button.primary');
      await p.waitForSelector('[data-act=photo]');
      await p.click('[data-act=photo]');
      await p.waitForSelector('[data-photo-slot] img');
    });
    await check('local: add member, English toggle, two members with same name allowed', async () => {
      await openAcc(p, 'members'); await p.fill('#fMember [name=name]', 'Karim'); await p.click('#fMember button');
      assert((await p.locator('#fExp input[name=share]').count()) === 4);
      await p.click('[data-act=lang]');
      assert((await text(p, 'h1')).includes('Hisab-Nikash'));
    });
    await check('local: loan partial repayment then full', async () => {
      await p.click('[data-view=loans]');
      assert((await text(p, '.llist')).includes('400'));
      await p.fill('[data-loan] input[name=amt]', '150'); await p.click('[data-loan] button.primary');
      assert((await text(p, '.llist')).includes('250'));
      await p.click('[data-act=loanDone]');
      await p.click('.chip.tab:has(input[value=done])');
      assert((await text(p, '.llist')).includes('Fully repaid'));
    });
    await check('local: export then import keeps groups', async () => {
      await p.click('[data-act=menu]'); const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-act=export]')]);
      const file = await dl.path();
      await p.click('[data-view=groups]');
      await p.click('.gcard'); await p.click('[data-act=delGroup]');
      assert((await p.locator('.gcard').count()) === 0);
      await p.setInputFiles('#imp', file); await p.waitForSelector('.gcard');
    });
    await check('local: no page errors', async () => assert.deepStrictEqual(errs, []));
    await ctx.close();
  }

  // ---- cloud mode ----
  {
    const ctx = await browser.newContext();
    const p = await ctx.newPage(); p.setDefaultTimeout(6000); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
    await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: "window.HISAB_CONFIG={supabaseUrl:'http://fake',supabaseKey:'k'};" }));
    await p.addInitScript(FAKE_SUPABASE);
    await p.addInitScript(v => { if (!localStorage.getItem('hisab-nikash-v1')) localStorage.setItem('hisab-nikash-v1', JSON.stringify(v)); }, V1);
    await p.goto(URL);
    await check('cloud: shows login, wrong code rejected, right code logs in', async () => {
      await p.fill('#fEmail [name=email]', 'me@example.com'); await p.click('#fEmail button');
      await p.waitForSelector('#fVerify');
      await p.fill('#fVerify [name=code]', '000000'); await p.click('#fVerify button.primary');
      await p.waitForSelector('#fVerify');
      assert((await text(p, '[role=status]')).includes('কোডটি মেলেনি'));
      await p.fill('#fVerify [name=code]', '123456'); await p.click('#fVerify button.primary');
      await p.waitForSelector('#fGroup');
    });
    await check('cloud: old local data can be uploaded, ids remapped, balances preserved', async () => {
      await openAcc(p, 'upload'); await p.click('[data-act=upload]');
      await p.waitForSelector('.gcard');
      const t = await text(p, '.glist'); assert(t.includes('Old flat'));
      await p.click('.gcard');
      const b = await text(p, '.ledger'); assert(b.includes('১,৬০০'), b);
      const db = await p.evaluate(() => ({ loans: window.__DB.loans.length, members: window.__DB.group_members.filter(m => m.user_id).length }));
      assert.strictEqual(db.loans, 1); assert.strictEqual(db.members, 1);
      const paid = await p.evaluate(() => window.__DB.loans[0].paid); assert.strictEqual(paid, 100);
    });
    await check('cloud: create group, first name is me, others get invite codes', async () => {
      await p.click('[data-act=nav][data-view=groups]');
      await openAcc(p, 'newGroup'); await p.fill('#fGroup [name=name]', 'Trip'); await p.fill('#fGroup [name=members]', 'Me, Anis, Bela');
      await p.click('#fGroup button.primary');
      await p.waitForSelector('#fExp', { state: 'attached' });
      assert((await p.locator('.code').count()) === 2);
      assert((await p.locator('#fExp .chip:has(input[name=payer]:checked)').textContent()).trim() === 'Me');
    });
    await check('cloud: expense with receipt uploads to storage and shows via signed url', async () => {
      await openAcc(p, 'newExp'); await p.fill('#fExp [name=desc]', 'Hotel'); await p.fill('#fExp [name=amount]', '900');
      await p.setInputFiles('#fExp [name=photo]', { name: 'r.png', mimeType: 'image/png', buffer: PNG });
      await p.click('#fExp button.primary');
      await p.waitForSelector('[data-act=photo]');
      const files = await p.evaluate(() => Object.keys(window.__files));
      assert(files.length === 1 && files[0].endsWith('.jpg'), JSON.stringify(files));
      await p.click('[data-act=photo]'); await p.waitForSelector('[data-photo-slot] img');
      const t = await text(p, '.ledger'); assert(t.includes('Me') && t.includes('৬০০'), t);
    });
    await check('cloud: join with invite code; wrong code shows error', async () => {
      await p.evaluate(() => { const gid = crypto.randomUUID(), mid = crypto.randomUUID();
        window.__DB.groups.push({ id: gid, name: 'Seeded', created_by: 'other', created_at: '00000001' });
        window.__DB.group_members.push({ id: mid, group_id: gid, user_id: null, name: 'Guest', invite_code: 'abc123' }); });
      await p.evaluate(() => window.__DB.loans.push({ id: crypto.randomUUID(), owner_id: 'someone', lender_name: 'X', borrower_name: 'Me', amount: 70, paid: 0, due: null, note: '', created_at: '00000099' }));
      await p.click('[data-act=nav][data-view=groups]');
      await openAcc(p, 'join'); await p.fill('#fJoin [name=code]', 'wrong'); await p.click('#fJoin button');
      await p.waitForSelector('[role=status]:has-text("কোডটি সঠিক নয়")');
      await p.fill('#fJoin [name=code]', 'abc123'); await p.click('#fJoin button');
      await p.waitForSelector('h2.gtitle:has-text("Seeded")');
    });
    await check('cloud: non-owner cannot see delete-group button', async () => {
      assert((await p.locator('[data-act=delGroup]').count()) === 0);
    });
    await check('cloud: loan owner sees actions, counterparty view is read-only', async () => {
      await p.click('[data-view=loans]');
      const ro = await text(p, '.lcard:has-text("X")'); assert(ro.includes('শুধু দেখা যাবে') && !ro.includes('মুছুন'), ro);
      const mine = await text(p, '.lcard:has-text("Salma")'); assert(mine.includes('ফেরত নিন'), mine);
    });
    await check('cloud: logout returns to login and clears data', async () => {
      await p.click('[data-act=menu]'); await p.click('[data-act=logout]'); await p.waitForSelector('#fEmail');
    });
    await check('cloud: no page errors', async () => assert.deepStrictEqual(errs, []));
    await ctx.close();
  }

  await browser.close(); server.kill();
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  process.exit(failures ? 1 : 0);
})();
