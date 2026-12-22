# Catação em um passo — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** soltar os arquivos de infestação é a única ação do analista; o agente lê os arquivos e pede a prévia com exatamente aquela infestação, substituindo a prévia aberta só depois da leitura dar certo.

**Architecture:** o envio é registrado com a marca `gerar_ao_terminar`. O agente, depois de ler o envio com sucesso e antes de concluí-lo, chama `hub.drone_encadear_geracao(envio_id)`, que numa transação descarta a prévia aberta e cria a geração presa à infestação do envio. A tela vira uma área de soltar única com andamento em três passos, mostra a origem da prévia e avisa quando o agente está parado.

**Tech Stack:** PostgreSQL/Supabase (plpgsql, PostgREST), Python 3 (agente, pytest), JavaScript sem build (app/, testes com `node --test`).

**Spec:** `docs/superpowers/specs/2026-12-10-catacao-um-passo-design.md` (aprovado pelo Leo em 10/12, inclusive "Decisões minhas").

## Global Constraints

- Worktree `~/Documents/GitHub/hub-geotech-fix-corte`, branch `feat/catacao-um-passo`. Branch principal: `main`.
- Neste PC, `python` é o atalho da Microsoft Store e não roda. Use `py` (`py -m pytest ...`).
- Migration nova: `supabase/migrations/20261210110000_drone_catacao_um_passo.sql`, com volta em `supabase/migrations/volta/20261210110000_drone_catacao_um_passo_volta.sql`.
- Nada de escrita em produção (migration, push, upload de teste) sem autorização explícita do Leo. Leitura do banco de produção é livre, pelo pooler, senha só via `PGPASSWORD` carregada do `hub-geotech-supabase.env`, sem acento passando pelo shell.
- `p_gerar` tem `default false`: o front e o agente atuais continuam funcionando enquanto a publicação acontece.
- Envio pendente há mais de **2 h** é considerado travado (mesma regra de `drEnvioTravado`, `DR_ENVIO_TRAVA_H = 2`) e não bloqueia nada, nem no front nem no banco.
- Agente parado: sem sinal de vida (`drone_parametros.agente_ultimo_ciclo`) há mais de **10 min**.
- Textos fixos (copiar exatamente):
  - `"Um levantamento novo substitui a Catação inteira."`
  - Confirmação com prévia pronta: `"Existe uma prévia esperando conferência (RevN). Ela será descartada quando os arquivos novos forem lidos. Se os arquivos derem erro, ela continua."` (N = `drRevProx('catacao')`).
  - Confirmação durante a geração: `"Existe uma prévia sendo gerada (RevN). Ela será descartada quando os arquivos novos forem lidos. Se os arquivos derem erro, ela continua."`
  - Passos do andamento: `"Lendo os arquivos"`, `"Gerando a prévia"`, `"Pronta para conferir"`.
  - Agente parado: `"O agente está parado desde HH:MM. O pedido fica na fila até ele voltar."`
  - Origem substituída: `"Substituiu a prévia de DD/MM HH:MM"` (formato de `drQuando`).
  - Encadeamento falho, gravado em `drone_envios.erro`: `"Arquivos lidos, mas a prévia não foi pedida: <motivo>"`.
- O fluxo da Normal não muda. O comando `py -m drone.gerar` continua por fora da trava (risco conhecido, fora do escopo).

## Review Focus

1. **Arquivo novo quebrado com prévia pronta:** a prévia antiga continua intacta e o envio fica `erro` (Tarefa 3, `test_envio_com_erro_nao_encadeia`).
2. **Agente cai entre o encadeamento e o `concluir_envio`:** a releitura do mesmo envio devolve a mesma geração, sem criar outra nem descartar a nova (Tarefa 1, `test_encadear_e_idempotente`).
3. **Dois levantamentos seguidos da mesma fazenda (duas abas):** no fim existe uma prévia aberta só, presa à infestação do último envio (Tarefa 1, `test_dois_envios_seguidos_deixam_uma_previa`).
4. **Publicação em andamento quando o envio é lido:** encadear recusa, a prévia em publicação não é tocada, o envio fica `ok` com o motivo (Tarefa 1, `test_publicacao_em_andamento_bloqueia`; Tarefa 3, `test_encadeamento_falho_conclui_ok_com_motivo`).
5. **Front antigo durante a publicação:** `drone_registrar_envio` chamado sem `p_gerar` continua aceito e grava `gerar_ao_terminar = false`; o agente não encadeia (Tarefa 1, `test_registrar_sem_p_gerar_continua_valendo`; Tarefa 3, `test_envio_sem_marca_nao_encadeia`).

