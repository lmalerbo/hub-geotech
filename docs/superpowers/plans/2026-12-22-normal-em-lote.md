# Normal em lote — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** na montagem do Normal, marcar todos os talhões, escolher a fonte de todos de uma vez e, com Shape,
ver antes de gerar quais talhões o shape não cobre e decidir no painel.

**Architecture:**
- O agente, ao ler um envio de ajuste, cruza o shape com os talhões da fazenda na Base do dia, com a mesma
  função de recorte da geração. Ele grava a lista numa coluna nova, `hub.drone_envios.talhoes_cobertos`.
- O front lê essa coluna junto com o envio e calcula os não cobertos.
- "Todos", "Fonte de todos" e as duas saídas do aviso são regras puras em `app/drone-dados.js`, ligadas ao
  painel e ao mapa em `app/drone-fazenda.js`.

**Tech Stack:**
- Python 3.13 (shapely 2, geopandas, pyogrio) no agente `drone/`;
- Postgres/Supabase (migration SQL);
- JS puro sem build no front `app/`;
- testes com `pytest` (banco local com stub de PostGIS) e `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-22-normal-em-lote-design.md`

## Global Constraints

- Regra de cobertura: o talhão está coberto se `so_poligonos(make_valid(shape ∩ talhão)).area >= MINIMO_M2`
  (`MINIMO_M2 = 1.0`, em 31983), exatamente o recorte de `montar_normal` em `drone/montagem.py`.
- A cobertura é só aviso. Um envio de ajuste nunca vai para `erro` por causa dela (Base ilegível, função do
  banco ausente etc.).
- `talhoes_cobertos` nulo = sem lista: o painel não avisa nem trava. `[]` = o shape não cobre nenhum talhão.
- Talhão `fora_da_base` nunca entra em Incluir.
- Textos exatos:
  - aviso: `O shape não cobre 1 talhão: 4.` / `O shape não cobre 3 talhões: 12, 15, 20.`
    (`drPlural(n,'talhão','talhões')`);
  - botões: `Tirar do projeto`, `Deixar como estão`, `Tirar da seleção`; ferramenta: `Todos`
    (ícone `done_all`);
  - seletor: rótulo `Fonte de todos`, botões `Sistema` e `Shape`;
  - bloqueio: `Resolva os talhões que o shape não cobre.`
- Front: estilo compacto do arquivo (funções de uma linha quando cabem), `esc()` em todo texto interpolado,
  `Number(n)` em todo número posto dentro de `onclick`.
- Nada de push no `main` (ele publica o front). Migration em produção só com autorização do Leo.
- Commits em português, terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- **Agente novo rodando antes da migration** (a função do banco ainda não existe): o envio fica `ok`, sem
  lista. É o teste `test_falha_ao_gravar_cobertura_nao_derruba_o_envio` da Task 3.
- **Shape trocado depois do aviso** (envio novo ainda em `fila`): o aviso some até o envio novo ficar `ok`.
  É o teste "não cobertos: só com envio ok e lista" da Task 4.
- **Seleção mudada depois do aviso** (talhão trocado para Sistema ou desmarcado): o aviso recalcula sozinho
  e não guarda estado. Teste da Task 4.
- **Shape fora da fazenda inteira** (`talhoes_cobertos = []`): todos os talhões em Shape aparecem no aviso,
  ao contrário de `null`. Teste da Task 4.
- **"Todos" com talhão em Remover e talhão fora da Base:** o com projeto vai para Incluir e o fora da Base
  fica em Remover. Teste da Task 4.

---

### Task 1: Banco — coluna e função para o agente gravar a cobertura

**Files:**
- Create: `supabase/migrations/20261222090000_drone_normal_em_lote.sql`
- Create: `supabase/migrations/volta/20261222090000_drone_normal_em_lote_volta.sql`
- Test: `tests/drone/test_normal_lote_sql.py`

