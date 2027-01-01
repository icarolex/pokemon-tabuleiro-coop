// Pokémon (Damas, Xadrez, Uno, Batalha Naval e Balatro) — relay online
// Node puro, ZERO dependências, no padrão dos outros jogos do Alex
// (Marvel vs Capcom / CCA Desafio): WebSocket implementado na mão
// (RFC 6455, só texto). O servidor NÃO roda o jogo: só cria a sala com
// código e repassa as mensagens entre os jogadores. Quem manda no jogo
// é o anfitrião (papel 0, host autoritativo) — inclusive os computadores
// que completam a mesa do Uno, que rodam no aparelho do anfitrião.
//
// Salas de 2 a 6 pessoas: Damas/Xadrez/Batalha Naval/Balatro = 2;
// Uno = mesa de até 6 NO TOTAL (pessoas + computadores).
// Mensagem com campo "para" (papel) vai só pra aquele jogador — é assim
// que o anfitrião manda a mão de cada um no Uno e o mapa na Batalha
// Naval sem os outros verem. Sem "para", vai pra todos os outros.
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const salas = new Map(); // codigo -> sala
const MAX_MSG = 256 * 1024; // estado do Balatro/Uno cabe folgado
// Se o jogador sair pro WhatsApp (ou o celular fechar o jogo), o lugar
// fica guardado por 30 min e ele reconecta com o mesmo código/token.
const TEMPO_GUARDAR = Number(process.env.SALA_GUARDAR_MS || 30 * 60 * 1000);