---

### Tarefa 1: Banco — marca no envio e `drone_encadear_geracao`

**Files:**
- Create: `supabase/migrations/20261210110000_drone_catacao_um_passo.sql`
- Create: `tests/drone/test_catacao_sql.py`
- Modify (só se a cadeia de migrações não subir no banco local): `tests/fluxo/stub_postgis.sql`

**Interfaces:**
- Produces:
  - `hub.drone_envios.gerar_ao_terminar boolean not null default false`
  - `hub.drone_geracoes.substitui_geracao_id bigint references hub.drone_geracoes (id)`
  - `hub.drone_registrar_envio(p_cod_faz int, p_tipo text, p_classe_m int, p_solicitacao_id bigint, p_arquivos text[], p_gerar boolean default false) returns bigint`
  - `hub.drone_encadear_geracao(p_envio_id bigint) returns bigint` (só `service_role`)
  - fixture `banco_drone` (psycopg, autocommit) e helpers `como_editor(con, uid, sql, params)` / `como_servico(con, sql, params)` que devolvem linhas ou `('ERRO', mensagem)`.

- [ ] **Step 1: Fixture do banco local.** Em `tests/drone/test_catacao_sql.py`, fixture de módulo `banco_drone` que usa `tests.fluxo.hublocal.banco(RAIZ)` e aplica `migracoes(RAIZ)` inteiras com `aplicar` (o `stub_postgis.sql` troca a geometria por texto). Se alguma migração do Drone falhar por falta de função PostGIS, acrescente o stub que falta em `tests/fluxo/stub_postgis.sql` no mesmo padrão (função que devolve o argumento). Helpers `como_editor` (mesmo esquema do fixture `como` de `tests/fluxo/conftest.py`: `request.jwt.claim.sub`, `set local role authenticated`) e `como_servico` (`set local role service_role`). Helper `cenario(con)` cria fazenda, um usuário editor do Drone (`hub.usuarios` + `hub.usuario_modulos (usuario_id, 'drone', nivel 'editor')`), uma solicitação de catação aberta e devolve `(cod, uid, sol_id)`; helper `envio_lido(con, cod, sol, uid, gerar=True)` insere um `drone_envios` de infestação já `processando` e a `drone_infestacoes` com esse `envio_id` e `n_feicoes = 3`, devolvendo `(envio_id, infestacao_id)`.

- [ ] **Step 2: Testes que falham.**

```python
def test_registrar_com_p_gerar_marca_o_envio(banco_drone): ...
    # como_editor drone_registrar_envio(..., p_gerar => true) para infestação
    assert select gerar_ao_terminar from hub.drone_envios where id = <id>  == True
def test_registrar_sem_p_gerar_continua_valendo(banco_drone): ...
    # chamada com os 5 parâmetros antigos (por nome) funciona e grava False
def test_encadear_cria_geracao_presa_ao_envio(banco_drone): ...
    # geração nova: infestacao_id == infestação do envio, pedido_por == enviado_por,
    # status 'fila', substitui_geracao_id is None; solicitação vira 'em_elaboracao'
def test_encadear_descarta_previa_pronta_e_aponta_substituida(banco_drone): ...
    # geração antiga 'pronta' vira 'descartada'; nova.substitui_geracao_id == antiga.id
def test_encadear_descarta_previa_em_fila_sem_apontar(banco_drone): ...
    # antiga 'fila' vira 'descartada'; nova.substitui_geracao_id is None
def test_publicacao_em_andamento_bloqueia(banco_drone): ...
    # antiga 'pronta' com publicar_pedido_em = now() e publicacao_erro null:
    # resultado ('ERRO', ...) com 'publica' no texto; antiga continua 'pronta'; nenhuma geração nova
def test_publicacao_com_erro_nao_bloqueia(banco_drone): ...
    # antiga 'pronta' com publicar_pedido_em e publicacao_erro preenchido: é descartada e a nova é criada
def test_geracao_processando_bloqueia(banco_drone): ...
    # antiga 'processando': ('ERRO', ...), antiga intacta, nenhuma nova
def test_encadear_e_idempotente(banco_drone): ...
    # duas chamadas com o mesmo envio devolvem o mesmo id; só 1 geração com essa infestacao_id
def test_dois_envios_seguidos_deixam_uma_previa(banco_drone): ...
    # envio A encadeia (vira 'pronta' à mão), envio B encadeia: só a de B está em fila/processando/pronta
def test_encadear_recusa_envio_sem_marca_ou_sem_infestacao(banco_drone): ...
    # gerar=False -> ERRO; envio sem linha em drone_infestacoes -> ERRO; tipo 'obstaculos' -> ERRO
def test_encadear_recusa_solicitacao_encerrada(banco_drone): ...
    # solicitação 'ok' ou 'cancelado' -> ERRO
def test_encadear_so_para_service_role(banco_drone): ...
    # como_editor -> ('ERRO', ...) de permissão
```

