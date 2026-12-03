/**
 * UI end-to-end walkthrough of the acceptance scenario (Grasielli / mother) on a fresh database.
 * Stack under test: the production build (dist/) + the SQL migrations, served through the local
 * Supabase stand-in (scripts/local-supabase.ts) on a local Postgres.
 * Requires: npm run build, a local Postgres (see scripts/sql-reset.sh) and Playwright (global install).
 * Usage: npm run test:e2e
 */
const { spawn, execFileSync, execSync } = require('node:child_process');
const { mkdtempSync, readFileSync, existsSync } = require('node:fs');
const { join, extname, normalize } = require('node:path');
const http = require('node:http');
const os = require('node:os');
const PW = process.env.PW || execSync('npm root -g').toString().trim() + '/playwright';
const { chromium } = require(PW);
const assert = require('node:assert/strict');
const SP = mkdtempSync(join(os.tmpdir(), 'ff-e2e-'));
const B = 'http://localhost:3199';
const SUPA = 'http://localhost:54399';

execFileSync('bash', ['scripts/sql-reset.sh'], { stdio: 'ignore' });
const supa = spawn(process.execPath, ['scripts/local-supabase.ts'], { env: { ...process.env, PORT: '54399' }, stdio: 'inherit' });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const web = http.createServer((req, res) => {
  let p = normalize(decodeURIComponent(new URL(req.url, B).pathname)).replace(/^(\.\.[/\\])+/, '');
  if (p === '/') p = '/index.html';
  const f = join(__dirname, '..', 'dist', p);
  if (!existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
}).listen(3199);
const stop = () => { supa.kill(); web.close(); };

(async () => {
  await new Promise((r) => setTimeout(r, 1200));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const sheet = () => page.locator('.sheet').last();
  const field = (label) => sheet().getByLabel(label, { exact: true });
  const save = async (name = 'Salvar') => { await sheet().locator('.sheet-foot').getByRole('button', { name }).click(); await page.waitForSelector('.sheet', { state: 'detached' }); };

  await page.goto(B);
  // first run: connect to "Supabase" (bad key rejected first)
  await page.getByLabel('Project URL').fill('nota-url');
  await page.getByLabel('Chave anon public').fill('local-development-anon-key');
  await page.getByRole('button', { name: 'Conectar' }).click();
  await page.getByText('URL inválida').waitFor();
  await page.getByLabel('Project URL').fill(SUPA);
  await page.getByRole('button', { name: 'Conectar' }).click();
  // sign up
  await page.getByRole('button', { name: 'Criar uma nova conta' }).click();
  await page.getByLabel('Seu nome').fill('Grasielli');
  await page.getByLabel('E-mail').fill('g@familia.app');
  await page.getByLabel('Senha').fill('segredo123');
  await page.getByRole('button', { name: 'Criar conta' }).click();
  // onboarding: create the family space
  await page.getByLabel('Nome da família (opcional)').fill('Família Teste');
  await page.getByRole('button', { name: 'Criar espaço da família' }).click();
  await page.waitForSelector('.main');
  // a session survives reload
  await page.reload();
  await page.waitForSelector('.main');

  // 1. people
  for (const name of ['Grasielli', 'Mãe']) {
    await page.goto(B + '/#/pessoas');
    await page.getByRole('button', { name: /Nova pessoa|Cadastrar pessoa/ }).first().click();
    await field('Nome').fill(name);
    await save();
  }
  // 2/3. accounts
  async function account(inst, name, userName) {
    await page.goto(B + '/#/contas');
    await page.getByRole('button', { name: /Nova conta|Cadastrar conta/ }).first().click();
    await field('Banco / instituição').fill(inst);
    await field('Nome da conta').fill(name);
    await field('Titular (dono legal)').selectOption({ label: 'Grasielli' });
    await sheet().getByRole('button', { name: userName, exact: true }).click();
    await field('Saldo inicial').fill(inst === 'Sicredi' ? '10.000,00' : '0');
    await field('Data de referência').fill('2026-11-01');
    await save();
  }
  await account('Sicredi', 'Pessoal', 'G Grasielli');
  await account('Bradesco', 'Da mãe', 'M Mãe');

  // 4. expenses by mother on Bradesco (responsible suggested automatically)
  await page.goto(B + '/#/lancamentos');
  for (const [desc, val] of [['Mercado', '2.000,00'], ['Farmácia', '3.000,00']]) {
    await page.getByRole('button', { name: 'Novo', exact: true }).click();
    await field('Valor').fill(val);
    await field('Descrição').fill(desc);
    await field('Data').fill('2026-11-10');
    await field('Conta').selectOption({ label: 'Bradesco · Da mãe' });
    const resp = await field('Responsável pelo gasto').locator('option:checked').textContent();
    if (resp !== 'Mãe') errors.push('suggestion failed: ' + resp);
    await save('Registrar');
  }
  // 5. transfer Sicredi -> Bradesco covering mother's expenses
  await page.getByRole('button', { name: 'Novo', exact: true }).click();
  await sheet().getByRole('tab', { name: 'Transferência' }).click();
  await field('Valor').fill('5.000,00');
  await field('Data').fill('2026-11-15');
  await field('De (origem)').selectOption({ label: 'Sicredi · Pessoal' });
  await field('Para (destino)').selectOption({ label: 'Bradesco · Da mãe' });
  await field('Tipo de transferência').selectOption('expense_coverage');
  const funder = await field('Quem enviou / financiou').locator('option:checked').textContent();
  const benef = await field('Despesas de quem?').locator('option:checked').textContent();
  if (funder !== 'Grasielli' || benef !== 'Mãe') errors.push(`transfer suggestions wrong: ${funder} / ${benef}`);
  await save('Registrar');

  // 6. balances
  await page.goto(B + '/#/contas');
  await page.waitForTimeout(400);
  const balances = await page.locator('.tile-balance').allTextContents();
  // 7-10 dashboard (Nov 2026)
  await page.goto(B + '/#/painel');
  await page.getByRole('button', { name: 'Anterior' }).click();
  await page.waitForTimeout(600);
  const stats = await page.locator('.stat-value').allTextContents();
  await page.screenshot({ path: SP + '/e2e-dashboard.png' });
  await page.goto(B + '/#/acertos');
  await page.waitForTimeout(600);
  const owed = await page.locator('.flow-arrow b').allTextContents();
  await page.screenshot({ path: SP + '/e2e-acertos.png', fullPage: true });
  // invite code for a second family member
  await page.goto(B + '/#/ajustes');
  await page.getByRole('button', { name: 'Gerar código de convite' }).click();
  const code = (await page.getByLabel('Código de convite').textContent()).trim();
  if (!/^[A-Z0-9]{8}$/.test(code)) errors.push('bad invite code ' + code);
  // phone layout smoke check
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(B + '/#/painel');
  await page.waitForTimeout(500);
  await page.screenshot({ path: SP + '/e2e-iphone.png' });
  await browser.close();
  const norm = (a) => a.map((t) => t.replace(/\s/g, ' ').trim());
  [balances, stats, owed].forEach((a) => a.splice(0, a.length, ...norm(a)));
  assert.deepEqual(errors, []);
  assert.deepEqual(balances, ['R$ 0,00', 'R$ 5.000,00'], 'Bradesco 0 / Sicredi 5.000');
  assert.deepEqual(stats, ['R$ 5.000,00', 'R$ 0,00', 'R$ 5.000,00', '-R$ 5.000,00'], 'balance, income, expense, result');
  assert.deepEqual(owed, ['R$ 5.000,00'], 'mother owes Grasielli 5.000 (funded once)');
  console.log('E2E OK — screenshots in ' + SP);
  stop();
})().catch((e) => { console.error('FAIL', e.message); stop(); process.exit(1); });