**Interfaces:**
- Produces:
  - coluna `hub.drone_envios.talhoes_cobertos int[]`, nula por padrão e legível por `authenticated` pelo
    grant de tabela que já existe;
  - `hub.drone_gravar_cobertura_ajuste(p_envio_id bigint, p_talhoes int[]) returns void`, executável só por
    `service_role`. Grava `coalesce(p_talhoes, '{}')` e só em envio com `tipo = 'ajuste'`.

- [ ] **Step 1: Write the failing tests** em `tests/drone/test_normal_lote_sql.py`. Siga o molde de
  `tests/drone/test_catacao_sql.py`: fixture `banco_drone` por módulo, `banco_drone_descartavel` para a
  volta, `cenario`, `como_servico` e `como_editor` de `tests/drone/banco_local.py`. Use um ajudante que
  insere um envio `(cod_faz, tipo, arquivos, status, enviado_por)` e devolve o id.
  - `test_servico_grava_cobertura_do_ajuste`: envio `ajuste` `ok`; como serviço, grava `[10, 3]`; como
    editor, `select talhoes_cobertos ...` devolve `[([10, 3],)]`.
  - `test_lista_nula_vira_vazia`: gravar `null` resulta em `[]`.
  - `test_so_vale_para_envio_de_ajuste`: envio `obstaculos` (com `classe_m = 15`) continua com `null`.
  - `test_editor_nao_grava`: `como_editor` chamando a função devolve `('ERRO', ...)` com `permission denied`
    na mensagem.
  - `test_volta_desfaz_tudo`: depois de aplicar a volta (`aplicar` de `tests.fluxo.hublocal`), não há
    coluna `talhoes_cobertos` em `information_schema.columns` nem `drone_gravar_cobertura_ajuste` em
    `pg_proc`.

- [ ] **Step 2: Run to verify they fail**
  Run: `python -m pytest -q -p no:cacheprovider tests/drone/test_normal_lote_sql.py`
  Expected: FAIL (coluna/função inexistente).

- [ ] **Step 3: Write the migration and the volta.**
  - Cabeçalho de comentário citando a spec, como `20261210120000_drone_esperas.sql`.
  - Corpo em `begin; ... commit;`:
    - `alter table ... add column if not exists`;
    - a função em `language sql security definer set search_path = hub`;
    - `revoke all ... from public, anon, authenticated` e `grant execute ... to service_role`;
    - `notify pgrst, 'reload schema';`.
  - A volta derruba a função e a coluna.

- [ ] **Step 4: Run to verify they pass**
  Run: `python -m pytest -q -p no:cacheprovider tests/drone/`
  Expected: PASS, inclusive os testes de SQL que já existiam (a cadeia inteira de migrações roda em cada
  módulo).

- [ ] **Step 5: Commit** — `feat(drone): coluna e função para gravar a cobertura do shape de ajuste`

---

### Task 2: Agente — função de cobertura com o recorte da geração

**Files:**
- Modify: `drone/montagem.py`
- Test: `tests/drone/test_montagem.py`

**Interfaces:**
- Produces:
  - `uniao_do_ajuste(ajuste: list)`: `unary_union` das feições com `make_valid`, ou `None` se a lista
    está vazia;
  - `recorte_do_shape(shape, talhao)`: `so_poligonos(make_valid(shape.intersection(talhao)))`;
  - `talhoes_cobertos(ajuste: list, talhoes) -> list[int]`: números dos talhões (de `_base(talhoes)`)
    cujo recorte tem área `>= MINIMO_M2`, em ordem crescente; `[]` se `ajuste` está vazio.
- `montar_normal` passa a usar `uniao_do_ajuste` e `recorte_do_shape` no lugar do código em linha.
  O comportamento não muda.