- [ ] **Step 3: Rodar e ver falhar.** `py -m pytest tests/drone/test_catacao_sql.py -v` → FAIL (colunas/funções inexistentes).

- [ ] **Step 4: Migration.** Em `20261210110000_drone_catacao_um_passo.sql`, dentro de `begin; … commit;` e terminando com `notify pgrst, 'reload schema';`:
  - as duas colunas (`add column if not exists`);
  - `drop function if exists hub.drone_registrar_envio(int, text, int, bigint, text[]);` antes de criar a versão com `p_gerar` (duas sobrecargas deixam a chamada do PostgREST sem `p_gerar` ambígua). Corpo igual ao de `20261009090000_drone_melhorias.sql`, gravando `gerar_ao_terminar = coalesce(p_gerar, false) and p_tipo = 'infestacao'`. Mesmos `revoke`/`grant` que a função tinha (`authenticated, service_role`);
  - `hub.drone_encadear_geracao`, `security definer`, `set search_path = hub`, seguindo a ordem do spec (§ Banco, itens 1 a 6): lê o envio `for update`; valida tipo, marca e infestação; idempotência por `infestacao_id`; solicitação aberta; `pg_advisory_xact_lock(hashtext('drone_geracao_' || cod_faz || '_' || tipo))` (a mesma chave de `drone_pedir_geracao`); recusa se houver geração `processando` ou `pronta` com publicação em andamento (`publicar_pedido_em is not null and publicacao_erro is null`); descarta as `fila`/`pronta` restantes guardando o id da `pronta` descartada; insere a geração com `infestacao_id`, `pedido_por = enviado_por`, `substitui_geracao_id`; faz o mesmo `update` de solicitação de `drone_pedir_geracao` (`status = 'em_elaboracao'`, `iniciado_em = coalesce(...)`, `responsavel_id = coalesce(responsavel_id, enviado_por)`). Mensagens de recusa em português, começando por o que impede ("A prévia aberta está sendo publicada…", "Uma prévia está sendo gerada agora…").
  - `revoke all on function hub.drone_encadear_geracao(bigint) from public, anon, authenticated; grant execute … to service_role;`

- [ ] **Step 5: Rodar e ver passar.** `py -m pytest tests/drone/test_catacao_sql.py -v` → PASS.

- [ ] **Step 6: Commit.** `git add supabase/migrations/20261210110000_drone_catacao_um_passo.sql tests/drone/test_catacao_sql.py tests/fluxo/stub_postgis.sql` e `git commit -m "feat(drone): envio de infestação encadeia a prévia no banco"`.

### Tarefa 2: Banco — travas do botão manual e da publicação, e a volta

**Files:**
- Modify: `supabase/migrations/20261210110000_drone_catacao_um_passo.sql`
- Create: `supabase/migrations/volta/20261210110000_drone_catacao_um_passo_volta.sql`
- Test: `tests/drone/test_catacao_sql.py`

**Interfaces:**
- Consumes: fixture e helpers da Tarefa 1.
- Produces: `drone_pedir_geracao` e `drone_publicar_pedido` com as mesmas assinaturas, recusando quando há envio de infestação da solicitação em `fila`/`processando` com `enviado_em > now() - interval '2 hours'`.