function novoToken() { return crypto.randomBytes(18).toString('base64url'); }
function novoCodigo() {
  const letras = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let c;
  do { c = [...crypto.randomBytes(5)].map(b => letras[b % letras.length]).join(''); }
  while (salas.has(c));
  return c;
}
function limpaNome(v) {
  const nome = String(v == null ? '' : v)
    .replace(/[<>&"'`\\\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, 14).trim();
  return nome || null; // sem nome = cliente mostra Anfitrião/Convidado
}
function limpaJogador(j, avatar, nomeTopo) {
  j = j || {};
  const av = avatar != null ? avatar : j.avatar;
  return { nome: limpaNome(nomeTopo != null ? nomeTopo : j.nome),
    avatar: (typeof av === 'string' || typeof av === 'number') ? String(av).slice(0, 24) : null };
}
const JOGOS = ['damas', 'xadrez', 'uno', 'naval', 'balatro'];
// tipos que só o servidor pode mandar: convidado repassando um desses
// expulsava/enganava os outros (ex.: {t:'sala-fechada'} falso)
const RESERVADOS = new Set(['sala-criada', 'entrou', 'reconectou', 'parceiro-entrou',
  'parceiro-reconectou', 'parceiro-desconectou', 'parceiro-saiu', 'jogador-entrou',
  'jogador-reconectou', 'jogador-desconectou', 'jogador-saiu', 'sala-fechada',
  'sala-info', 'lista-jogadores', 'erro']);
// tipos que só o anfitrião (papel 0) pode mandar
const SO_ANFITRIAO = new Set(['inicio', 'uno-estado', 'uno-fx', 'uno-pokebola',
  'uno-mestre-tipo', 'uno-mestre-tipo-fim', 'board-revanche', 'naval-inicio']);
const conexoes = new Set();

// ---------- WebSocket mínimo (texto, ping/pong, close) ----------
function aceitarUpgrade(req, socket) {
  const chave = req.headers['sec-websocket-key'];
  if (!chave) { socket.destroy(); return null; }
  const aceito = crypto.createHash('sha1')
    .update(chave + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n' +
    'Connection: Upgrade\r\nSec-WebSocket-Accept: ' + aceito + '\r\n\r\n');
  socket.setNoDelay(true);
  return new Conexao(socket);
}

class Conexao {
  constructor(socket) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.fragmentos = [];
    this.aberta = true;
    this.sala = null;
    this.papel = -1;
    this.ultimoSinal = Date.now();
    conexoes.add(this); // 0 = anfitrião, 1..3 = convidados
    socket.on('data', d => this.receber(d));
    socket.on('close', () => this.fechar());
    socket.on('error', () => this.fechar());
  }
  enviar(obj) {
    if (!this.aberta) return;
    const dados = Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj));
    let cab;
    if (dados.length < 126) cab = Buffer.from([0x81, dados.length]);
    else if (dados.length < 65536) {
      cab = Buffer.alloc(4); cab[0] = 0x81; cab[1] = 126;
      cab.writeUInt16BE(dados.length, 2);
    } else {
      cab = Buffer.alloc(10); cab[0] = 0x81; cab[1] = 127;
      cab.writeBigUInt64BE(BigInt(dados.length), 2);
    }
    try { this.socket.write(Buffer.concat([cab, dados])); } catch (e) { this.fechar(); }
  }
  pong() { try { this.socket.write(Buffer.from([0x8a, 0])); } catch (e) { this.fechar(); } }
  receber(d) {
    this.ultimoSinal = Date.now();
    this.buffer = Buffer.concat([this.buffer, d]);
    while (true) {
      if (this.buffer.length < 2) return;
      const b0 = this.buffer[0], b1 = this.buffer[1];
      const fin = !!(b0 & 0x80), opcode = b0 & 0x0f, mascarado = !!(b1 & 0x80);
      let tamanho = b1 & 0x7f, pos = 2;
      if (tamanho === 126) {
        if (this.buffer.length < pos + 2) return;
        tamanho = this.buffer.readUInt16BE(pos); pos += 2;
      } else if (tamanho === 127) {
        if (this.buffer.length < pos + 8) return;
        tamanho = Number(this.buffer.readBigUInt64BE(pos)); pos += 8;
      }
      if (tamanho > MAX_MSG) { this.fechar(); return; }
      let mascara = null;
      if (mascarado) {
        if (this.buffer.length < pos + 4) return;
        mascara = this.buffer.subarray(pos, pos + 4); pos += 4;
      }
      if (this.buffer.length < pos + tamanho) return;
      let carga = Buffer.from(this.buffer.subarray(pos, pos + tamanho));
      this.buffer = this.buffer.subarray(pos + tamanho);
      if (mascara) for (let i = 0; i < carga.length; i++) carga[i] ^= mascara[i % 4];
      if (opcode === 0x9) { this.pong(); continue; }
      if (opcode === 0x8) { this.fechar(); return; }
      if (opcode === 0x1 || opcode === 0x0) {
        this.fragmentos.push(carga);
        // teto no total fragmentado também (cada pedaço sozinho passava)
        if (this.fragmentos.reduce((a, f) => a + f.length, 0) > MAX_MSG) { this.fechar(); return; }
        if (fin) {
          const texto = Buffer.concat(this.fragmentos).toString('utf8');
          this.fragmentos = [];
          tratarMensagem(this, texto);
        }
      }
    }
  }
  fechar() {
    if (!this.aberta) return;
    this.aberta = false;
    conexoes.delete(this);
    try { this.socket.destroy(); } catch (e) {}
    sairDaSala(this, false);
  }
}

