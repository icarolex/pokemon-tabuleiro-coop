# Pokémon — Damas, Xadrez, Uno, Batalha Naval e Balatro (relay online)

um jogo de @icarolex

Servidor enxuto igual ao dos outros jogos (Marvel vs Capcom / CCA Desafio):
Node puro, zero dependências. Ele NÃO roda o jogo — só cria a sala com
código de 5 letras e repassa as mensagens entre os jogadores.
O anfitrião (papel 0) manda no jogo, inclusive nos computadores que
completam a mesa do Uno.

- WebSocket em `/coop`, saúde em `/saude` (`{"ok":true,"salas":N}`).
- Salas de 2 a 4 pessoas: Damas/Xadrez/Batalha Naval/Balatro = 2;
  Uno = até 4 pessoas + computadores (quem cria escolhe quantos).
- Protocolo: `criar {jogo, maxPessoas, computadores, jogador}`,
  `entrar {codigo, jogador}`, `reconectar {codigo, papel, token}`,
  `sair`, `ping`. Qualquer outra mensagem é repassada aos outros da
  sala com o campo `de` (papel de quem mandou). Com `para` (papel),
  vai só pra aquele jogador — mão do Uno e mapa da Batalha Naval sem
  os outros verem.
- Lugar guardado por 30 min se alguém cair (WhatsApp, app fechado),
  pra reconectar com o mesmo código/token. Anfitrião saindo de
  propósito fecha a sala; convidado saindo libera o lugar.
- Teste com dois clientes: `npm test` (saúde, sala Uno 2 pessoas +
  2 computadores, troca de mensagens, mensagem privada com `para`,
  queda + reconexão, código errado, sala cheia).

## Publicar (só com o ok do Alex — ainda NÃO publicado)
1. Criar repo no GitHub `icarolex/pokemon-tabuleiro-coop` com esta pasta.
2. Render → New Web Service → esse repo → plano **Free** (render.yaml já pronto).
3. Endereço esperado: `https://pokemon-tabuleiro-coop.onrender.com`
   (o jogo aponta para `wss://pokemon-tabuleiro-coop.onrender.com/coop`).
4. Conferir `/saude` e jogar uma partida de verdade antes de anunciar.

## Grátis e limites do Render free
- R$ 0, sem cartão, igual aos outros jogos.
- Dorme após 15 min sem ninguém jogando; a primeira sala do dia demora
  cerca de 1 min para acordar (depois fica rápido).
- 750 horas grátis/mês por conta (compartilhadas com os outros jogos).