- [ ] **Step 1: Testes que falham.**

```python
def test_pedir_geracao_recusa_com_envio_pendente(banco_drone): ...
    # envio de infestação da solicitação em 'fila' há 5 min -> ('ERRO', ...) com 'lendo' ou 'arquivos' no texto
def test_pedir_geracao_ignora_envio_travado_ha_mais_de_2h(banco_drone): ...
    # mesmo envio com enviado_em = now() - 3h -> geração criada
def test_publicar_recusa_com_envio_pendente(banco_drone): ...
    # geração 'pronta' + envio pendente da mesma solicitação -> ERRO; publicar_pedido_em continua null
def test_publicar_ignora_envio_travado(banco_drone): ...
def test_volta_desfaz_tudo(banco_drone_descartavel): ...
    # aplica a volta num banco novo: colunas e drone_encadear_geracao somem;
    # drone_registrar_envio volta a ter 5 parâmetros e funciona
```

- [ ] **Step 2: Rodar e ver falhar.** `py -m pytest tests/drone/test_catacao_sql.py -k "pedir or publicar or volta" -v` → FAIL.

- [ ] **Step 3: Implementar.** Na mesma migration, `create or replace` de `hub.drone_pedir_geracao(bigint, jsonb)` (corpo atual em `20261008090000_drone_parte2.sql:257`) e de `hub.drone_publicar_pedido(bigint, text)` (mesmo arquivo, `:317`), cada uma com a checagem nova logo depois de achar a solicitação. Mensagens: `'Os arquivos de infestação ainda estão sendo lidos. Espere a leitura terminar.'` em ambas. A volta recria os corpos antigos das três funções (copiados dos arquivos de origem), recria `drone_registrar_envio` com 5 parâmetros e os grants, dá `drop function hub.drone_encadear_geracao(bigint)` e `drop column` das duas colunas, com cabeçalho dizendo para voltar antes o `app/` e o agente. Fixture `banco_drone_descartavel` (banco novo por teste) na mesma linha da Tarefa 1.

- [ ] **Step 4: Rodar e ver passar.** `py -m pytest tests/drone/test_catacao_sql.py -v` → PASS (todos).

- [ ] **Step 5: Commit.** `git commit -m "feat(drone): trava gerar e publicar enquanto a infestação é lida; volta da migration"`.

### Tarefa 3: Agente — encadear antes de concluir o envio

**Files:**
- Modify: `drone/banco.py` (seção "escrita", junto de `concluir_envio`)
- Modify: `drone/agente.py:56-70` (`processar_um_envio`)
- Test: `tests/drone/test_agente.py`

**Interfaces:**
- Consumes: `hub.drone_encadear_geracao(p_envio_id)` (Tarefa 1); o envio devolvido por `pegar_envio()` já traz `gerar_ao_terminar`.
- Produces: `DroneBanco.encadear_geracao(envio_id: int) -> int`, que levanta `ErroGeracao(<message do banco>)` quando a função recusa (o `Hub.rpc` levanta `RuntimeError('drone_encadear_geracao: HTTP 400 {json}')`; extraia o campo `message` do JSON, com o texto bruto como reserva).

- [ ] **Step 1: Testes que falham** (banco falso com `pegar_envio`, `concluir_envio`, `encadear_geracao`; `processar_envio` trocado por `monkeypatch.setattr('drone.agente.processar_envio', ...)`):

```python
def test_envio_com_marca_encadeia_antes_de_concluir(monkeypatch):
    # chamadas registradas em ordem: [('encadear', 7), ('concluir', 7, 'ok', None)]
def test_envio_sem_marca_nao_encadeia(monkeypatch):
    # gerar_ao_terminar False -> nenhuma chamada a encadear; concluir (7, 'ok', None)
def test_envio_de_obstaculos_nao_encadeia(monkeypatch): ...
def test_encadeamento_falho_conclui_ok_com_motivo(monkeypatch):
    # encadear levanta ErroGeracao('A prévia aberta está sendo publicada.')
    # concluir (7, 'ok', 'Arquivos lidos, mas a prévia não foi pedida: A prévia aberta está sendo publicada.')
def test_envio_com_erro_nao_encadeia(monkeypatch):
    # processar_envio levanta ErroGeracao('x.shp não tem nenhuma feição.') -> sem encadear; concluir (7, 'erro', ...)
def test_encadear_geracao_extrai_mensagem_do_banco():
    # BancoTeste (como em test_banco_leitura.py) cujo rpc levanta
    # RuntimeError('drone_encadear_geracao: HTTP 400 {"code":"P0001","message":"Uma prévia está sendo gerada agora."}')
    # -> pytest.raises(ErroGeracao, match='Uma prévia está sendo gerada agora.')
```