- [ ] **Step 1: Write the failing tests** em `tests/drone/test_montagem.py`, com a fixture `base` que já
  existe (talhões 1, 2 e 3 de 100 × 100 m, lado a lado em x):
  - `test_cobertos_so_o_talhao_tocado`: `talhoes_cobertos([box(10, 10, 90, 90)], base) == [1]`.
  - `test_cobertos_varias_feicoes`: `[box(10, 10, 50, 50), box(210, 10, 290, 90)]` dá `[1, 3]`.
  - `test_lasca_abaixo_de_1m2_nao_cobre`: `[box(0, 0, 100.005, 100)]` (0,5 m² no talhão 2) dá `[1]`, e
    `[box(0, 0, 100.02, 100)]` (2 m²) dá `[1, 2]`.
  - `test_sem_ajuste_nada_coberto`: `talhoes_cobertos([], base) == []`.
  - `test_cobertura_e_geracao_concordam`: com o ajuste `[box(0, 0, 100.005, 100)]`, `montar_normal`
    incluindo os talhões 1 e 2 por shape levanta `ErroGeracao` com `'não cobre os talhões 2'`, e
    `talhoes_cobertos` não lista o 2. Os outros argumentos seguem
    `test_shape_que_nao_cobre_o_talhao_da_erro_listando`.

- [ ] **Step 2: Run to verify they fail**
  Run: `python -m pytest -q -p no:cacheprovider tests/drone/test_montagem.py`
  Expected: FAIL com `ImportError` de `talhoes_cobertos`.

- [ ] **Step 3: Implement** as três funções em `drone/montagem.py` e troque, em `montar_normal`, a linha
  `shape = unary_union(...)` e o `so_poligonos(make_valid(shape.intersection(base[n])))` pelas funções novas.

- [ ] **Step 4: Run to verify they pass**
  Run: `python -m pytest -q -p no:cacheprovider tests/drone/test_montagem.py tests/drone/test_gerador.py`
  Expected: PASS (os testes antigos de `montar_normal` e da geração seguem verdes).

- [ ] **Step 5: Commit** — `feat(drone): talhoes_cobertos com o mesmo recorte da geração`

---

### Task 3: Agente — leitura do envio de ajuste grava a cobertura

**Files:**
- Modify: `drone/envios.py`, `drone/banco.py`, `drone/agente.py`
- Test: `tests/drone/test_envios.py`, `tests/drone/test_agente.py`

**Interfaces:**
- Consumes:
  - `talhoes_cobertos(ajuste, talhoes)` (Task 2);
  - `hub.drone_gravar_cobertura_ajuste(p_envio_id, p_talhoes)` (Task 1);
  - `talhoes_da_fazenda(caminho: Path, cod_faz)` e `arquivo_mais_recente(pasta, padrao) -> (data, Path)`,
    de `drone/base_talhoes.py`.
- Produces:
  - `DroneBanco.gravar_cobertura_ajuste(envio_id, talhoes)`: `self.rpc('drone_gravar_cobertura_ajuste',
    {'p_envio_id': envio_id, 'p_talhoes': talhoes})`;
  - `processar_envio(envio, banco, pasta, arquivo_base=None) -> str`. Para `ajuste`, depois de
    `gravar_ajuste`, calcula e grava a cobertura dentro de um `try/except Exception`; qualquer falha só muda
    o texto devolvido;
  - texto do log: `shape de ajuste: N feições; talhões cobertos: 1, 2` (`nenhum` se a lista está vazia),
    ou `shape de ajuste: N feições; cobertura não calculada: <motivo>`. Sem `arquivo_base`, o motivo é
    `sem a Base de Talhões`;
  - `processar_um_envio(banco, c=None)`: só para envio `ajuste` com `c`, acha a Base com
    `arquivo_mais_recente(c['base_talhoes_pasta'], c['base_talhoes_padrao'])`. Uma falha aí é registrada no
    log e vira `None`. Depois chama `processar_envio(e, banco, PASTA_TRABALHO, arquivo_base)`. `ciclo` passa
    `c`.