// ---------- salas ----------
// sala = { codigo, jogo, maxPessoas, computadores,
//          lugares: [ {conexao, token, jogador, ausenteDesde} | null ],
//          criadaEm, ultimaAtividade, expiraEm }
function listaJogadores(sala) {
  // papel = índice do lugar. SEM ele o cliente não sabe quem é quem na
  // lista e criava um "Convidado" fantasma (sala 2/2 com o anfitrião só).
  return sala.lugares.map((l, papel) => (l ? { papel, nome: l.jogador.nome, avatar: l.jogador.avatar, presente: !!(l.conexao && l.conexao.aberta) } : null));
}
function avisar(sala, obj, exceto) {
  sala.lugares.forEach(l => {
    if (l && l.conexao && l.conexao.aberta && l.conexao !== exceto) l.conexao.enviar(obj);
  });
}
function atualizarPrazo(sala) {
  const ausencias = sala.lugares.filter(l => l && !l.conexao && l.ausenteDesde)
    .map(l => l.ausenteDesde);
  sala.expiraEm = ausencias.length ? Math.min(...ausencias) + TEMPO_GUARDAR : null;
}
// lugar guardado expira só se a sala inteira ficou parada: com a partida
// rolando (computador assumiu quem caiu), apagar a sala no meio era o erro
function salaExpirada(sala) {
  return !!(sala.expiraEm && Date.now() > sala.expiraEm &&
    Date.now() - sala.ultimaAtividade > TEMPO_GUARDAR);
}
function sairDaSala(conexao, definitivo) {
  const sala = conexao.sala;
  if (!sala) return;
  const papel = conexao.papel;
  conexao.sala = null; conexao.papel = -1;
  sala.ultimaAtividade = Date.now();
  const lugar = sala.lugares[papel];
  if (!lugar || lugar.conexao !== conexao) return;

  if (!definitivo) {
    // Queda / WhatsApp / app fechado: lugar reservado pra reconectar.
    lugar.conexao = null; lugar.ausenteDesde = Date.now();
    atualizarPrazo(sala);
    avisar(sala, { t: 'parceiro-desconectou', papel, jogadores: listaJogadores(sala) });
    return;
  }
  if (papel === 0) {
    // Anfitrião saiu de propósito: fecha a sala pra todo mundo.
    avisar(sala, { t: 'sala-fechada' }, conexao);
    sala.lugares.forEach(l => { if (l && l.conexao) { l.conexao.sala = null; l.conexao.papel = -1; } });
    salas.delete(sala.codigo);
    return;
  }
  sala.lugares[papel] = null;
  atualizarPrazo(sala);
  avisar(sala, { t: 'parceiro-saiu', papel, jogadores: listaJogadores(sala) });
}