- [ ] **Step 2: Rodar e ver falhar.** `py -m pytest tests/drone/test_agente.py -v` → FAIL.

- [ ] **Step 3: Implementar.** `encadear_geracao` em `banco.py`. Em `processar_um_envio`, depois do `_log` do resultado de `processar_envio` e antes de `concluir_envio`: se `e['tipo'] == 'infestacao' and e.get('gerar_ao_terminar')`, chama `banco.encadear_geracao(e['id'])` e loga `prévia pedida (geração N)`; qualquer exceção do encadeamento vira o texto `Arquivos lidos, mas a prévia não foi pedida: <motivo>`, logado e passado como `erro` do `concluir_envio(e['id'], 'ok', erro)`. Os ramos de erro da leitura não mudam.

- [ ] **Step 4: Rodar e ver passar.** `py -m pytest tests/drone -v` → PASS (a suíte inteira do Drone).

- [ ] **Step 5: Commit.** `git commit -m "feat(drone): agente pede a prévia ao terminar de ler a infestação"`.

### Tarefa 4: Tela — regras puras

**Files:**
- Modify: `app/drone-dados.js`
- Test: `tests/app/drone_puro.test.js`

**Interfaces:**
- Produces (globais, sem DOM):
  - `drUltimoEnvio(envios, tipo, solId?)`: com `solId`, só envios com `solicitacao_id === solId`; sem ele, comportamento atual (obstáculos continuam chamando com 2 argumentos).
  - `drEnvioPendente(e, agora) -> boolean`: `fila`/`processando` e não `drEnvioTravado`.
  - `drEstadoPainel({doc, sol, ger, edita, env})`: além dos estados de hoje, devolve `'lendo'` quando `doc === 'catacao'`, `drEnvioPendente(env, agora)` e a geração não está publicando. Com publicação em andamento continua `'publicando'`.
  - `drPassosCatacao({env, ger}) -> {atual: 1|2|3, titulos: ['Lendo os arquivos','Gerando a prévia','Pronta para conferir']}`: envio pendente → 1; geração `fila`/`processando` → 2; geração `pronta` → 3.
  - `drPodeGerarManual(sol, env, agora) -> boolean`: `drPodeGerarCatacao(sol) && !drEnvioPendente(env, agora)`.
  - `drAgenteParado(ultimoCicloIso, agora) -> string|null`: `null` se vazio, inválido ou com menos de `DR_AGENTE_PARADO_MIN = 10` minutos; senão a hora `HH:MM` (via `drHora`, de `drone-fazenda.js`; o teste carrega os dois arquivos e o navegador também, então não precisa mover).
  - `drConfirmacaoSubstituir(ger, rev) -> string|null`: texto de confirmação das Global Constraints para `ger.status === 'pronta'` (não publicando) e para `fila`/`processando`; `null` sem geração.
  - `drOrigemPrevia(inf, substituida) -> [[rotulo, valor], ...]`: `['Arquivos', inf.arquivo_origem]`, `['Enviado em', drQuando(inf.enviado_em)]`, `['Manchas', String(inf.n_feicoes)]`, e, com `substituida`, a linha `['Substituiu', 'a prévia de ' + drQuando(substituida.concluido_em)]`.