- [ ] **Step 1: Write the failing tests.**
  - Em `tests/drone/test_envios.py`:
    - dê ao `_Banco` o método `gravar_cobertura_ajuste` (anota `('cob', envio_id, talhoes)`);
    - escreva uma Base de teste com `geopandas` em 31983 e colunas `SECAO` (texto `'10156'`), `TALHAO` e
      `AREA_PROD`: talhão 1 = `box(200000, 7550000, 200100, 7550100)`, talhão 2 ao lado;
    - `test_ajuste_grava_cobertura_com_a_base`: um ajuste só sobre o talhão 1 grava `('cob', 5, [1])`, e
      o texto contém `talhões cobertos: 1`;
    - `test_ajuste_com_base_ilegivel_fica_sem_cobertura`: `arquivo_base` = um `.shp` que não existe. Não
      levanta, grava `('aj', 5, 1)` e nenhum `'cob'`, e o texto contém `cobertura não calculada`;
    - `test_falha_ao_gravar_cobertura_nao_derruba_o_envio`: um `_Banco` cujo `gravar_cobertura_ajuste`
      levanta `RuntimeError`. `processar_envio` devolve o texto normalmente;
    - o `test_infestacao_e_ajuste` que já existe, sem `arquivo_base`, continua sem `'cob'`.
  - Em `tests/drone/test_agente.py`:
    - troque os `lambda e, b, p: ...` por `lambda e, b, p, base=None: ...`;
    - `test_ajuste_recebe_a_base_do_dia`: com `arquivo_mais_recente` trocado via `monkeypatch` por algo que
      devolve `(data, Path('B.shp'))`, `processar_envio` recebe `Path('B.shp')`;
    - `test_base_ausente_nao_impede_ler_o_ajuste`: `arquivo_mais_recente` levanta `ErroGeracao`. O envio
      é concluído `ok` e `processar_envio` recebe `None`.

- [ ] **Step 2: Run to verify they fail**
  Run: `python -m pytest -q -p no:cacheprovider tests/drone/test_envios.py tests/drone/test_agente.py`
  Expected: FAIL.

- [ ] **Step 3: Implement** conforme o bloco Interfaces.

- [ ] **Step 4: Run to verify they pass**
  Run: `python -m pytest -q -p no:cacheprovider tests/drone/`
  Expected: PASS.

- [ ] **Step 5: Commit** — `feat(drone): agente grava os talhões que o shape de ajuste cobre`

---

### Task 4: Front — regras puras (Todos, Fonte de todos, não cobertos)

**Files:**
- Modify: `app/drone-dados.js`
- Test: `tests/app/drone_puro.test.js`

**Interfaces:**
- Produces (sem tocar no DOM; nenhuma muta os argumentos):
  - `drTodosTalhoes(geo, sel, rem) -> {sel: Map, rem: Set}`:
    - todo talhão (`camada === 'talhao'`) `sem_projeto` ou `com_projeto` entra em `sel`;
    - quem já estava em `sel` mantém a fonte, e os novos entram como `'sistema'`;
    - `rem` perde os talhões que entraram em `sel`, e os `fora_da_base` ficam.
  - `drFonteDeTodos(sel) -> 'sistema' | 'shape' | null`: `null` com `sel` vazio ou com fontes misturadas.
  - `drNaoCobertos(sel, ev) -> number[]`: `[]` se `ev` é nulo, se `ev.status !== 'ok'` ou se
    `ev.talhoes_cobertos` não é array; senão, os talhões de `sel` com fonte `'shape'` fora da lista, em ordem
    crescente.
  - `drResolverNaoCobertos(sel, rem, nao, props, acao) -> {sel, rem}`, com `props` sendo um `Map` de número
    para propriedades do talhão:
    - `acao === 'tirar'`: `com_projeto` sai de `sel` e entra em `rem`, e os demais saem de `sel`;
    - `acao === 'manter'`: todos saem de `sel`, e `rem` não muda.
  - `drBloqueioShape(talhoesShape, ev, naoCobertos = [])`: as mensagens de hoje vêm primeiro. Com o envio
    `ok` e `naoCobertos.length`, devolve `'Resolva os talhões que o shape não cobre.'`.