function tratarMensagem(conexao, texto) {
  let msg;
  try { msg = JSON.parse(texto); } catch (e) { return; }
  if (!msg || typeof msg.t !== 'string') return;
  if (msg.t === 'ping') { if (conexao.sala) conexao.sala.ultimaAtividade = Date.now(); conexao.enviar({ t: 'pong' }); return; }

  if (msg.t === 'criar') {
    sairDaSala(conexao, true);
    const jogo = JOGOS.includes(msg.jogo) ? msg.jogo : 'uno';
    // só Uno tem mesa de até 6; os outros são 2 pessoas, sem computador na sala
    const maxPessoas = jogo === 'uno' ? Math.max(2, Math.min(6, +msg.maxPessoas || 2)) : 2;
    const sala = {
      codigo: novoCodigo(),
      jogo,
      maxPessoas,
      computadores: jogo === 'uno' ? Math.max(0, Math.min(6 - maxPessoas, +msg.computadores || 0)) : 0,
      lugares: new Array(maxPessoas).fill(null),
      criadaEm: Date.now(), ultimaAtividade: Date.now(), expiraEm: null,
    };
    const token = novoToken();
    sala.lugares[0] = { conexao, token, jogador: limpaJogador(msg.jogador, msg.avatar, msg.nome), ausenteDesde: null };
    salas.set(sala.codigo, sala);
    conexao.sala = sala; conexao.papel = 0;
    conexao.enviar({ t: 'sala-criada', codigo: sala.codigo, papel: 0, token,
      jogo: sala.jogo, maxPessoas, computadores: sala.computadores,
      jogadores: listaJogadores(sala) });
    return;
  }

  if (msg.t === 'entrar') {
    const codigo = String(msg.codigo || '').toUpperCase().trim();
    const sala = salas.get(codigo);
    if (!sala || salaExpirada(sala)) {
      if (sala) salas.delete(codigo);
      conexao.enviar({ t: 'erro', erro: 'Sala não encontrada. Confira o código.' });
      return;
    }
    if (conexao.sala === sala) { // entrar de novo na mesma conexão não dobra a pessoa
      const lugar = sala.lugares[conexao.papel];
      if (lugar && (msg.nome != null || msg.avatar != null))
        lugar.jogador = limpaJogador(msg.jogador || lugar.jogador, msg.avatar, msg.nome != null ? msg.nome : lugar.jogador.nome);
      conexao.enviar({ t: 'entrou', codigo: sala.codigo, papel: conexao.papel,
        token: lugar ? lugar.token : null, jogo: sala.jogo,
        maxPessoas: sala.maxPessoas, computadores: sala.computadores,
        jogadores: listaJogadores(sala) });
      return;
    }
    const papel = sala.lugares.findIndex(l => !l);
    if (papel === -1) {
      conexao.enviar({ t: 'erro', erro: 'Essa sala já está cheia.' });
      return;
    }
    sairDaSala(conexao, true);
    const token = novoToken();
    sala.lugares[papel] = { conexao, token, jogador: limpaJogador(msg.jogador, msg.avatar, msg.nome), ausenteDesde: null };
    sala.ultimaAtividade = Date.now();
    atualizarPrazo(sala);
    conexao.sala = sala; conexao.papel = papel;
    conexao.enviar({ t: 'entrou', codigo: sala.codigo, papel, token,
      jogo: sala.jogo, maxPessoas: sala.maxPessoas, computadores: sala.computadores,
      jogadores: listaJogadores(sala) });
    avisar(sala, { t: 'parceiro-entrou', papel, jogadores: listaJogadores(sala) }, conexao);
    return;
  }

  if (msg.t === 'reconectar') {
    const codigo = String(msg.codigo || '').toUpperCase().trim();
    const sala = salas.get(codigo);
    const papel = +msg.papel;
    const lugar = sala && sala.lugares[papel];
    if (!sala || !lugar || String(msg.token || '') !== lugar.token || salaExpirada(sala)) {
      if (sala && salaExpirada(sala)) salas.delete(codigo);
      conexao.enviar({ t: 'erro', codigoErro: 'sala-expirada',
        erro: 'Essa sala expirou. Cria outra sala ou entra com um código novo.' });
      return;
    }
    // reconectar na MESMA conexão não pode sair da sala antes (fechava a
    // sala do anfitrião / apagava o lugar do convidado)
    if (conexao.sala !== sala || conexao.papel !== papel) sairDaSala(conexao, true);
    if (lugar.conexao && lugar.conexao !== conexao) {
      lugar.conexao.sala = null; lugar.conexao.papel = -1; lugar.conexao.fechar();
    }
    lugar.conexao = conexao; lugar.ausenteDesde = null;
    if (msg.jogador || msg.avatar != null || msg.nome != null) lugar.jogador = limpaJogador(msg.jogador || lugar.jogador, msg.avatar, msg.nome != null ? msg.nome : lugar.jogador.nome);
    sala.ultimaAtividade = Date.now();
    atualizarPrazo(sala);
    conexao.sala = sala; conexao.papel = papel;
    conexao.enviar({ t: 'reconectou', codigo: sala.codigo, papel, token: lugar.token,
      jogo: sala.jogo, maxPessoas: sala.maxPessoas, computadores: sala.computadores,
      jogadores: listaJogadores(sala) });
    avisar(sala, { t: 'parceiro-reconectou', papel, jogadores: listaJogadores(sala) }, conexao);
    return;
  }

  if (msg.t === 'sair' || msg.t === 'saiu-menu') { sairDaSala(conexao, true); return; }

  if (msg.t === 'pronto' && conexao.sala) {
    const sala = conexao.sala;
    const lugar = sala.lugares[conexao.papel];
    if (lugar && (msg.nome != null || msg.avatar != null))
      lugar.jogador = limpaJogador(msg.jogador || lugar.jogador, msg.avatar,
        msg.nome != null ? msg.nome : lugar.jogador.nome);
    sala.ultimaAtividade = Date.now();
    msg.de = conexao.papel;
    msg.nome = lugar ? lugar.jogador.nome : limpaNome(msg.nome);
    msg.jogadores = listaJogadores(sala);
    avisar(sala, msg, conexao);
    return;
  }

  // qualquer outra mensagem: relay puro pros outros da sala.
  // Com "para" (papel), vai só pra aquele jogador (mão do Uno etc.).
  if (RESERVADOS.has(msg.t)) return;
  if (SO_ANFITRIAO.has(msg.t) && conexao.papel !== 0) return;
  const sala = conexao.sala;
  if (!sala) return;
  sala.ultimaAtividade = Date.now();
  msg.de = conexao.papel;
  if (Number.isInteger(msg.para)) {
    const alvo = sala.lugares[msg.para];
    if (alvo && alvo.conexao && alvo.conexao.aberta && alvo.conexao !== conexao) {
      alvo.conexao.enviar(msg);
    }
  } else {
    avisar(sala, msg, conexao);
  }
}