- [ ] **Step 1: Testes que falham**, no estilo do arquivo (`ctx.<função>`), com datas fixas (`const AGORA = new Date('2026-12-10T15:00:00Z')`):
  - `drUltimoEnvio` com `solId` ignora envio de outra solicitação e envio de obstáculos mais novo;
  - `drEnvioPendente`: `fila` de 5 min → true; `fila` de 3 h → false; `ok` → false;
  - `drEstadoPainel`: catação com envio pendente e geração `pronta` → `'lendo'`; com geração publicando → `'publicando'`; envio `erro` + geração `pronta` → `'previa'`; doc `normal` com envio de infestação pendente → `'montando'`;
  - `drPassosCatacao`: os três casos acima dão `atual` 1, 2, 3;
  - `drAgenteParado`: `''` → null; 5 min atrás → null; 25 min atrás → string no formato `/^\d{2}:\d{2}$/`;
  - `drConfirmacaoSubstituir({status:'pronta'}, 4)` contém `'(Rev4)'` e `'Se os arquivos derem erro, ela continua.'`; `{status:'fila'}` contém `'sendo gerada'`; `null` → null;
  - `drOrigemPrevia` com e sem `substituida` (3 e 4 linhas; a 4ª começa com `'a prévia de '`).

- [ ] **Step 2: Rodar e ver falhar.** `node --test tests/app/drone_puro.test.js` → FAIL.

- [ ] **Step 3: Implementar** as funções em `app/drone-dados.js`. `drEstadoPainel` lê `agora` de `new Date()` internamente (aceite `agora` opcional no objeto para o teste).

- [ ] **Step 4: Rodar e ver passar.** `node --test tests/app/drone_puro.test.js` → PASS, inclusive os testes antigos.

- [ ] **Step 5: Commit.** `git commit -m "feat(drone): regras da tela para catação em um passo"`.

### Tarefa 5: Tela — carregar, painéis e envio

**Files:**
- Modify: `app/drone-fazenda.js` (`drCarregarFazenda` :20-50, `drPainel_catacao` :485-505, `drPainel_gerando` :508, `drPainel_previa` :529, `drEnviarArquivos` :604-630, `drAbrirCatacao` :666, `drGerarCatacao` :673, e o despacho de estados que chama `drPainel_<estado>`)
- Modify: `app/drone.css` (só se faltar estilo para os passos/linhas novos; reuse `.dr-passos`, `.drp-gerando-passos`, `.dr-nota`, `.dr-row`)
- Test: `tests/app/drone_puro.test.js`

**Interfaces:**
- Consumes: tudo da Tarefa 4; RPCs `drone_solicitar`, `drone_registrar_envio(..., p_gerar)`.
- Produces: `DR.info.envios` com `solicitacao_id,gerar_ao_terminar` e o último envio de infestação da solicitação de catação aberta; `DR.info.agente` (`agente_ultimo_ciclo`); `DR.info.origem = {inf, substituida}` quando há geração de catação `pronta`.

- [ ] **Step 1: Testes de painel que falham** (as funções `drPainel_*` só montam HTML; prepare `ctx.DR` com `info`, `geo`, `doc: 'catacao'`, `cod`, e stubs de `podeEditar`, `fmtNum` se necessário):
  - `drPainel_catacao()` sem solicitação: `corpo` contém `'Um levantamento novo substitui a Catação inteira.'` e a área `dr-solta`, e **não** contém `'Abrir Catação'`;
  - `drPainel_catacao()` com envio `ok` que tem `erro` e sem geração: `corpo` mostra o motivo e o `rodape` tem o botão "Gerar prévia" habilitado;
  - `drPainel_lendo()`: contém os três títulos de `drPassosCatacao` e, com `DR.info.agente` de 30 min atrás, `'O agente está parado desde'`;
  - `drPainel_previa()` de catação com `DR.info.origem`: contém `'Manchas'` e `'Substituiu'`; tem a ação "Enviar novo levantamento"; o botão Publicar sai `disabled` quando há envio pendente da solicitação.

- [ ] **Step 2: Rodar e ver falhar.** `node --test tests/app/drone_puro.test.js` → FAIL.

