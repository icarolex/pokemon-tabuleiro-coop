// Teste do relay com DOIS clientes: sala Uno (2 pessoas + 2 computadores),
// troca de mensagens, mensagem privada, reconexão, código errado, sala cheia.
const { spawn } = require('child_process');
const PORT = 18766;
const srv = spawn('node', ['server.js'], { cwd: __dirname + '/..', env: { ...process.env, PORT }, stdio: 'pipe' });
const espera = ms => new Promise(r => setTimeout(r, ms));
let falhas = 0;
function ok(cond, rotulo) { console.log((cond ? '✅ ' : '❌ ') + rotulo); if (!cond) falhas++; }
function cliente(nome) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/coop`);
  const fila = []; const ouvintes = [];
  ws.onmessage = e => { const m = JSON.parse(e.data); const i = ouvintes.findIndex(o => o.pred(m)); if (i >= 0) ouvintes.splice(i, 1)[0].res(m); else fila.push(m); };
  return {
    nome, ws, fila,
    pronto: new Promise(r => ws.onopen = r),
    enviar: o => ws.send(JSON.stringify(o)),
    esperar: (pred, ms = 4000) => new Promise((res, rej) => {
      const i = fila.findIndex(pred); if (i >= 0) return res(fila.splice(i, 1)[0]);
      const t = setTimeout(() => rej(new Error(nome + ': tempo esgotado')), ms);
      ouvintes.push({ pred, res: m => { clearTimeout(t); res(m); } });
    }),
    fechar: () => ws.close(),
  };
}
(async () => {
  try {
    await espera(400);
    const saude = await (await fetch(`http://127.0.0.1:${PORT}/saude`)).json();
    ok(saude.ok === true, 'saúde /saude: ' + JSON.stringify(saude));

    const A = cliente('A(anfitrião)'), B = cliente('B(convidado)');
    await Promise.all([A.pronto, B.pronto]);
    A.enviar({ t: 'criar', jogo: 'uno', maxPessoas: 4, computadores: 2, nome: '  Alex  ', jogador: { nome: 'Alex' } });
    const sala = await A.esperar(m => m.t === 'sala-criada');
    ok(sala.papel === 0 && sala.codigo.length === 5 && sala.computadores === 2,
      'sala criada ' + sala.codigo + ' papel 0, 2 computadores');
    // presença fantasma: anfitrião sozinho = 1 presente, resto lugar vazio,
    // e cada jogador da lista traz o papel (sem papel o cliente inventava convidado)
    const presentesSozinho = sala.jogadores.filter(j => j && j.presente);
    ok(presentesSozinho.length === 1 && presentesSozinho[0].papel === 0 &&
       sala.jogadores.slice(1).every(j => j === null),
      'anfitrião sozinho: 1 presente (papel 0), sem convidado fantasma');
    B.enviar({ t: 'entrar', codigo: sala.codigo, nome: '  <Maria>   Clara  ', jogador: { nome: 'Maria Clara' } });
    const entrou = await B.esperar(m => m.t === 'entrou');
    const aviso = await A.esperar(m => m.t === 'parceiro-entrou');
    ok(entrou.papel === 1 && aviso.jogadores[0].nome === 'Alex' && aviso.jogadores[1].nome === 'Maria Clara' && entrou.jogadores[0].nome === 'Alex',
      'convidado entrou papel 1, anfitrião avisado');
    ok(aviso.jogadores.filter(j => j && j.presente).length === 2 &&
       aviso.jogadores[1].papel === 1,
      'convidado real: 2 presentes com papéis 0 e 1');

    // anfitrião manda o estado; convidado joga de volta
    A.enviar({ t: 'estado', jogo: 'uno', mesa: 'fogo-7', vez: 1 });
    const est = await B.esperar(m => m.t === 'estado');
    ok(est.de === 0 && est.mesa === 'fogo-7', 'estado chegou no convidado (de=0)');
    B.enviar({ t: 'jogada', carta: 'agua-3' });
    const jog = await A.esperar(m => m.t === 'jogada');
    ok(jog.de === 1 && jog.carta === 'agua-3', 'jogada chegou no anfitrião (de=1)');

    // mensagem privada com "para": mão só do convidado
    A.enviar({ t: 'mao', para: 1, cartas: ['fogo-2', 'rocket'] });
    const mao = await B.esperar(m => m.t === 'mao');
    ok(mao.cartas.length === 2, 'mão privada chegou só no convidado');

    // código errado
    const C = cliente('C'); await C.pronto;
    C.enviar({ t: 'entrar', codigo: 'ZZZZZ' });
    ok((await C.esperar(m => m.t === 'erro')).erro.includes('não encontrada'), 'código errado recusado');
    C.fechar();

    // queda e reconexão do convidado com token
    B.fechar();
    ok((await A.esperar(m => m.t === 'parceiro-desconectou')).papel === 1, 'anfitrião viu a queda');
    const B2 = cliente('B2'); await B2.pronto;
    B2.enviar({ t: 'reconectar', codigo: sala.codigo, papel: 1, token: entrou.token });
    ok((await B2.esperar(m => m.t === 'reconectou')).papel === 1, 'convidado reconectou no mesmo lugar');
    await A.esperar(m => m.t === 'parceiro-reconectou');
    A.enviar({ t: 'estado', mesa: 'grama-9' });
    ok((await B2.esperar(m => m.t === 'estado')).mesa === 'grama-9', 'mensagem pós-reconexão chegou');

    // sala de 2 enche: terceiro não entra
    const D = cliente('D'), E = cliente('E'), F = cliente('F');
    await Promise.all([D.pronto, E.pronto, F.pronto]);
    D.enviar({ t: 'criar', jogo: 'balatro', maxPessoas: 2 });
    const sala2 = await D.esperar(m => m.t === 'sala-criada');
    E.enviar({ t: 'entrar', codigo: sala2.codigo });
    await E.esperar(m => m.t === 'entrou');
    F.enviar({ t: 'entrar', codigo: sala2.codigo });
    ok((await F.esperar(m => m.t === 'erro')).erro.includes('cheia'), 'sala de 2 cheia recusou terceiro');
    // teto 6 no total: pedir 8 pessoas + 6 computadores corta pra 6 + 0
    const G = cliente('G'); await G.pronto;
    G.enviar({ t: 'criar', jogo: 'uno', maxPessoas: 8, computadores: 6 });
    const sala3 = await G.esperar(m => m.t === 'sala-criada');
    ok(sala3.maxPessoas === 6 && sala3.computadores === 0 && sala3.jogadores.length === 6,
      'teto 6 total: maxPessoas 8→6, computadores 6→0');
    // nome continua na reconexão e pronto atualiza o nome guardado
    B2.enviar({ t: 'pronto', nome: 'Maria C.', papel: 1 });
    const prontoMsg = await A.esperar(m => m.t === 'pronto');
    ok(prontoMsg.nome === 'Maria C.' && prontoMsg.jogadores[1].nome === 'Maria C.' && prontoMsg.jogadores[0].nome === 'Alex',
      'pronto atualiza nome do convidado na lista da sala');
    // link direto do QR: /entrar?codigo= serve o JOGO (tela de nome), não convite
    const pagina = await (await fetch(`http://127.0.0.1:${PORT}/entrar?codigo=${sala.codigo}`)).text();
    ok(pagina.includes('inviteBox') && pagina.includes('inviteNameInput'),
      '/entrar?codigo= serve o jogo com tela de nome da sala');
    const asset = await fetch(`http://127.0.0.1:${PORT}/icon.webp`);
    ok(asset.status === 200, 'asset do jogo servido pelo relay');
    const fuga = await fetch(`http://127.0.0.1:${PORT}/assets/%2e%2e%2fserver.js`);
    ok(fuga.status === 404, 'path traversal bloqueado');
    [A, B2, D, E, F, G].forEach(c => c.fechar());
  } catch (e) {
    console.error('ERRO:', e.message); falhas++;
  } finally {
    srv.kill();
    console.log(falhas ? `\n${falhas} falha(s)` : '\nTodos os testes passaram ✅');
    process.exit(falhas ? 1 : 0);
  }
})();
