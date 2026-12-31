// Runs the Part C test matrix in Chrome against the PHP app and real MySQL.
// Usage (from the project folder, app on 127.0.0.1:8080, empty database):
//   npm i playwright-core && node tests/browser_matrix.mjs
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8080/';
const SHOTS = 'evidence/screenshots';
fs.mkdirSync(SHOTS, { recursive: true });
const sql = (q) => execFileSync('docker', ['exec', 'sia01-mysql', 'mysql', '-uroot', '-N', '-B', 'sia01_admin', '-e', q], { encoding: 'utf8' }).trim();
const num = (q) => Number(sql(q));
const admins = () => num('SELECT COUNT(*) FROM admins');
const resets = () => num('SELECT COUNT(*) FROM password_resets');
const events = (e) => num(`SELECT COUNT(*) FROM audit_log WHERE event='${e}'`);
const hashOf = (e) => sql(`SELECT SHA2(password_hash,256) FROM admins WHERE email='${e}'`); // compared, never printed

const A = 'ralph.test@university.example';
const P1 = 'StrongPass123!', P2 = 'NewStrongPass456!', P3 = 'AnotherPass789!';
const GENERIC = 'Invalid email or password.';
const rows = [];
const browser = await chromium.launch({ channel: 'chrome' });
const newCtx = () => browser.newContext({ viewport: { width: 1000, height: 640 } });
let ctx = await newCtx();
let page = await ctx.newPage();

