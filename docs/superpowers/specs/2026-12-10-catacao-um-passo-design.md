# Catação em um passo — desenho

Data: 2026-12-10. Etapa 2 da revisão do fluxo de Catação do módulo Drone.

## Por que

Hoje, para refazer a Catação de uma fazenda, o analista passa por três passos separados: abrir a solicitação, soltar o
shape de infestação e, depois que o agente lê os arquivos, clicar em "Gerar prévia". Isso causa três problemas.

- **A prévia sai com a infestação errada (Bug A).** `drone_pedir_geracao` usa a infestação mais recente da
  solicitação (por id). Quando o analista clica em Gerar antes de o agente terminar de ler o envio novo (caso real:
  2 s depois), a geração usa o levantamento antigo. O analista não percebe, porque a tela não mostra de qual envio a
  prévia veio.
- **A prévia aberta trava tudo.** Com uma prévia esperando conferência, não dá para pedir outra. O analista tem que
  descartar à mão antes de mandar o levantamento novo.
- **O painel mostra o envio errado.** `drUltimoEnvio` não filtra pela solicitação, e a consulta de envios traz só os
  5 últimos de todos os tipos. Um envio de obstáculos pode esconder o de infestação, e um envio de outra catação pode
  aparecer como se fosse desta.

O que o usuário quer: **soltar o levantamento novo e receber a prévia para conferir**, sem passos intermediários.

## Objetivos

1. Soltar os arquivos de infestação é a única ação do analista. Se não houver solicitação de catação aberta, ela é
   aberta sozinha. A prévia é pedida sozinha quando os arquivos forem lidos.
2. A prévia é sempre gerada com **exatamente** a infestação daquele envio.
3. Se já existe uma prévia esperando conferência, o novo levantamento a substitui: **descarta sozinha e gera a nova,
   com aviso** (decisão do Leo). O aviso aparece antes de enviar.
4. A prévia antiga só é descartada **depois** que os arquivos novos forem lidos sem erro. Se o arquivo novo der erro,
   a prévia antiga continua lá.
5. O painel mostra o andamento ("Lendo os arquivos" → "Gerando a prévia" → "Pronta para conferir"), e tudo segue
   mesmo com a aba fechada.
6. Na prévia, mostrar de onde ela veio: arquivos, data do envio e quantidade de manchas.
7. Avisar quando o agente está parado, porque nesse caso o pedido fica na fila sem andar e hoje isso não aparece.

## Fora do escopo

- Etapa 3 (baixar e editar obstáculos) e Etapa 4 (fundo de satélite).
- Reiniciar o agente sozinho quando o código muda.
- O fluxo da Normal: continua igual.
- Aviso sobre a Base de Talhões desatualizada.
- O comando `py -m drone.gerar` (linha de comando), que hoje passa por fora da trava do banco. Fica registrado como
  risco conhecido.

## O que seria um fracasso, mesmo funcionando

- Uma prévia boa ser descartada porque o arquivo novo veio quebrado.
- Uma prévia ser descartada enquanto está sendo publicada.
- Duas prévias abertas da mesma fazenda ao mesmo tempo.
- O analista não perceber que a prévia antiga foi substituída.

## Abordagens consideradas

1. **O agente encadeia (escolhida).** O envio é registrado com a marca "gerar ao terminar". Depois de ler os arquivos
   com sucesso, o agente, na mesma passada, descarta a prévia aberta e pede a geração com a infestação daquele envio,
   numa transação só no banco. A geração roda no mesmo ciclo (o ciclo faz `processar_um_envio` antes de `gerar_uma`).
   Funciona com a aba fechada e resolve o Bug A pela raiz, porque a infestação é escolhida pelo envio, não pela mais
   recente.
2. **O navegador encadeia.** O front espera o envio ficar `ok` e então chama descartar e `drone_pedir_geracao`.
   Rejeitada: depende da aba aberta; se o analista fechar, o envio fica lido e a prévia não é pedida.
3. **Uma função do banco faz tudo no momento do envio.** O registro do envio já descarta e cria a geração presa ao
   envio. Rejeitada: descarta a prévia antiga **antes** de saber se o arquivo novo é válido, contrariando o objetivo 4,
   e exige que a geração saiba esperar o envio terminar.