- [ ] **Step 3: Implementar.**
  - `drCarregarFazenda`: acrescente `solicitacao_id,gerar_ao_terminar` ao select de envios; quando existir solicitação de catação aberta, busque também o último envio de infestação dela (`.eq('tipo','infestacao').eq('solicitacao_id', id).order('id',{ascending:false}).limit(1)`) e junte a `envios` sem duplicar por `id`; leia `drone_parametros` `agente_ultimo_ciclo` no `Promise.all` (o select está liberado para `authenticated`); acrescente `infestacao_id,substitui_geracao_id,concluido_em` ao select de gerações e, com geração de catação `pronta`, carregue `drone_infestacoes (id,arquivo_origem,n_feicoes,enviado_em)` e, se houver `substitui_geracao_id`, `drone_geracoes (id,concluido_em)` dessa geração. Mantenha o padrão `drRespostaValida` depois de cada `await`.
  - Passe `env: drUltimoEnvio(DR.info.envios,'infestacao',sol?.id)` para `drEstadoPainel`; `drOcupado` já faz o polling enquanto há envio pendente.
  - `drPainel_catacao`: sem o passo "Abrir Catação" (apague `drAbrirCatacao`); texto fixo + área de soltar; erro do envio acima da área; envio `ok` sem geração mostra `env.erro` (quando houver) e o botão manual, habilitado por `drPodeGerarManual`.
  - `drPainel_lendo` novo: passos de `drPassosCatacao` no mesmo HTML de `drPainel_gerando` (`drp-gerando-passos`), aviso de agente parado, e, se houver geração `pronta`, a nota de que ela continua até a leitura terminar com botão para abri-la (`drPrevAbrir`).
  - `drPainel_gerando`, para catação: usa os mesmos três passos (atual 2) e o aviso de agente parado.
  - `drPainel_previa`, para catação: linhas de `drOrigemPrevia` com `drLinhaResumo`; ação "Enviar novo levantamento" (`drEnviar('infestacao')` e área de soltar); Publicar `disabled` com `drEnvioPendente`.
  - `drEnviarArquivos`, para infestação: antes de subir, se `drConfirmacaoSubstituir(ger, drRevProx('catacao'))` devolver texto, peça `confirmar(texto,{titulo:'Novo levantamento',ok:'Enviar'})` e pare se negado; recuse com publicação em andamento (`drPublicando(ger)`); `sol = drAtual().sol?.id || await drRpc('drone_solicitar',{p_cod_faz:cod,p_tipo:'catacao',p_data_desejada:null,p_observacao:null})`; registre com `p_gerar: true`. A confirmação vem antes de `Mo.ocupado` e antes de qualquer `await` que apague `window.event` (pegue o botão com `drBotao()` primeiro, como hoje).
  - `drGerarCatacao`: continua, chamado só pelo botão manual.

- [ ] **Step 4: Rodar e ver passar.** `node --test tests/app/drone_puro.test.js` → PASS.

- [ ] **Step 5: Conferência visual sem escrever no banco.** Abra o Hub local (`app/index.html` servido estático) com a conta de teste `HUB_CONTA_TESTE`, numa fazenda com catação vigente, e confira só leitura: painel de catação sem "Abrir Catação", aviso de agente parado se o agente estiver fora, zero erro de console. **Não solte arquivo**: isso grava em produção.

- [ ] **Step 6: Commit.** `git commit -m "feat(drone): catação em um passo na tela (soltar, andamento, origem da prévia)"`.

### Tarefa 6: Publicação (só com autorização do Leo)

**Files:** nenhum de código; atualizar `docs/superpowers/specs/2026-12-10-catacao-um-passo-design.md` só se algo mudou na implementação.

- [ ] **Step 1:** Rodar tudo: `py -m pytest tests/drone -v` e `node --test tests/app/drone_puro.test.js` → PASS. Pedir revisão do branch (`superpowers:requesting-code-review`).
- [ ] **Step 2 (Leo autoriza):** aplicar a migration no banco de produção. Conferir por leitura: `select gerar_ao_terminar from hub.drone_envios limit 1` e `select to_regprocedure('hub.drone_encadear_geracao(bigint)')` não nulos.
- [ ] **Step 3 (Leo autoriza):** merge em `main` (antes, `git pull --rebase` no `main` local, que tem o commit 18298bb não publicado) e push. No servidor Geo: `git pull` e reiniciar o `drone_agente.cmd`; conferir no log `agente do Drone iniciado` e o `intervalo_s` real do `config.json` (se passar de ~3 min, ajustar `DR_AGENTE_PARADO_MIN`).
- [ ] **Step 4 (Leo testa):** numa fazenda real, soltar um levantamento com prévia aberta: ver "Lendo os arquivos" → "Gerando a prévia" → prévia com a origem e "Substituiu a prévia de …". Conferir no banco que a geração nova tem `infestacao_id` do envio.
- [ ] **Step 5:** apagar a worktree `hub-geotech-fix-corte` depois do merge.