// ---------- HTTP (jogo + saúde + convite) ----------
// O QR/link online aponta pra cá (/entrar?codigo=XXXXX), NUNCA pro
// endereço do iframe do itch.io (html-classic.itch.zone): abrir ele
// direto cai na proteção anti-hotlink do itch, e ?sala= na página do
// itch não é repassado pro iframe do jogo. O relay SERVE O JOGO
// (public/index.html + public/assets, sincronizados por
// scripts/sync-jogo.sh): quem escaneia o QR cai direto na tela de
// nome da sala, no mesmo domínio do WebSocket. O itch.io continua
// sendo a vitrine. Sem public/ (deploy só do relay), /entrar volta
// pra página de convite antiga com o código pra copiar.
const JOGO_URL = 'https://iaocreis.itch.io/pokemon-tabuleiro';
const NOMES_JOGO = { damas: 'Damas', xadrez: 'Xadrez', uno: 'Uno',
  naval: 'Batalha Naval', balatro: 'Balatrão' };
function esc(s) {
  return String(s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function paginaConvite(codigoBruto) {
  const codigo = String(codigoBruto || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  const sala = codigo ? salas.get(codigo) : null;
  const expirada = !!(sala && salaExpirada(sala));
  const existe = !!sala && !expirada;
  const ocupados = existe ? sala.lugares.filter(Boolean).length : 0;
  const cheia = existe && ocupados >= sala.maxPessoas;
  const nomeJogo = existe ? (NOMES_JOGO[sala.jogo] || 'Pokémon') : 'Pokémon';
  let aviso;
  if (!codigo) aviso = 'Peça o código da sala pra quem criou.';
  else if (!existe) aviso = '⚠️ Essa sala não existe mais (ou já fechou). Peça um código novo pra quem criou.';
  else if (cheia) aviso = '⚠️ Essa sala já está cheia (' + ocupados + '/' + sala.maxPessoas + ').';
  else aviso = '✅ Sala de <b>' + esc(nomeJogo) + '</b> aberta — ' + ocupados + '/' +
    sala.maxPessoas + ' pessoas. Entra aí!';
  return '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Entrar na sala — Pokémon</title></head>' +
    '<body style="font-family:sans-serif;background:#123;color:#ffe9b0;' +
    'display:grid;place-items:center;min-height:100vh;margin:0;text-align:center;padding:20px;box-sizing:border-box">' +
    '<div style="max-width:420px;width:100%">' +
    '<h1 style="margin:0 0 6px">🔴 POKÉMON</h1>' +
    '<p style="margin:0 0 18px">Você foi convidado pra uma sala!</p>' +
    '<p>' + aviso + '</p>' +
    (codigo
      ? '<div id="codigo" style="font-size:52px;font-weight:900;letter-spacing:12px;' +
        'background:#fff;color:#123;border-radius:16px;padding:14px 6px 14px 18px;margin:14px 0">' +
        esc(codigo) + '</div>' +
        '<button id="copiar" style="font-size:18px;font-weight:900;border:0;border-radius:14px;' +
        'padding:14px 22px;background:#f5c542;color:#123;width:100%;margin-bottom:12px">📋 Copiar o código</button>'
      : '') +
    '<a href="' + JOGO_URL + '" style="display:block;font-size:20px;font-weight:900;' +
    'border-radius:14px;padding:16px 22px;background:#e3350d;color:#fff;text-decoration:none">▶ Abrir o jogo</a>' +
    '<p style="line-height:1.7;text-align:left;margin-top:18px">Depois de abrir:<br>' +
    '1. Toque em <b>Run game</b><br>' +
    '2. Abra <b>' + esc(nomeJogo) + '</b> → <b>🌐 ONLINE NA REDE</b><br>' +
    '3. Cole o código <b>' + esc(codigo || 'da sala') + '</b> e toque em <b>ENTRAR NA SALA</b></p>' +
    '<p>um jogo de @icarolex</p></div>' +
    '<script>var c=' + JSON.stringify(codigo) + ';' +
    'var b=document.getElementById("copiar");' +
    'function copiou(){if(b)b.textContent="✅ Código copiado!"}' +
    'if(b&&c){b.onclick=function(){' +
    'if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(c).then(copiou).catch(function(){})}' +
    'else{var t=document.createElement("textarea");t.value=c;document.body.appendChild(t);t.select();' +
    'try{document.execCommand("copy");copiou()}catch(e){}t.remove()}};' +
    'if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(c).then(copiou).catch(function(){});}' +
    '</script></body></html>';
}
const GAME_DIR = process.env.GAME_DIR || path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg' };
const cacheB64 = new Map();
function servirArquivo(req, res, relativo, cache) {
  const alvo = path.normalize(path.join(GAME_DIR, relativo));
  if (!alvo.startsWith(path.normalize(GAME_DIR) + path.sep)) return false;
  let dados;
  try { dados = fs.readFileSync(alvo); } catch (e) {
    // No GitHub as imagens vão em base64 (<arquivo>.b64, texto), porque
    // o push pelo conector só aceita UTF-8; aqui decodifica e cacheia.
    if (cacheB64.has(alvo)) dados = cacheB64.get(alvo);
    else {
      try {
        dados = Buffer.from(fs.readFileSync(alvo + '.b64', 'utf8').replace(/\s/g, ''), 'base64');
        cacheB64.set(alvo, dados);
      } catch (e2) { return false; }
    }
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(alvo).toLowerCase()] || 'application/octet-stream',
    'Content-Length': dados.length, 'Cache-Control': cache });
  if (req.method !== 'HEAD') res.end(dados); else res.end();
  return true;
}
function temJogo() {
  try { return fs.existsSync(path.join(GAME_DIR, 'index.html')); } catch (e) { return false; }
}
const servidor = http.createServer((req, res) => {
  let rota = (req.url || '/').split('?')[0];
  try { rota = decodeURIComponent(rota); } catch (e) {}
  // /tv = endereço curto pro Fire Stick: serve o jogo e o cliente
  // detecta a rota e abre direto a sala da TV (código gigante + QR).
  if (rota === '/entrar' || rota === '/jogar' || rota === '/tv' || rota === '/' || rota === '/index.html') {
    if (servirArquivo(req, res, 'index.html', 'no-store')) return;
    if (rota === '/entrar') {
      const params = new URLSearchParams((req.url || '').split('?')[1] || '');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store' });
      return res.end(paginaConvite(params.get('codigo') || params.get('sala')));
    }
  }
  if (rota.startsWith('/assets/') || rota === '/icon.webp') {
    if (servirArquivo(req, res, rota.slice(1), 'public, max-age=3600')) return;
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('nao encontrado');
  }
  if (rota === '/saude') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify({ ok: true, salas: salas.size, jogo: temJogo() }));
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><html lang="pt-BR"><meta charset="utf-8">' +
    '<title>Pokémon — online</title>' +
    '<body style="font-family:sans-serif;background:#123;color:#ffe9b0;' +
    'display:grid;place-items:center;height:100vh;margin:0;text-align:center">' +
    '<div><h1>🔴 POKÉMON</h1><p>Damas, Xadrez, Uno, Batalha Naval e Balatro — ' +
    'servidor do multiplayer online no ar. Abra o jogo e toque em <b>ONLINE</b>.</p>' +
    '<p>um jogo de @icarolex</p></div></body></html>');
});

servidor.on('upgrade', (req, socket) => {
  if ((req.url || '').split('?')[0] !== '/coop') { socket.destroy(); return; }
  aceitarUpgrade(req, socket);
});

setInterval(() => {
  const agora = Date.now();
  // conexão zumbi (sem ping nem mensagem): fecha pra avisar a queda e
  // guardar o lugar, em vez de fingir presença pra sempre
  for (const c of [...conexoes]) if (agora - c.ultimoSinal > 100 * 1000) c.fechar();
  for (const [codigo, sala] of salas) {
    if (salaExpirada(sala) || agora - sala.ultimaAtividade > 2 * 3600 * 1000) {
      sala.lugares.forEach(l => { if (l && l.conexao) l.conexao.fechar(); });
      salas.delete(codigo);
    }
  }
}, 60 * 1000);

servidor.listen(PORT, () =>
  console.log(`Pokémon tabuleiro (relay) rodando na porta ${PORT}`));