- [ ] **Step 1: Write the failing tests** em `tests/app/drone_puro.test.js`. Use um `geo` com talhões
  1 (`sem_projeto`), 2 (`com_projeto`), 3 (`com_projeto`) e 9 (`fora_da_base`), mais uma feição de outra
  camada que é ignorada.
  - "Todos: inclui a Base inteira, mantém a fonte, tira de Remover só o que entrou":
    `drTodosTalhoes(geo, new Map([[2,'shape']]), new Set([3, 9]))` dá `sel` `[[1,'sistema'],[2,'shape'],[3,'sistema']]`
    (ordem por número) e `rem` `[9]`.
  - "Fonte de todos: comum, misturada ou vazia": `[[1,'shape'],[2,'shape']]` dá `'shape'`, misturada dá
    `null` e vazia dá `null`.
  - "não cobertos: só com envio ok e lista": `drNaoCobertos(sel, null)`, `{status:'fila', talhoes_cobertos:[1]}`
    e `{status:'ok', talhoes_cobertos:null}` dão `[]`. Com `{status:'ok', talhoes_cobertos:[2]}` e
    `sel = [[3,'shape'],[2,'shape'],[1,'sistema']]`, dá `[3]`; com `talhoes_cobertos: []`, dá `[2, 3]`.
  - "não cobertos acompanham a seleção": o mesmo envio com o 3 trocado para `'sistema'` dá `[]`.
  - "resolver: tirar manda o com projeto para Remover e desmarca o sem projeto":
    `nao = [1, 2]` com `'tirar'` tira 1 e 2 de `sel` e põe só o 2 em `rem`; com `'manter'`, os dois saem de
    `sel` e `rem` fica como estava.
  - Acrescente ao teste de `drBloqueioShape` que já existe:
    `drBloqueioShape([3], {status:'ok'}, [3])` dá `'Resolva os talhões que o shape não cobre.'`, e
    `drBloqueioShape([3], {status:'fila'}, [3])` continua `'Aguardando a leitura do shape de ajuste…'`.

- [ ] **Step 2: Run to verify they fail**
  Run: `node --test tests/app/drone_puro.test.js`
  Expected: FAIL (`drTodosTalhoes is not a function`).

- [ ] **Step 3: Implement** as funções perto de `drEscopo` e `drBloqueioShape` em `app/drone-dados.js`, cada
  uma com uma linha de comentário no tom do arquivo.

- [ ] **Step 4: Run to verify they pass**
  Run: `node --test tests/app/drone_puro.test.js`
  Expected: PASS (139 antigos + novos).

- [ ] **Step 5: Commit** — `feat(drone): regras do Normal em lote (todos, fonte de todos, não cobertos)`

---

### Task 5: Front — ferramenta, painel e mapa

**Files:**
- Modify: `app/drone-fazenda.js`
- Test: `tests/app/drone_puro.test.js`

**Interfaces:**
- Consumes: as funções da Task 4 e `talhoes_cobertos` do envio (Task 1).
- Produces:
  - `drEnvioAjuste()`: o envio de `DR.ajusteId` em `DR.info.envios` (ou `{status:'fila'}` se ainda não
    veio), ou `null` sem `DR.ajusteId`. Substitui a expressão em linha de `drPainel_montando`;
  - `drFerramenta('todos')`: aplica `drTodosTalhoes(DR.geo, DR.sel, DR.rem)`, põe `DR.modoRemover = false` e
    redesenha;
  - `drFonteTodos(f)`: aplica `f` a todo `DR.sel` e redesenha;
  - `drResolverCobertura(acao)`: aplica `drResolverNaoCobertos` com os não cobertos atuais e
    `drTalhaoProps()`, e redesenha.
