// Online 2 clientes: Normal esvazia a cava sem reiniciar (sem reembaralhar
// descarte, sem carta nova, total constante) e NÃO fecha na hora: segue
// com as mãos, +2/+4 com cava vazia compram 0 sem travar (+4 pula), e só
// fecha no pódio quando todos passam em sequência sem conseguir jogar.
// Comprar carta não anuncia se dá/não dá pra jogar. Super infinito.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('/opt/muse/assets/spaces/ts-runtime/dist/node_modules/playwright-core');
const EXE = process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell';
const PORT = 18768, BASE = `http://127.0.0.1:${PORT}`;
const FOTOS = process.argv[2] || '/tmp/uno-monte';
mkdirSync(FOTOS, { recursive: true });
const assert = (c, m) => { if (!c) throw new Error('FALHOU: ' + m); console.log('  ok -', m); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const srv = spawn('node', ['server.js'], { cwd: process.env.HOME + '/workspace/pokemon-tabuleiro-coop',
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

  // simulação unitária na página do jogo: Normal x Super com monte vazio
  await host.pg.goto(BASE + '/');
  const unit = await host.pg.evaluate(() => {
    const mkCards = n => Array.from({length:n},(_,i)=>({id:9000+i,type:'fire',kind:'num',val:1,poke:25,pose:0}));
    const out = {};
    U = {players:[{name:'A',hand:[],shouted:false}],deck:[],discard:mkCards(30),superMode:false,passStreak:[]};
    out.normalGot = unoDrawCards(0,2).length;
    out.normalDeck = U.deck.length; out.normalDiscard = U.discard.length;
    U = {players:[{name:'A',hand:[],shouted:false}],deck:[],discard:mkCards(30),superMode:true,passStreak:[]};
    out.superGot = unoDrawCards(0,2).length;
    out.superDeck = U.deck.length; out.superDiscard = U.discard.length;
    U = null;
    return out;
  });
  assert(unit.normalGot === 0 && unit.normalDeck === 0 && unit.normalDiscard === 30,
    'Normal monte vazio: compra 0, descarte intacto (30), sem reiniciar: ' + JSON.stringify(unit));
  assert(unit.superGot === 2 && unit.superDeck > 0,
    'Super monte vazio: reembaralha/completa e compra 2, monte volta a ' + unit.superDeck);

  // simulação: Rocket/Pokébola/PEGUEI com cava vazia compram 0 sem travar,
  // jogar carta zera a sequência de passes e o Top 3 já fechado se mantém
  const sim = await host.pg.evaluate(async () => {
    const orig = { renderUno, unoBanner, sfx, toast, flyUnoCard, flyUnoCards, endUno, finishUnoTurn };
    renderUno = () => {}; unoBanner = () => {}; sfx = () => {}; toast = () => {};
    flyUnoCard = async () => {}; flyUnoCards = async () => {};
    endUno = (w, r) => { U.over = true; U.endReason = r; U.ranking = unoRanking(); };
    finishUnoTurn = next => { U.turn = next; U.drawnId = null; };
    const card = (id, type, kind, val = null) => ({ id, type, kind, val, poke: 25, pose: 0 });
    const player = (name, hand) => ({ name, hand, isCPU: false, avatar: 25, shouted: false, eliminated: false, place: null, outReason: null });
    const base = () => ({ deck: [], discard: [card(1, 'electric', 'num', 5)], curType: 'electric', dir: 1, turn: 0, viewer: 0,
      busy: false, over: false, superMode: false, placements: [], elimOrder: [], ranking: null, passStreak: [],
      drawnId: null, pendingDraw: null, selIds: [], msg: '', revealed: true });
    const out = {};
    // Rocket com cava vazia: ninguém compra, sequência de passes zera
    U = { ...base(), passStreak: [1, 2], players: [
      player('A', [card(2, 'electric', 'rocket'), card(3, 'water', 'num', 1), card(4, 'water', 'num', 2)]),
      player('B', [card(5, 'water', 'num', 3), card(6, 'water', 'num', 4)]),
      player('C', [card(7, 'grass', 'num', 3), card(8, 'grass', 'num', 4)]) ] };
    await playUnoCards(0, [U.players[0].hand[0]], null, null);
    out.rocketMaos = U.players.map(p => p.hand.length);
    out.rocketStreak = U.passStreak.length; out.rocketTurn = U.turn; out.rocketOver = U.over;
    // Pokébola com cava vazia: captura nenhuma, vez anda
    U = { ...base(), discard: [card(11, 'water', 'num', 5)], curType: 'water', players: [
      player('A', [card(12, 'water', 'pokebola'), card(13, 'fire', 'num', 1), card(14, 'fire', 'num', 2)]),
      player('B', [card(15, 'grass', 'num', 3), card(16, 'grass', 'num', 4)]) ] };
    await playUnoCards(0, [U.players[0].hand[0]], null, null);
    out.pokeMaos = U.players.map(p => p.hand.length);
    out.pokeTurn = U.turn; out.pokeOver = U.over;
    // PEGUEI (+2 de castigo) com cava vazia compra 0
    out.pegueiGot = unoDrawCards(1, 2).length;
    // 1º já fechou (Top 3): restantes passam em sequência e fecha por menos cartas
    U = { ...base(), discard: [card(21, 'fire', 'num', 5)], curType: 'fire', placements: [2], players: [
      player('A', [card(22, 'water', 'num', 1), card(23, 'water', 'num', 2)]),
      player('B', [card(24, 'grass', 'num', 1), card(25, 'grass', 'num', 2), card(26, 'grass', 'num', 3)]),
      { ...player('C', []), eliminated: true, place: 1, outReason: 'win' } ] };
    out.pass1 = unoNotePass(0); out.over1 = U.over;
    out.pass2 = unoNotePass(1); out.over2 = U.over; out.ranking = U.ranking;
    U = null;
    ({ renderUno, unoBanner, sfx, toast, flyUnoCard, flyUnoCards, endUno, finishUnoTurn } = orig);
    return out;
  });
  assert(JSON.stringify(sim.rocketMaos) === '[2,2,2]' && sim.rocketStreak === 0 && sim.rocketTurn === 1 && !sim.rocketOver,
    'Rocket cava vazia: comprou 0 pra todos, zerou passes e a vez andou: ' + JSON.stringify(sim));
  assert(JSON.stringify(sim.pokeMaos) === '[2,2]' && sim.pokeTurn === 1 && !sim.pokeOver && sim.pegueiGot === 0,
    'Pokébola e PEGUEI com cava vazia: 0 cartas, sem travar');
  assert(sim.pass1 === false && !sim.over1 && sim.pass2 === true && sim.over2 && JSON.stringify(sim.ranking) === '[2,0,1]',
    'Top 3 mantido e restantes fecharam por menos cartas após todos passarem: ' + JSON.stringify(sim.ranking));

  // sala online Normal, 2 pessoas, sem computador
  await host.pg.click('button[onclick="chooseGame(\'uno\')"]');
  await host.pg.locator('button:has-text("ONLINE NA REDE"):visible').first().click();
  await host.pg.fill('#playerNameInput', 'Alex');
  await host.pg.evaluate(() => { NET.unoPeopleChoice = 2; NET.unoCpusChoice = 0; NET.unoSuperChoice = false; });
  await host.pg.click('button:has-text("CRIAR SALA")');
  await host.pg.waitForFunction(() => /^[A-Z0-9]{5}$/.test(document.getElementById('onlineCodeShow').textContent), null, { timeout: 10000 });
  const codigo = await host.pg.textContent('#onlineCodeShow');
  await guest.pg.goto(`${BASE}/entrar?codigo=${codigo}`);
  await guest.pg.waitForSelector('#inviteBox', { state: 'visible', timeout: 10000 });
  await guest.pg.fill('#inviteNameInput', 'Maria Clara');
  await guest.pg.locator('button:has-text("ENTRAR NA SALA"):visible').first().click();
  await host.pg.waitForFunction(() => roomPresentCount() === 2, null, { timeout: 10000 });
  await host.pg.evaluate(() => { NET.unoPeopleChoice = 2; NET.unoCpusChoice = 0; NET.unoSuperChoice = false; });
  await host.pg.click('#onlineStartBtn');
  await host.pg.waitForFunction(() => typeof U !== 'undefined' && U && U.players.length === 2, null, { timeout: 15000 });
  await guest.pg.waitForFunction(() => typeof U !== 'undefined' && U && U.players.length === 2, null, { timeout: 15000 });

  const estado = pg => pg.evaluate(() => ({
    superMode: U.superMode, deck: U.deck.length, discard: U.discard.length,
    maos: U.players.map(p => p.hand.length),
    total: U.deck.length + U.discard.length + U.players.reduce((s,p)=>s+p.hand.length,0),
    turn: U.turn, over: U.over, msg: U.msg, passStreak: (U.passStreak||[]).slice(),
  }));
  let e = await estado(host.pg);
  assert(!e.superMode && e.total === 115, 'online Normal começou: total 115 cartas, monte ' + e.deck);

  // simula partida longa: quase tudo já foi jogado (deck -> descarte, total igual)
  await host.pg.evaluate(() => {
    while (U.deck.length > 3) U.discard.push(U.deck.pop());
    // topo da cava jogável pra foto mostrar a tela logo após comprar
    const i = U.discard.findIndex(c => c.type === U.curType && c.kind === 'num');
    if (i >= 0) { const t = U.deck[U.deck.length-1]; U.deck[U.deck.length-1] = U.discard[i]; U.discard[i] = t; }
    U.turn = 1; U.busy = false; U.pendingDraw = null; U.drawnId = null; renderUno();
  });
  e = await estado(host.pg);
  const descarteAntes = e.discard;
  assert(e.deck === 3 && e.total === 115, 'cava em 3, descarte ' + e.discard + ', total continua 115');

  // convidado compra pelo clique no monte (fluxo real online)
  await guest.pg.waitForFunction(() => U && U.turn === NET.unoSeat && !U.busy, null, { timeout: 10000 });
  await guest.pg.click('#drawPile');
  await host.pg.waitForFunction(() => U.deck.length === 2 && !U.busy, null, { timeout: 10000 });
  await sleep(600);
  const msgs = [ (await estado(host.pg)).msg, (await estado(guest.pg)).msg ];
  assert(!msgs.some(m => /dá pra jogar|não deu/.test(m)),
    'comprar não anuncia se dá/não dá pra jogar: ' + JSON.stringify(msgs));
  await guest.pg.screenshot({ path: FOTOS + '/01-apos-comprar-sem-aviso.png' });
  e = await estado(host.pg);
  assert(e.discard === descarteAntes && e.total === 115, 'descarte não mexeu e total 115 após comprar');

  // esvazia o resto alternando a vez (clique real de quem está na vez)
  for (let alvo = 1; alvo >= 0; alvo--) {
    await host.pg.evaluate(() => { U.busy = false; U.pendingDraw = null; renderUno(); });
    if (await host.pg.evaluate(() => !!U.drawnId)) {
      const vez0 = (await estado(host.pg)).turn;
      await (vez0 === 0 ? host : guest).pg.click('#passTurnBtn');
      await host.pg.waitForFunction(() => !U.drawnId && !U.busy, null, { timeout: 10000 });
      await sleep(400);
    }
    const vez = (await estado(host.pg)).turn;
    const quem = vez === 0 ? host : guest;
    await quem.pg.waitForFunction(() => U && !U.busy, null, { timeout: 10000 });
    await quem.pg.click('#drawPile');
    await host.pg.waitForFunction(a => U.deck.length === a && !U.busy, alvo, { timeout: 10000 });
    await sleep(1100); // passar a vez automático quando não joga
    e = await estado(host.pg);
    assert(e.deck === alvo && e.discard === descarteAntes && e.total === 115 && !e.over,
      'monte caiu pra ' + alvo + ' sem reiniciar, descarte ' + e.discard + ', total 115');
  }

  // cava vazia NÃO fecha: +2 forçado compra 0 e a vez continua com quem comprou
  const maosAntes = e.maos.slice();
  await host.pg.evaluate(() => {
    const g = U.players[1];
    g.hand = g.hand.map(c => {
      if (c.kind !== 'draw2') return c;
      const i = U.discard.findIndex(d => d.kind !== 'draw2');
      const troca = U.discard[i]; U.discard[i] = c; return troca;
    });
    U.turn = 1; U.busy = false; U.drawnId = null; U.passStreak = [];
    U.pendingDraw = { kind:'draw2', value:2, total:2 };
    renderUno();
  });
  await guest.pg.waitForFunction(() => U && U.pendingDraw && U.turn === NET.unoSeat && !U.busy, null, { timeout: 10000 });
  await guest.pg.click('#drawPile');
  await host.pg.waitForFunction(() => !U.pendingDraw && !U.busy && U.turn === 1, null, { timeout: 10000 });
  await sleep(500);
  e = await estado(host.pg);
  assert(!e.over && e.deck === 0 && e.total === 115 && e.maos[1] === maosAntes[1],
    '+2 com cava vazia comprou 0, não travou, não fechou e a vez seguiu com o convidado: ' + JSON.stringify(e));

  // +4 forçado com cava vazia compra 0 e o pulo se mantém (vez volta pro anfitrião)
  await host.pg.evaluate(() => {
    const g = U.players[1];
    g.hand = g.hand.map(c => {
      if (c.kind !== 'wild4') return c;
      const i = U.discard.findIndex(d => d.kind !== 'wild4');
      const troca = U.discard[i]; U.discard[i] = c; return troca;
    });
    U.turn = 1; U.busy = false; U.drawnId = null;
    U.pendingDraw = { kind:'wild4', value:4, total:4 };
    renderUno();
  });
  await guest.pg.waitForFunction(() => U && U.pendingDraw && U.turn === NET.unoSeat && !U.busy, null, { timeout: 10000 });
  await guest.pg.click('#drawPile');
  await host.pg.waitForFunction(() => !U.pendingDraw && !U.busy && U.turn === 0, null, { timeout: 10000 });
  await sleep(500);
  e = await estado(host.pg);
  assert(!e.over && e.deck === 0 && e.total === 115 && e.maos[1] === maosAntes[1] && e.passStreak.length === 0,
    '+4 com cava vazia comprou 0, pulou o convidado e não contou como passe: ' + JSON.stringify(e));

  // ninguém tem carta jogável: continua com as mãos até todos passarem em sequência
  await host.pg.evaluate(() => {
    const top = U.discard[U.discard.length-1];
    U.curType = top.type;
    const naoJogavel = c => c.type !== 'wild' && c.type !== U.curType && !(c.kind === 'num' && top.kind === 'num' && c.val === top.val) && c.kind !== top.kind;
    U.players.forEach(pl => {
      pl.hand = pl.hand.map(c => {
        if (naoJogavel(c)) return c;
        const i = U.discard.findIndex((d, di) => di < U.discard.length - 1 && naoJogavel(d));
        const troca = U.discard[i]; U.discard[i] = c; return troca;
      });
    });
    U.turn = 1; U.busy = false; U.drawnId = null; U.pendingDraw = null; U.passStreak = [];
    U.msg = '';
    renderUno();
  });
  e = await estado(host.pg);
  assert(!e.over && e.deck === 0 && e.total === 115, 'cava vazia e partida continua com as mãos, total 115');
  await guest.pg.waitForFunction(() => U && U.turn === NET.unoSeat && !U.busy, null, { timeout: 10000 });
  await sleep(600);
  await guest.pg.screenshot({ path: FOTOS + '/01-cava-vazia-continuando.png' });
  const guestMsgs = [(await estado(guest.pg)).msg];
  assert(!guestMsgs.some(m => /dá pra jogar|não deu|sem carta/.test(m)),
    'sem mensagem desnecessária com a cava vazia: ' + JSON.stringify(guestMsgs));

  // convidado passa (botão Passar a vez): ainda não fecha, falta o anfitrião
  await guest.pg.click('#passTurnBtn');
  await host.pg.waitForFunction(() => U.turn === 0 && !U.busy && !U.over, null, { timeout: 10000 });
  await sleep(500);
  e = await estado(host.pg);
  assert(!e.over && e.passStreak.length === 1 && e.total === 115,
    'convidado passou e a partida continuou (sequência 1/2): ' + JSON.stringify(e));

  // anfitrião também passa: todos passaram em sequência, aí sim fecha no pódio
  await host.pg.click('#passTurnBtn');
  await host.pg.waitForFunction(() => U.over, null, { timeout: 15000 });
  await sleep(800);
  e = await estado(host.pg);
  assert(e.over && e.deck === 0 && e.discard === descarteAntes && e.total === 115,
    'todos passaram em sequência e fechou: monte 0, descarte ' + e.discard + ', total 115, msg: ' + e.msg);
  assert(/ninguém conseguiu jogar/i.test(e.msg), 'mensagem final diz que ninguém conseguiu jogar');
  await guest.pg.screenshot({ path: FOTOS + '/02-todos-passaram-podio.png' });
  assert(!erros.length, 'sem erros de console: ' + erros.join(' | '));
  console.log('TODOS OS TESTES PASSARAM');
} finally {
  if (browser) await browser.close();
  srv.kill();
}