const shot = (name, full = false) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full });
const flash = async () => (await page.locator('.flash').allInnerTexts()).join(' | ').replace(/\s+/g, ' ').trim();
const loggedIn = async () => { // separate request, so the page on screen stays put
    const r = await ctx.request.get(BASE + 'admin.php', { maxRedirects: 0 });
    return r.status() === 200;
};
// Fill and submit the main form; returns the status of the POST itself.
async function submit(path, fields, { noValidate = false, dropCsrf = false } = {}) {
    if (path) await page.goto(BASE + path);
    const form = page.locator('main form');
    await form.evaluate((f, o) => { f.noValidate = o.noValidate; if (o.dropCsrf) f.querySelector('[name=csrf]').remove(); }, { noValidate, dropCsrf });
    for (const [k, v] of Object.entries(fields)) await form.locator(`[name=${k}]`).fill(v);
    const [res] = await Promise.all([page.waitForResponse((r) => r.request().method() === 'POST'), form.locator('button').click()]);
    await page.waitForLoadState();
    return res.status();
}
const signup = (e, p, o) => submit('signup.php', { email: e, password: p, confirm_password: p }, o);
const login = (e, p, o) => submit('login.php', { email: e, password: p }, o);
const where = () => new URL(page.url()).pathname;
function record(id, name, ok, observed) {
    rows.push({ id, name, result: ok ? 'PASS' : 'FAIL', observed });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}  ${name}\n      ${observed}`);
}

await page.goto(BASE); // first request creates the tables
if (admins() !== 0) throw new Error('Start with an empty database.');
let s, b, h, m;

s = await signup(A, P1); m = await flash(); await shot('01-signup-ok');
record('1', 'Valid signup', s === 302 && where() === '/login.php' && admins() === 1 && events('admin_signup') === 1,
    `POST ${s} to ${where()}, "${m}" admins 0 to ${admins()}, admin_signup events ${events('admin_signup')}`);

s = await signup('weak.test@university.example', 'onlyletterslong'); m = await flash(); await shot('02a-weak-password');
let s2 = await signup('someone@gmail.example', P1), m2 = await flash(); await shot('02b-wrong-domain');
record('2', 'Weak password / wrong domain', s === 200 && s2 === 200 && admins() === 1 && m.includes('digit') && m2.includes('@university.example'),
    `weak: ${s} "${m}" domain: ${s2} "${m2}" admins still ${admins()}`);

h = hashOf(A); s = await signup(A, P3); m = await flash(); await shot('03-duplicate');
record('3', 'Duplicate signup', m.includes('already registered') && admins() === 1 && hashOf(A) === h,
    `${s} "${m}" admins ${admins()}, stored hash unchanged ${hashOf(A) === h}`);

b = await loggedIn(); s = await page.goto(BASE + 'admin.php').then(() => 0); m = await flash(); await shot('07-admin-no-login');
record('7', 'admin.php without login', !b && where() === '/login.php' && m.includes('Please log in'), `redirected to ${where()}, "${m}"`);

b = events('login_failure'); s = await login(A, 'WrongPass123!'); m = await flash(); await shot('05-wrong-password');
record('5', 'Wrong password', m === GENERIC && !(await loggedIn()) && events('login_failure') === b + 1,
    `${s} "${m}" logged in ${await loggedIn()}, login_failure ${b} to ${events('login_failure')}`);

s2 = await login('nobody@university.example', P1); m2 = await flash(); await shot('06-unknown-email');
record('6', 'Unknown email', m2 === m && s2 === s && !(await loggedIn()), `${s2} "${m2}" same text and status as case 5, logged in ${await loggedIn()}`);

b = events('login_failure'); s = await login("' OR '1'='1' -- ", "' OR '1'='1", { noValidate: true }); m = await flash(); await shot('13-sql-injection');
record('13', 'SQL injection in login email', m === GENERIC && !(await loggedIn()) && admins() === 1,
    `${s} "${m}" logged in ${await loggedIn()}, admins ${admins()}, login_failure ${b} to ${events('login_failure')}`);

const sid = async () => (await ctx.cookies()).find((c) => c.name === 'PHPSESSID')?.value;
const before = await sid(); s = await login(A, P1); await shot('04-dashboard', true);
record('4', 'Correct login', s === 302 && where() === '/admin.php' && events('login_success') === 1 && before !== await sid(),
    `POST ${s} to ${where()}, login_success ${events('login_success')}, session ID changed ${before !== await sid()}`);

[s] = await Promise.all([page.waitForResponse((r) => r.request().method() === 'POST').then((r) => r.status()), page.click('button.link')]);
await page.waitForLoadState(); await page.goto(BASE + 'admin.php'); m = await flash(); await shot('14-after-logout');
record('14', 'Logout, then admin.php', where() === '/login.php' && events('logout') === 1, `logout POST ${s}, admin.php sent me to ${where()}, logout events ${events('logout')}`);

const link = () => page.locator('.flash a').getAttribute('href');
s = await submit('forgot.php', { email: A }); m = await page.locator('p.flash').innerText(); await shot('08-forgot-known');
const used = await link();
const row = sql('SELECT LENGTH(token_hash), used_at IS NULL, TIMESTAMPDIFF(MINUTE, created_at, expires_at) FROM password_resets').split('\t');
const rawStored = num(`SELECT COUNT(*) FROM password_resets WHERE token_hash='${used.split('=')[1]}'`);
record('8', 'Forgot password, known address', resets() === 1 && row.join() === '64,1,30' && rawStored === 0,
    `${s} "${m}" reset rows 0 to ${resets()}, hash length ${row[0]}, unused, expires in ${row[2]} min, raw token stored: ${rawStored ? 'yes' : 'no'}`);

s2 = await submit('forgot.php', { email: 'nobody@university.example' }); m2 = await page.locator('p.flash').innerText(); await shot('09-forgot-unknown');
record('9', 'Forgot password, unknown address', m2 === m && resets() === 1, `${s2} same public message ${m2 === m}, reset rows still ${resets()}, teaching link shown ${await page.locator('.flash a').count() > 0}`);

const reset = async (l, p) => { await page.goto(BASE + l); return submit(null, { password: p, confirm_password: p }); };
h = hashOf(A); s = await reset(used, P2); m = await flash(); await shot('10a-reset-ok');
const usedAt = num('SELECT COUNT(*) FROM password_resets WHERE used_at IS NOT NULL');
await login(A, P1); const oldFails = !(await loggedIn());
await login(A, P2); await shot('10b-login-new-password', true); const newWorks = await loggedIn();
record('10', 'Valid reset', s === 302 && hashOf(A) !== h && usedAt === 1 && oldFails && newWorks,
    `POST ${s}, "${m}" hash changed ${hashOf(A) !== h}, used_at set ${usedAt === 1}, old password rejected ${oldFails}, new password works ${newWorks}`);

await ctx.close(); ctx = await newCtx(); page = await ctx.newPage();
h = hashOf(A); s = await reset(used, P3); m = await flash(); await shot('11-reuse-link');
record('11', 'Reuse the same reset link', m.includes('invalid or has expired') && hashOf(A) === h, `${s} "${m}" hash unchanged ${hashOf(A) === h}`);

await submit('forgot.php', { email: A }); const old = await link();
sql("UPDATE password_resets SET expires_at='2020-01-01 00:00:00' WHERE used_at IS NULL");
h = hashOf(A); s = await reset(old, P3); m = await flash(); await shot('15-expired-link');
record('15', 'Expired reset link', m.includes('invalid or has expired') && hashOf(A) === h, `${s} "${m}" hash unchanged ${hashOf(A) === h}`);

b = [admins(), num('SELECT COUNT(*) FROM audit_log')].join();
s = await signup('nocsrf@university.example', P1, { dropCsrf: true }); await shot('12-no-csrf');
record('12', 'Form without CSRF token', s === 419 && b === [admins(), num('SELECT COUNT(*) FROM audit_log')].join(),
    `HTTP ${s}, "${await page.innerText('body')}" admins and audit rows unchanged`);

// Extra probes for the security review. These report behaviour; they are not pass/fail.
console.log('\nPROBES');
await login(A, P2);
const other = await newCtx(); const keep = [ctx, page]; ctx = other; page = await other.newPage();
await submit('forgot.php', { email: A }); const l1 = await link();
await submit('forgot.php', { email: A }); const l2 = await link();
await reset(l1, P3);
[ctx, page] = keep;
const stale = await loggedIn();
const secondLink = await (async () => { ctx = other; page = await other.newPage(); return reset(l2, P2); })();
[ctx, page] = keep;
const ms = async (email) => {
    const t = [];
    for (let i = 0; i < 15; i++) {
        const html = await (await other.request.get(BASE + 'login.php')).text();
        const csrf = html.match(/name="csrf" value="(\w+)"/)[1], t0 = performance.now();
        await other.request.post(BASE + 'login.php', { form: { csrf, email, password: 'WrongPass123!' } });
        t.push(performance.now() - t0);
    }
    return t.sort((x, y) => x - y)[7].toFixed(0);
};
const probes = {
    oldSessionStillOpenAfterReset: stale,
    secondOutstandingLinkStillWorks: secondLink === 302,
    medianMsWrongPassword: await ms(A),
    medianMsUnknownEmail: await ms('nobody@university.example'),
    schemaSqlStatus: (await other.request.get(BASE + 'schema.sql')).status(),
};
console.log(probes);
rows.sort((x, y) => x.id - y.id);
fs.writeFileSync('evidence/browser-matrix.json', JSON.stringify({ rows, probes }, null, 2));
await browser.close();
const bad = rows.filter((r) => r.result !== 'PASS').length;
console.log(`\n${rows.length - bad} of ${rows.length} cases passed.`);
process.exit(bad ? 1 : 0);