- Mudanças:
  - `drFerramentasHtml`: botão `Todos` logo depois de `Sem projeto`, com o mesmo molde.
  - `drPainel_montando`:
    - com `inc.length >= 2`, a linha `Fonte de todos` entre o cabeçalho "Incluir ou refazer" e as linhas,
      com `dr-seg`, `aria-label="Fonte de todos os talhões"`, `aria-pressed` vindo de `drFonteDeTodos` e
      `data-foco="todos-s"`/`"todos-h"`;
    - logo depois da área de soltar, o aviso em `<div class="dr-nota" role="status">` com o ícone `error`,
      o texto e os botões (`data-foco="cob-tirar"`/`"cob-manter"`). Se nenhum não coberto tem
      `com_projeto`, aparece um botão só, `Tirar da seleção`, que chama `drResolverCobertura('manter')`;
    - `drBloqueioShape(shape, ev, drNaoCobertos(DR.sel, ev))` no rodapé.
  - `drAtualizarSelecaoMapa`: `destaque` = `DR.destaque` mais os não cobertos atuais.
  - As duas consultas de `drone_envios` em `drCarregarFazenda` passam a pedir também `talhoes_cobertos`.

- [ ] **Step 1: Write the failing tests** em `tests/app/drone_puro.test.js`, com `montarDR` e o
  `DRV.geo.features` de talhões 3 (`com_projeto`) e 4 (`com_projeto` ou `sem_projeto`, conforme o teste):
  - "painel: shape ok que não cobre um talhão avisa e trava": envio `{id:55, tipo:'ajuste', status:'ok',
    talhoes_cobertos:[3]}`, `sel = [[3,'shape'],[4,'shape']]` e `ajusteId = 55`. O corpo tem
    `O shape não cobre 1 talhão: 4.`, `Tirar do projeto` e `Deixar como estão`; o rodapé tem `disabled` e
    `Resolva os talhões que o shape não cobre.`
  - "painel: não coberto só sem projeto mostra um botão": o 4 como `sem_projeto` mostra `Tirar da seleção` e
    não mostra `Deixar como estão`.
  - "painel: envio sem lista não avisa": `talhoes_cobertos: null` não mostra `não cobre`, e o rodapé fica sem
    `disabled`.
  - "painel: Fonte de todos com 2 ou mais talhões": com `[[3,'sistema'],[4,'sistema']]`, o corpo tem
    `Fonte de todos` e `aria-pressed="true"` no botão `data-foco="todos-s"`; com um talhão só, não tem
    `Fonte de todos`.
  - "ferramentas: Todos depois de Sem projeto": `drFerramentasHtml()` tem `drFerramenta('todos')`, e esse
    trecho vem depois de `drFerramenta('semprojeto')`.
  - "mapa: não cobertos ficam destacados": com `DRV.mapa = {getSource: () => ({}), setFeatureState: (a, b) =>
    reg.push([a.id, b.destaque])}`, a chamada `drAtualizarSelecaoMapa()` grava `true` para o 4 e `false`
    para o 3.

- [ ] **Step 2: Run to verify they fail**
  Run: `node --test tests/app/drone_puro.test.js`
  Expected: FAIL nos testes novos.

- [ ] **Step 3: Implement** conforme o bloco Interfaces.

- [ ] **Step 4: Run to verify they pass**
  Run: `node --test tests/app/*.test.js tests/worker/*.test.js`
  Expected: PASS.

- [ ] **Step 5: Commit** — `feat(drone): Todos, Fonte de todos e aviso de cobertura na montagem do Normal`

---

### Task 6: Verificação do branch

- [ ] **Step 1: Suíte completa**
  Run: `node --test tests/app/*.test.js tests/worker/*.test.js` e `python -m pytest -q -p no:cacheprovider`
  Expected: tudo verde.

- [ ] **Step 2: Conferência do painel no navegador.** Sirva `app/` localmente e abra uma fazenda em modo
  Normal. Com login do Leo, só leitura: não clique em Gerar nem envie arquivo. Confira:
  - "Todos" marca a Base inteira;
  - "Fonte de todos" troca as linhas;
  - nenhum erro de console.

  O aviso de cobertura só aparece com um envio lido pelo agente novo, então fica para depois da publicação.
  Se não houver como abrir o app local sem tocar em produção, registre isso e deixe a conferência toda para
  depois da publicação, com o Leo.

- [ ] **Step 3: Atualize a documentação**, se o módulo tiver guia de uso do Drone citando "Sem projeto"
  (`grep -rn "Sem projeto" docs/`), com uma linha sobre "Todos" e o aviso.
