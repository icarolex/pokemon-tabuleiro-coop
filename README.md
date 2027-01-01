# Pokémon — Damas, Xadrez, Uno, Batalha Naval e Balatro (relay online)

um jogo de @icarolex

Servidor enxuto igual ao dos outros jogos (Marvel vs Capcom / CCA Desafio):
Node puro, zero dependências. Cria a sala com código de 5 letras e
repassa as mensagens entre os jogadores; o anfitrião (papel 0) manda
no jogo, inclusive nos computadores que completam a mesa do Uno.

> Status: QR direto + nome PUBLICADO em 26/12/2026 (Render + itch +
> APK v1.12) e testado com 2 clientes no online real; falta teste em
> 2 aparelhos físicos.
>
> Modo TV (aprovado em 31/12/2026): abrir
> `pokemon-tabuleiro-coop.onrender.com/tv` no Fire Stick/TV mostra
> código gigante + QR; cada celular entra como controle
> (`/entrar?codigo=XXXXX&controle=1` ou digitando o código em
> MODO TV → SOU O CONTROLE) nos 5 jogos — mão do Uno e frota da
> Batalha Naval só no celular de cada um. APK continua o atual.
> Correção 31/12/2026 (aprovada pelo Alex): no modo TV a mesa/placar
> fica na TV e mão/escolhas (Carta Mestre, coringa/+4, troca,
> Pokébola, PEGUEI!) só no celular; todo jogo começa com 1 celular
> contra o computador. Link curto: is.gd/pokemontv.
> Melhoria 31/12/2026 (aprovada pelo Alex): no modo TV a mesa fica
> só na TV e no celular de cada jogador fica só a mão dele + botões
> (sem mesa duplicada); celular deitado espalha a mão na largura
> toda, com botões nas laterais.
> Balatrão na TV (aprovado em 31/12/2026): a TV vira o palco da
> pontuação — mão jogada grande, fichas subindo, multiplicador
> explodindo, coringas acendendo um por um, meta/chefão/placar ao
> vivo; mão escondida continua só no celular. Auditoria do modo TV
> nos 5 jogos corrigiu: Chefão coop quebrando ao começar, 3º celular
> como jogador em vez de assistir, corrida do Balatrão perdida ao
> recarregar o celular e cortes em 960×540.

## Link direto da sala (QR)
O QR/link online é `https://pokemon-tabuleiro-coop.onrender.com/entrar?codigo=XXXXX`
e o relay SERVE O JOGO (`public/index.html` + `public/assets/`): quem
escaneia cai direto na tela "coloca seu nome e entra direto" daquela
sala — sem página de copiar código e sem passar pelo itch (o itch
continua a vitrine; o iframe dele não recebe `?sala=` e o endereço
direto do iframe é bloqueado por anti-hotlink). Nome: até 14
caracteres, sanitizado no cliente e no servidor, salvo no aparelho;
sem nome, a tela mostra Anfitrião/Convidado como antes.
Antes de publicar o relay, sincronize o jogo:
`scripts/sync-jogo.sh` (copia do espaço `pokemon-xadrez-e-damas`
pra `public/`) e commite `public/` junto — senão o link
direto serve versão velha. Sem `public/`, `/entrar` volta pra
página antiga de convite com o código pra copiar.
No GitHub as imagens vão como `<arquivo>.webp.b64` (base64 em
texto, gerado pelo sync), porque o push pelo conector só aceita
UTF-8 e tem teto de 16 MiB por snapshot — publicar em lotes,
imagens primeiro e `server.js` por último. O `server.js`
decodifica o `.b64` ao servir; os `.webp` binários ficam fora
do push.

- WebSocket em `/coop`, saúde em `/saude` (`{"ok":true,"salas":N,"jogo":true}`).
- Jogo servido em `/`, `/jogar`, `/entrar?codigo=XXXXX` e `/assets/*`.
- Teto de 6 no total (pessoas + computadores): Damas/Xadrez/Batalha
  Naval/Balatrão = 2 pessoas; Uno = até 6 na mesa.
- Protocolo: `criar {jogo, maxPessoas, computadores, nome, jogador}`,
  `entrar {codigo, nome, jogador}`, `reconectar {codigo, papel, token, nome}`,
  `sair`, `ping`. Qualquer outra mensagem é repassada aos outros da
  sala com o campo `de` (papel de quem mandou). Com `para` (papel),
  vai só pra aquele jogador — mão do Uno e mapa da Batalha Naval sem
  os outros verem.
- Lugar guardado por 30 min se alguém cair (WhatsApp, app fechado),
  pra reconectar com o mesmo código/token. Anfitrião saindo de
  propósito fecha a sala; convidado saindo libera o lugar.
- Testes: `npm test` (protocolo: saúde, nomes, sala, mensagem
  privada, queda + reconexão, código errado, sala cheia, teto 6,
  `/entrar` servindo o jogo) e `npm run test:link` (dois navegadores:
  anfitrião cria com nome, convidado abre o link direto, digita o
  nome, entra uma vez só, roster/mesa com nomes, refresh mantém
  lugar/nome, entrada manual por código).

## Publicar atualização (só com o ok do Alex)
1. `scripts/sync-jogo.sh` pra `public/` ficar igual ao jogo atual.
2. Commit + push no repo `icarolex/pokemon-tabuleiro-coop` (o Render
   free redeploya sozinho a partir do GitHub).
3. Subir o mesmo `index.html` no itch.io (vitrine) e gerar o APK novo
   (servidor local também guarda nome) — só depois do ok na prévia.
4. Conferir `/saude` (`"jogo":true`), abrir um link `/entrar?codigo=`
   de verdade e jogar uma partida antes de anunciar.

## Grátis e limites do Render free
- R$ 0, sem cartão, igual aos outros jogos.
- Dorme após 15 min sem ninguém jogando; a primeira sala do dia demora
  cerca de 1 min para acordar (depois fica rápido).
- 750 horas grátis/mês por conta (compartilhadas com os outros jogos).