## Como fica

### Banco (migration nova, com arquivo de volta)

- `hub.drone_envios.gerar_ao_terminar boolean not null default false`.
- `hub.drone_registrar_envio` ganha `p_gerar boolean default false`. Ele só vale para `tipo = 'infestacao'`. O valor
  padrão mantém o front antigo funcionando durante a publicação.
- Função nova **`hub.drone_encadear_geracao(p_envio_id bigint) returns bigint`**, `security definer`, executável
  **só por `service_role`** (o agente). Numa transação:
  1. lê o envio; precisa ser `infestacao`, ter `gerar_ao_terminar` e ter uma linha em `drone_infestacoes` com esse
     `envio_id`. Caso contrário, erro;
  2. **idempotente**: se já existe geração com essa `infestacao_id`, devolve o id dela;
  3. a solicitação do envio precisa estar aberta (não `ok`/`cancelado`);
  4. pega a mesma trava de `drone_pedir_geracao` (`pg_advisory_xact_lock` por fazenda e tipo);
  5. prévias da mesma fazenda e tipo:
     - `fila` ou `pronta` sem publicação em andamento → `descartada`, gravando qual geração a substituiu;
     - `pronta` com publicação em andamento (`publicar_pedido_em` preenchido e sem `publicacao_erro`) ou
       `processando` → **não descarta e não gera**. Devolve erro com o motivo;
  6. cria a geração com `infestacao_id` do envio, `pedido_por = enviado_por` do envio e o vínculo com a geração
     substituída, e põe a solicitação em `em_elaboracao` (mesmo `update` de `drone_pedir_geracao`).
- `drone_geracoes` ganha `substitui_geracao_id bigint references hub.drone_geracoes (id)`. Ele alimenta o aviso
  "Esta prévia substituiu a anterior" (chamada minha; ver abaixo).
- `drone_pedir_geracao` (botão manual) passa a recusar quando há envio de infestação da solicitação em `fila` ou
  `processando`. Essa é a outra metade do Bug A.

### Agente (`drone/agente.py`, `drone/banco.py`)

- Em `processar_um_envio`, depois de `processar_envio` dar certo e **antes** de `concluir_envio`, se o envio é de
  infestação com `gerar_ao_terminar`, chama `banco.encadear_geracao(envio_id)` e registra no log. Se o agente cair
  entre os dois, o envio fica `processando`; `drone_pegar_envio` o devolve à fila depois de 15 min, e a releitura é
  segura porque a gravação da infestação e o encadeamento são idempotentes pelo envio.
- Se o encadeamento falhar, **o envio é concluído `ok`** (a infestação foi lida e gravada), com o motivo em `erro`,
  ex.: "Arquivos lidos, mas a prévia não foi pedida: [motivo]". O painel mostra esse motivo e o botão "Gerar prévia"
  como alternativa.
- A geração em si é feita pelo `gerar_uma` do mesmo ciclo, sem mudança.

### Tela (`app/drone-fazenda.js`, `app/drone-dados.js`)

- **Painel de Catação sem prévia aberta**: some o passo "Abrir Catação". Fica uma área de soltar os arquivos e o texto
  "Um levantamento novo substitui a Catação inteira". Ao soltar:
  1. `drone_solicitar` (abre ou reaproveita a solicitação);
  2. sobe os arquivos (como hoje);
  3. `drone_registrar_envio` com `p_gerar = true`.
- **Prévia de Catação esperando conferência**: ganha a ação "Enviar novo levantamento". Ao soltar, uma confirmação
  diz: "Existe uma prévia esperando conferência (RevN). Ela será descartada quando os arquivos novos forem lidos. Se
  os arquivos derem erro, ela continua." Bloqueada enquanto a prévia está sendo publicada.
- **Andamento**: enquanto o envio está em `fila`/`processando` → "Lendo os arquivos"; envio `ok` com geração em
  `fila`/`processando` → "Gerando a prévia" (painel de geração que já existe); geração `pronta` → prévia. Envio com
  erro → mensagem e a área de soltar de novo; a prévia antiga, se houver, continua acessível.
