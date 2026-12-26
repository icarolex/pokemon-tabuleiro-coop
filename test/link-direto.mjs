// Teste com DOIS navegadores: anfitrião cria sala Uno com nome, convidado
// abre o link direto (/entrar?codigo=, o mesmo do QR), digita o nome e
// cai na sala uma vez só; roster/nomes batem nos dois, começar funciona,
// refresh do convidado volta pro mesmo lugar com o mesmo nome.
// Uso: node test/link-direto.mjs [pastaDasFotos]
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('/opt/muse/assets/spaces/ts-runtime/dist/node_modules/playwright-core');
const EXE = process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell';
const PORT = 18767;
const BASE = `http://127.0.0.1:${PORT}`;
const FOTOS = process.argv[2] || '/tmp/pokemon-link-direto';
mkdirSync(FOTOS, { recursive: true });
const assert = (c, m) => { if (!c) throw new Error('FALHOU: ' + m); console.log('  ok -', m); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const srv = spawn('node', ['server.js'], { cwd: new URL('..', import.meta.url).pathname,
  env: { ...process.env, PORT }, stdio: 'pipe' });
let browser;
try {
  for (let i = 0; i < 50; i++) {
    try { const s = await (await fetch(BASE + '/saude')).json(); if (s.ok && s.jogo) break; } catch (e) {}
    await sleep(200);
  }
  browser = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] });
  const erros = [];
  const mk = async nome => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const pg = await ctx.newPage();
    pg.on('pageerror', e => erros.push(nome + ': ' + e.message));
    pg.on('console', m => { if (m.type() === 'error' && !/fonts\.googleapis|Failed to load resource/.test(m.text())) erros.push(nome + ' console: ' + m.text()); });
    return { ctx, pg };
  };
  const host = await mk('anfitriao'), guest = await mk('convidado');

  // anfitrião: abre o jogo servido pelo relay, põe o nome e cria a sala
  await host.pg.goto(BASE + '/');
  await host.pg.click('button[onclick="chooseGame(\'uno\')"]');
  await host.pg.locator('button:has-text("ONLINE NA REDE"):visible').first().click();
  await host.pg.fill('#playerNameInput', 'Alex');
  await host.pg.click('button:has-text("CRIAR SALA")');
  await host.pg.waitForFunction(() => /^[A-Z0-9]{5}$/.test(document.getElementById('onlineCodeShow').textContent), null, { timeout: 10000 });
  const codigo = await host.pg.textContent('#onlineCodeShow');
  const link = await host.pg.evaluate(() => roomLink());
  assert(link === 'https://pokemon-tabuleiro-coop.onrender.com/entrar?codigo=' + codigo,
    'QR/link aponta pro relay /entrar?codigo=' + codigo);
  const rosterHost0 = await host.pg.evaluate(() => rosterRealList().map(e => e.nome));
  assert(JSON.stringify(rosterHost0) === '["Alex"]', 'anfitrião sozinho na sala como Alex: ' + rosterHost0);

  // convidado: abre o link direto (mesmo caminho, servidor local de teste)
  await guest.pg.goto(`${BASE}/entrar?codigo=${codigo}`);
  await guest.pg.waitForSelector('#inviteBox', { state: 'visible', timeout: 10000 });
  const convite = await guest.pg.evaluate(() => ({
    codigo: document.getElementById('inviteCodeLbl').textContent,
    lobbyVisivel: document.getElementById('onlineLobby').style.display !== 'none',
  }));
  assert(convite.codigo === codigo && !convite.lobbyVisivel,
    'link direto cai na tela de nome da sala ' + codigo + ', sem menu/copiar código');
  await guest.pg.screenshot({ path: FOTOS + '/01-convidado-tela-nome.png' });
  await guest.pg.fill('#inviteNameInput', 'Maria Clara');
  await guest.pg.locator('button:has-text("ENTRAR NA SALA"):visible').first().click();
  await guest.pg.waitForFunction(() => NET.codigo && roomPresentCount() === 2, null, { timeout: 10000 });
  await host.pg.waitForFunction(() => roomPresentCount() === 2, null, { timeout: 10000 });
  const nomes = async pg => pg.evaluate(() => rosterRealList().map(e => e.nome));
  const [nh, ng] = [await nomes(host.pg), await nomes(guest.pg)];
  assert(JSON.stringify(nh) === '["Alex","Maria Clara"]', 'roster do anfitrião: ' + nh);
  assert(JSON.stringify(ng) === '["Alex","Maria Clara"]', 'roster do convidado: ' + ng);
  await host.pg.screenshot({ path: FOTOS + '/02-anfitriao-sala-nomes.png' });
  await guest.pg.screenshot({ path: FOTOS + '/03-convidado-sala-nomes.png' });

  // anfitrião começa: nomes na partida (Uno), sem Convidado/Anfitrião
  await host.pg.click('#onlineStartBtn');
  await host.pg.waitForFunction(() => typeof U !== 'undefined' && U && U.players.length >= 2, null, { timeout: 15000 });
  await guest.pg.waitForFunction(() => typeof U !== 'undefined' && U && U.players.length >= 2, null, { timeout: 15000 });
  const mesa = async pg => pg.evaluate(() => U.players.filter(p => p.humano != null).map(p => p.name));
  const [mh, mg] = [await mesa(host.pg), await mesa(guest.pg)];
  assert(mh.includes('Maria Clara') && !mh.includes('Convidado'), 'mesa do anfitrião com nome: ' + mh);
  assert(mg.includes('Alex') && !mg.includes('Anfitrião'), 'mesa do convidado com nome: ' + mg);
  await guest.pg.screenshot({ path: FOTOS + '/04-convidado-uno-nomes.png' });

  // refresh do convidado no mesmo link: volta pro mesmo lugar/nome, sem dobrar
  await guest.pg.reload();
  await guest.pg.waitForFunction(c => NET.codigo === c && NET.papel === 1, codigo, { timeout: 15000 });
  await sleep(800);
  const depois = await host.pg.evaluate(() => ({ presentes: roomPresentCount(), nomes: rosterRealList().map(e => e.nome) }));
  assert(depois.presentes === 2 && JSON.stringify(depois.nomes) === '["Alex","Maria Clara"]',
    'refresh do convidado: mesmo lugar, sem dobrar: ' + JSON.stringify(depois));
  const nomeSalvo = await guest.pg.evaluate(() => localStorage.getItem('pokemon-nome'));
  assert(nomeSalvo === 'Maria Clara', 'nome salvo no aparelho do convidado');

  // entrada manual por código continua: terceiro aparelho, sala de damas
  const host2 = await mk('anfitriao2'), guest2 = await mk('convidado2');
  await host2.pg.goto(BASE + '/');
  await host2.pg.click('button[onclick="chooseGame(\'damas\')"]');
  await host2.pg.locator('button:has-text("NORMAL"):visible').first().click();
  await host2.pg.locator('button:has-text("ONLINE NA REDE"):visible').first().click();
  await host2.pg.fill('#playerNameInput', 'Alex');
  await host2.pg.click('button:has-text("CRIAR SALA")');
  await host2.pg.waitForFunction(() => /^[A-Z0-9]{5}$/.test(document.getElementById('onlineCodeShow').textContent), null, { timeout: 10000 });
  const codigo2 = await host2.pg.textContent('#onlineCodeShow');
  await guest2.pg.goto(BASE + '/');
  await guest2.pg.click('button[onclick="chooseGame(\'damas\')"]');
  await guest2.pg.locator('button:has-text("NORMAL"):visible').first().click();
  await guest2.pg.locator('button:has-text("ONLINE NA REDE"):visible').first().click();
  await guest2.pg.fill('#playerNameInput', 'Beto');
  await guest2.pg.fill('#onlineCodeInput', codigo2);
  await guest2.pg.locator('button:has-text("ENTRAR NA SALA"):visible').first().click();
  await guest2.pg.waitForFunction(() => NET.codigo && roomPresentCount() === 2, null, { timeout: 10000 });
  await host2.pg.waitForFunction(() => roomPresentCount() === 2, null, { timeout: 10000 });
  const nm2 = await nomes(host2.pg);
  assert(JSON.stringify(nm2) === '["Alex","Beto"]', 'entrada manual por código com nomes: ' + nm2);

  assert(erros.length === 0, 'sem erros de console/página' + (erros.length ? ': ' + erros.join(' | ') : ''));
  console.log('\nTodos os testes de link direto passaram ✅  fotos em ' + FOTOS);
} finally {
  if (browser) await browser.close();
  srv.kill();
}