- **Envio certo**: a consulta de envios passa a trazer o último envio de infestação **da solicitação atual** (não os 5
  últimos de qualquer tipo), e `drUltimoEnvio` recebe a solicitação para filtrar.
- **Origem da prévia**: na conferência, mostrar arquivos, data do envio e quantidade de manchas (`n_feicoes` da
  infestação da geração). Quando `substitui_geracao_id` estiver preenchido: "Substituiu a prévia de [data]".
- **Botão "Gerar prévia" manual**: continua existindo como alternativa (encadeamento que falhou, envio antigo sem a
  marca), desabilitado enquanto há envio de infestação pendente.
- **Agente parado**: ler `agente_ultimo_ciclo`; se estiver mais velho que algumas vezes o intervalo do ciclo, mostrar
  "O agente está parado desde HH:MM. O pedido fica na fila até ele voltar."
- Junto: a correção já feita do ícone girando torto no card "O agente está subindo os arquivos" (`app/drone.css`,
  `.dr-nota .ico` com caixa quadrada).

### Ordem de publicação

1. Migration (o padrão `false` mantém o front e o agente atuais funcionando).
2. Agente: `git pull` no servidor Geo e reiniciar o `drone_agente.cmd` (ele é de longa duração).
3. Front (GitHub Pages, sai com o push no `main`).

Se o front novo sair antes do agente novo, o envio fica `ok` sem geração e o painel mostra o botão manual. Funciona,
só não encadeia.

## Decisões minhas (para o Leo conferir)

- Prévia em `fila` também é descartada pelo levantamento novo (ainda não começou; seria gerada com o levantamento
  velho).
- Prévia `processando` não é descartada. Como o agente faz uma coisa por vez, isso só acontece se ele caiu no meio de
  uma geração. Nesse caso o envio fica `ok` com o motivo e o analista resolve à mão.
- Encadeamento que falha não marca o envio como erro: os arquivos foram lidos certo; o que falhou foi o pedido.
- Coluna `substitui_geracao_id` em vez de só descartar, para o aviso "substituiu a anterior" ter de onde vir. Ela só é
  preenchida quando a substituída chegou a ficar `pronta`; uma prévia em `fila` nunca foi vista, e o aviso não faria
  sentido.
- **Publicação contra levantamento novo.** A publicação encerra a solicitação, e depois disso a infestação nova não
  teria onde gerar. Por isso os dois lados se travam:
  - não dá para soltar arquivo novo com publicação em andamento (já previsto);
  - "Publicar" fica desabilitado, e `drone_publicar_pedido` recusa, enquanto houver envio de infestação da
    solicitação em `fila`/`processando`.
  Sobra só a corrida de milissegundos entre os dois; nesse caso o envio fica `ok` com o motivo e o analista reenvia
  depois da publicação.
- **A trava do botão manual respeita a regra das 2 h** que o front já usa (`drEnvioTravado`): envio pendente há mais de
  2 h é considerado travado e não bloqueia `drone_pedir_geracao` nem `drone_publicar_pedido`. Mesmo limite nos dois
  lados.
- **Soltar arquivo durante "Gerando a prévia" é permitido**, com a mesma confirmação. Como o agente faz uma coisa por
  vez, quando ele ler o envio novo a geração em andamento já terminou (fica `pronta` e é descartada) ou ainda está em
  `fila` (é descartada). Só uma geração órfã `processando` (agente caiu no meio) impede o encadeamento.
- **Agente parado** usa uma constante no front (como a das 2 h): sem sinal de vida há mais de 10 min. Quem implementar
  confere o `intervalo_s` real do servidor Geo e ajusta se ele for maior que uns 3 min.

## O que fica com quem implementar

- Como ler o sinal de vida do agente no front: confirmar se o usuário logado consegue ler `drone_parametros`; se não,
  uma função `security definer` pequena que devolve só esse valor.
- Como testar a função SQL: os testes do agente usam banco falso; a função nova precisa de um roteiro de verificação
  contra o banco (escrita em produção precisa de autorização do Leo).
- Desenho visual exato da confirmação e da linha de origem da prévia, seguindo os componentes que o painel já usa
  (`drPasso`, `drLinhaResumo`, `confirmar`).
