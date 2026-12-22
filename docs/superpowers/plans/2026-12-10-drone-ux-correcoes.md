# Correções de UX do módulo Drone — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** corrigir os achados da conferência de 10/12 no módulo Drone (estrutura, fluidez e dinamismo), a começar por não perder a montagem quando a geração dá erro.

**Architecture:** cada regra nova é uma função pura em `app/drone-dados.js` (painel da fazenda) ou `app/drone-inicio.js` (Início), testada com `node --test`; os painéis de `app/drone-fazenda.js` só montam HTML a partir delas. Uma migration pequena (`pronta_em` e `drone_duracao_tipica()`) alimenta o tempo esperado das esperas. O plano roda depois do plano de catação em um passo, no mesmo branch, e usa as interfaces dele.

**Tech Stack:** JavaScript sem build (`app/`), testes com `node --test`; PostgreSQL/Supabase (plpgsql) com testes pytest no banco local (`tests/fluxo/hublocal.py`).

**Spec:** `docs/superpowers/specs/2026-12-10-drone-ux-correcoes-design.md`

## Global Constraints

- Worktree `~/Documents/GitHub/hub-geotech-fix-corte`, branch `feat/catacao-um-passo`.
- **Comece só com as Tarefas 1 a 5 de `docs/superpowers/plans/2026-12-10-catacao-um-passo.md` feitas e commitadas.** A Tarefa 6 dele (publicação) vai junto com a Tarefa 9 deste.
- Neste PC, `python` é o atalho da Microsoft Store e não roda. Use `py` (`py -m pytest ...`).
- Comandos de teste:
  - `node --test tests/app/drone_puro.test.js`;
  - `py -m pytest tests/app/test_innerhtml_marcado.py`;
  - `py -m pytest tests/drone -v`.
- Toda linha nova com `.innerHTML=` ou `insertAdjacentHTML` passa os valores por `esc()` e leva o comentário `// esc-ok` (checado por `tests/app/test_innerhtml_marcado.py`). Texto puro vai por `textContent`.
- Nos testes de JS:
  - objetos que voltam do contexto `vm` são comparados espalhados (`[...x]`, `{ ...x }`) ou por `JSON.stringify`, nunca direto com `deepStrictEqual` (protótipos de outro realm);
  - pares de `Map` saem com `[...m].map(e => [...e])`.
- `DR` e `DRP` são `const` de topo e não aparecem em `ctx`.
  - Para testar painel, pegue o objeto vivo com `const DR = vm.runInContext('DR', ctx)` (e `DRP` do mesmo jeito), monte `DR.doc`, `DR.geo` e `DR.info` como `drAtual()` os lê, e defina em `ctx` os globais do app que o painel chamar (ex.: `ctx.podeEditar = () => true`).
  - Se a Tarefa 5 do plano de catação já criou um ajudante para isso, use o dela.
- Os números de linha citados são do commit 0d95720 e mudam depois do plano de catação. Ache as funções pelo nome.
- Funções novas são globais, sem `export`, como o resto do módulo.
- Migration nova: `supabase/migrations/20261210120000_drone_esperas.sql`, com volta em `supabase/migrations/volta/20261210120000_drone_esperas_volta.sql`.
- Nada de escrita em produção (migration, push, teste contra o Hub) sem autorização explícita do Leo. A verificação visual é só nas demos, servidas localmente: `py -m http.server 8765` na raiz do worktree, páginas em `http://localhost:8765/app/drone-fazenda-demo.html` e `http://localhost:8765/app/drone-inicio-demo.html`.
- Textos fixos: os da seção "Textos fixos" do spec, copiados exatamente.

## Review Focus

1. **Arquivo novo quebrado com prévia pronta** (Catação; é o item 1 da Review Focus do plano de catação): a tela sai de `lendo` direto para `previa`, com a prévia antiga. O anúncio é `Falha ao processar os arquivos.`, nunca `Prévia pronta para conferir.` Tarefa 8, `drTextoTransicao('lendo', 'previa', true)`.
2. **Banco sem histórico** (primeiros dias, ou tipo pouco usado): a frase de tempo esperado não aparece. Tarefa 5, catação com 2 amostras → `None`; Tarefa 6, `drTextoEspera(30, null)` → `''`.
3. **Alerta de talhão que fala de obstáculos** ("…o resto caiu nos obstáculos."): vira "Ver no mapa", não "Atualizar obstáculos". Tarefa 4, teste de `drAcaoAlerta`.
4. **Fazenda com revisão só de Catação:** na Normal o motivo não é obrigatório, igual ao banco (`drone_publicar_pedido` só exige com revisão do mesmo documento). Tarefa 4, `drMotivoObrigatorio('normal', [{documento:'catacao'}])` → `false`.
5. **Erro de geração sem `escopo`** (geração antiga): "Corrigir e gerar de novo" não quebra e volta com a seleção vazia. Tarefa 3, `drSelecaoDoEscopo(null)`.

---

### Tarefa 1: Início — colunas, ordem e ação dos cartões

**Files:**
- Modify: `app/drone-inicio.js` (`driColuna`, `driCartaoHtml`, `driDesenhar`)
- Modify: `app/drone.css` (`.dri-acao` dentro de `.dri-pe`; apagar `.dri-conferir` se ficar sem uso)
- Modify: `app/drone-inicio-demo.html`
- Test: `tests/app/drone_puro.test.js`

**Interfaces:**
- Produces:
  - `driColuna(sol)`:
    - geração `erro`, ou `pronta` com `publicacao_erro` → `'analisar'`;
    - `fila`, `processando`, ou `pronta` com `publicar_pedido_em` e sem `publicacao_erro` → `'desenvolvimento'`;
    - o resto, como hoje.
  - `driEmCurso(g) -> boolean`: `fila`, `processando` ou publicando.
  - `driCompararAnalisar(a, b) -> number`: erros primeiro (erro = `driSituacao(sol).cls === 'erro'`); dentro de cada grupo, `geracao.concluido_em` mais recente primeiro.
  - `driRotuloAcao(sol, editor) -> string`:
    - em `'analisar'` com erro: `'Abrir para corrigir →'` (editor) ou `'Ver detalhes →'`;
    - em `'analisar'` sem erro: `'Conferir →'` (editor) ou `'Ver detalhes →'`;
    - em outra coluna: `''`.

- [ ] **Step 1: Escrever os testes que falham**

```js
const TI = '2026-12-10T10:00:00Z';
test('Início: erro vai para A analisar; publicação em andamento fica em desenvolvimento', () => {
  const s = g => ({ id: 1, geracao: g });
  assert.strictEqual(ctx.driColuna(s({ status: 'erro', erro: 'x' })), 'analisar');
  assert.strictEqual(ctx.driColuna(s({ status: 'pronta', publicar_pedido_em: TI, publicacao_erro: 'falhou' })), 'analisar');
  assert.strictEqual(ctx.driColuna(s({ status: 'pronta', publicar_pedido_em: TI })), 'desenvolvimento');
  assert.strictEqual(ctx.driColuna(s({ status: 'fila' })), 'desenvolvimento');
  assert.strictEqual(ctx.driColuna(s({ status: 'pronta' })), 'analisar');
  assert.strictEqual(ctx.driEmCurso({ status: 'pronta', publicar_pedido_em: TI }), true);
  assert.strictEqual(ctx.driEmCurso({ status: 'pronta', publicar_pedido_em: TI, publicacao_erro: 'x' }), false);
});

test('Início: em A analisar, erros primeiro e depois a prévia mais recente', () => {
  const p = (id, status, concluido_em, extra) => ({ id, geracao: { status, concluido_em, ...extra } });
  const lista = [
    p(1, 'pronta', '2026-12-10T10:00:00Z'),
    p(2, 'erro', '2026-12-09T10:00:00Z', { erro: 'x' }),
    p(3, 'pronta', '2026-12-10T11:00:00Z'),
    p(4, 'pronta', '2026-12-08T10:00:00Z', { publicar_pedido_em: TI, publicacao_erro: 'y' }),
  ];
  assert.deepStrictEqual(lista.sort(ctx.driCompararAnalisar).map(x => x.id), [2, 4, 3, 1]);
});

test('Início: cartão com um só jeito de abrir e ação conforme o papel', () => {
  const base = { id: 7, cod_faz: 10974, fazenda: 'Pedra', tipo: 'normal', criado_em: TI };
  const erro = { ...base, geracao: { status: 'erro', erro: 'O shape enviado não cobre os talhões 3, 10.', concluido_em: TI } };
  const pronta = { ...base, geracao: { status: 'pronta', concluido_em: TI, alertas: 0 } };
  assert.strictEqual(ctx.driRotuloAcao(erro, true), 'Abrir para corrigir →');
  assert.strictEqual(ctx.driRotuloAcao(erro, false), 'Ver detalhes →');
  assert.strictEqual(ctx.driRotuloAcao(pronta, true), 'Conferir →');
  assert.strictEqual(ctx.driRotuloAcao(pronta, false), 'Ver detalhes →');
  assert.strictEqual(ctx.driRotuloAcao({ ...base, geracao: { status: 'fila' } }, true), '');
  const agora = new Date('2026-12-10T10:30:00Z');
  const hp = ctx.driCartaoHtml(pronta, { editor: true, agora });
  assert.ok(!hp.includes('<button'));
  assert.ok(hp.includes('Conferir →') && hp.includes('gerada há'));
  const he = ctx.driCartaoHtml(erro, { editor: false, agora });
  assert.ok(he.includes('Ver detalhes →'));
  assert.ok(!he.includes('Abrir para corrigir') && !he.includes('gerada há'));
});

test('Início: cartão publicando anda e conta desde o pedido de publicação', () => {
  const pub = { id: 8, cod_faz: 1, fazenda: 'F', tipo: 'normal', pedido_em: '2026-12-10T08:00:00Z',
    geracao: { status: 'pronta', pedido_em: '2026-12-10T08:00:00Z', publicar_pedido_em: '2026-12-10T09:50:00Z' } };
  const h = ctx.driCartaoHtml(pub, { editor: true, agora: new Date('2026-12-10T10:00:00Z') });
  assert.ok(h.includes('dri-trilho'));
  assert.ok(h.includes('10 min'));
});
```

- [ ] **Step 2: Rodar e ver falhar.**
  - `node --test tests/app/drone_puro.test.js` → FAIL (`driEmCurso is not a function`, coluna do erro).
  - Atualize os testes antigos que afirmam o comportamento anterior: procure `driColuna`, `Conferir` e `dri-conferir` no arquivo.

- [ ] **Step 3: Implementar.**
  - As quatro funções ficam em `app/drone-inicio.js`, junto das regras puras.
  - `driCartaoHtml`:
    - nenhum `<button>` dentro do cartão;
    - erro: situação seguida de `<div class="dri-acao">` com `driRotuloAcao`, sem "gerada há";
    - pronta em A analisar: `dri-pe` com "gerada há …" à esquerda e `<span class="dri-acao">` com o rótulo à direita;
    - `emCurso` passa a ser `driEmCurso(g)`; no cartão publicando, `data-desde` e o texto contam de `g.publicar_pedido_em`.
  - `driDesenhar`: `g.analisar.sort(driCompararAnalisar)`.
  - CSS: `.dri-acao` dentro de `.dri-pe` fica em linha, alinhado à direita, sem margem de bloco.
  - Demo: no painel falso, acrescente três solicitações:
    - uma com geração `erro` e `erro: 'O shape enviado não cobre os talhões 3, 10.'`;
    - uma `pronta` com `publicar_pedido_em` e `publicacao_erro: 'Tempo esgotado ao enviar ao portal.'`;
    - uma `pronta` com `publicar_pedido_em` de 2 min atrás.

- [ ] **Step 4: Rodar e ver passar.** `node --test tests/app/drone_puro.test.js` e `py -m pytest tests/app/test_innerhtml_marcado.py` → PASS.

- [ ] **Step 5: Ver na demo.** Abrir `drone-inicio-demo.html` e `drone-inicio-demo.html?editar=0` e conferir:
  - os dois erros no topo de A analisar;
  - nenhum botão dentro de cartão;
  - "Ver detalhes →" no modo sem edição;
  - o cartão publicando em Em desenvolvimento, com a barra animada;
  - console sem erro.

- [ ] **Step 6: Commit.**

```bash
git add app/drone-inicio.js app/drone.css app/drone-inicio-demo.html tests/app/drone_puro.test.js
git commit -m "fix(drone): erros em A analisar e um só jeito de abrir o cartão"
```

---

### Tarefa 2: Trilha única com estado de erro

**Files:**
- Modify: `app/drone-dados.js` (nova `drEtapas`)
- Modify: `app/drone-fazenda.js` (`drEtapasEstado`, `drEtapasHtml`, `drEtapasAtualizar`)
- Modify: `app/drone.css` (`.dr-etapa.erro`)
- Modify: `app/drone-fazenda-demo.html` (com `editar=0`, não marcar talhões em `DR.sel`/`DR.rem`)
- Test: `tests/app/drone_puro.test.js`

**Interfaces:**
- Consumes (plano de catação, Tarefa 4): `drEstadoPainel({doc, sol, ger, edita, env})`, que devolve `'lendo'`; `drUltimoEnvio(envios, tipo, solId)`.
- Produces: `drEtapas({doc, est, ger, edita}) -> {mostra: boolean, ativa: 0|1|2|3, erro: boolean, ocupado: boolean, titulos: string[4]}`.
  - `est` é o estado do processo, calculado sempre com `edita: true`. `edita` diz só se quem olha pode editar.
  - `titulos`:
    - Catação: `['Enviar infestação','Gerar prévia','Conferir','Publicado']`;
    - Normal: `['Montar revisão','Gerar prévia','Conferir','Publicado']`.
  - `ativa`:
    - 0 em `montando` e `catacao`;
    - 1 em `lendo`, `gerando` e `erro`;
    - 2 em `previa`;
    - 3 em `publicando`;
    - 3 também em `previa` com `ger.publicacao_erro`.
  - `erro`: `true` em `erro` e em `previa` com `ger.publicacao_erro`.
  - Troca de título:
    - `erro`: título 1 vira `'Falhou ao gerar'`;
    - `previa` com `publicacao_erro`: título 3 vira `'Falhou ao publicar'`;
    - `lendo`: título 1 vira `'Lendo arquivos'`;
    - `gerando`: título 1 vira `'Gerando prévia'`;
    - `publicando`: título 3 vira `'Publicando'`.
  - `ocupado`: `lendo`, `gerando` e `publicando`.
  - `mostra`: `edita || !['montando','catacao'].includes(est)`.

- [ ] **Step 1: Escrever os testes que falham**

```js
const TE = '2026-12-10T10:00:00Z';
test('trilha: mesmos 4 passos nos dois documentos, o 1º conforme o documento', () => {
  const n = ctx.drEtapas({ doc: 'normal', est: 'montando', ger: null, edita: true });
  assert.deepStrictEqual([...n.titulos], ['Montar revisão', 'Gerar prévia', 'Conferir', 'Publicado']);
  assert.strictEqual(n.ativa, 0);
  const c = ctx.drEtapas({ doc: 'catacao', est: 'catacao', ger: null, edita: true });
  assert.deepStrictEqual([...c.titulos], ['Enviar infestação', 'Gerar prévia', 'Conferir', 'Publicado']);
  assert.strictEqual(c.mostra, true);
});

test('trilha: leitura e geração ocupam o passo 2; publicação, o 4', () => {
  const e = est => ctx.drEtapas({ doc: 'catacao', est, ger: { status: 'fila' }, edita: true });
  assert.strictEqual(e('lendo').ativa, 1);
  assert.strictEqual(e('lendo').titulos[1], 'Lendo arquivos');
  assert.strictEqual(e('lendo').ocupado, true);
  assert.strictEqual(e('gerando').titulos[1], 'Gerando prévia');
  const p = ctx.drEtapas({ doc: 'normal', est: 'publicando', ger: { status: 'pronta', publicar_pedido_em: TE }, edita: true });
  assert.strictEqual(p.ativa, 3);
  assert.strictEqual(p.titulos[3], 'Publicando');
  assert.strictEqual(p.ocupado, true);
});

test('trilha: erro marca o passo que falhou', () => {
  const g = ctx.drEtapas({ doc: 'normal', est: 'erro', ger: { status: 'erro' }, edita: true });
  assert.strictEqual(g.ativa, 1);
  assert.strictEqual(g.erro, true);
  assert.strictEqual(g.titulos[1], 'Falhou ao gerar');
  assert.strictEqual(g.ocupado, false);
  const p = ctx.drEtapas({ doc: 'normal', est: 'previa', ger: { status: 'pronta', publicar_pedido_em: TE, publicacao_erro: 'x' }, edita: true });
  assert.strictEqual(p.ativa, 3);
  assert.strictEqual(p.erro, true);
  assert.strictEqual(p.titulos[3], 'Falhou ao publicar');
  const ok = ctx.drEtapas({ doc: 'normal', est: 'previa', ger: { status: 'pronta' }, edita: true });
  assert.strictEqual(ok.ativa, 2);
  assert.strictEqual(ok.erro, false);
});

test('trilha: quem só lê vê a trilha só com algo em andamento', () => {
  assert.strictEqual(ctx.drEtapas({ doc: 'normal', est: 'montando', ger: null, edita: false }).mostra, false);
  assert.strictEqual(ctx.drEtapas({ doc: 'catacao', est: 'catacao', ger: null, edita: false }).mostra, false);
  assert.strictEqual(ctx.drEtapas({ doc: 'normal', est: 'gerando', ger: { status: 'fila' }, edita: false }).mostra, true);
});
```

- [ ] **Step 2: Rodar e ver falhar.** `node --test tests/app/drone_puro.test.js` → FAIL (`drEtapas is not a function`).

- [ ] **Step 3: Implementar.**
  - `drEtapas` em `app/drone-dados.js`.
  - `drEtapasEstado`:
    - calcula `est` com `drEstadoPainel({..., edita: true, env})`, montando `env` como `drPainelLateral` passou a montar na Tarefa 5 do plano de catação;
    - devolve `{sol, est, ...drEtapas({doc: DR.doc, est, ger, edita: !!podeEditar('drone')})}`.
  - `drEtapasHtml`:
    - usa `titulos`, `ocupado` e `erro`;
    - no passo ativo com erro, a marca é `<span aria-hidden="true" class="ico">close</span>` e a classe é `erro` no lugar de `agora`;
    - mantém `aria-current="step"`.
  - `drEtapasAtualizar`: sem mudança de comportamento (`Mo.etapa` segue usando `ativa`).
  - `drEtapaAtiva`: se não tiver outro uso (`grep -n drEtapaAtiva app tests`), apague-a com o teste dela.
  - CSS: `.dr-etapa.erro` com o mesmo vermelho da borda de `.dr-erro-caixa`.
  - Demo: com `editar=0`, `DR.sel` e `DR.rem` ficam vazios.

- [ ] **Step 4: Rodar e ver passar.** `node --test tests/app/drone_puro.test.js` e `py -m pytest tests/app/test_innerhtml_marcado.py` → PASS.

- [ ] **Step 5: Ver na demo.** Na `drone-fazenda-demo.html`, conferir:
  - `?estado=erro`: ✕ em "Falhou ao gerar";
  - `?estado=montando&editar=0`: sem trilha e sem "na revisão" na legenda;
  - `?estado=gerando&editar=0`: com trilha;
  - `?estado=catacao-enviada` e `?estado=catacao-previa` (a demo escolhe o documento pelo prefixo do estado): trilha visível, começando em "Enviar infestação";
  - console sem erro.

- [ ] **Step 6: Commit.**

```bash
git add app/drone-dados.js app/drone-fazenda.js app/drone.css app/drone-fazenda-demo.html tests/app/drone_puro.test.js
git commit -m "fix(drone): trilha de 4 passos nos dois documentos, com estado de erro"
```

---

### Tarefa 3: Erro sem perder a montagem

**Files:**
- Modify: `app/drone-dados.js` (`DR`: campos `destaque` e `notaCorrecao`; `DR_COR.destaque`; quatro funções puras novas)
- Modify: `app/drone-fazenda.js`:
  - `drPainel_erro`, painel `montando`, `drAtualizarSelecaoMapa`;
  - criação das camadas do mapa, junto de `m.addLayer({id:'tal-l'...})`;
  - `drAbrirFazenda`, `drTrocarDoc`, `drGerarNormal`;
  - novas `drCorrigirErro` e `drDestacarTalhoes`.
- Modify: `app/drone-fazenda-demo.html` (estado `erro` com o texto real `O shape enviado não cobre os talhões 3, 10.`; os talhões 3 e 10 existem na demo)
- Test: `tests/app/drone_puro.test.js`

**Interfaces:**
- Consumes:
  - RPC `drone_descartar(p_geracao_id)`;
  - `drEscopo(sel, rem, ajusteId)`, do qual `drSelecaoDoEscopo` é o inverso;
  - `drEnviar('infestacao')`, do plano de catação, Tarefa 5.
- Produces:
  - `drTalhoesDoErro(msg) -> number[]`: números depois de `"não cobre os talhões "` ou de `"Talhões que não existem na Base de hoje: "`, separados por `", "`, até o ponto final; `[]` para qualquer outra mensagem ou `null`.
  - `drSelecaoDoEscopo(escopo) -> {sel: Map<number,'sistema'|'shape'>, rem: Set<number>, ajusteId: number|null}`:
    - `ajusteId` é o `envio_id` do primeiro item com `fonte: 'shape'`;
    - `escopo` nulo devolve tudo vazio.
  - `drLimitesTalhoes(geo, talhoes) -> [[x0,y0],[x1,y1]] | null`:
    - só feições com `properties.camada === 'talhao'` cujo `properties.talhao` está em `talhoes`;
    - aceita Polygon e MultiPolygon;
    - `null` se nenhuma bater.
  - `drNotaCorrecao(talhoes) -> string`: os dois textos fixos do spec.
  - `drDestacarTalhoes(talhoes, {enquadrar})` (mapa):
    - `DR.destaque = new Set(talhoes)`, com `drAtualizarSelecaoMapa()`;
    - com `enquadrar` e limites não nulos, `DR.mapa.fitBounds(limites, {padding: 60, maxZoom: 16})`.
  - `DR.destaque: Set<number>` e `DR.notaCorrecao: string|null`, zerados em `drAbrirFazenda`, `drTrocarDoc` e `drGerarNormal`.

- [ ] **Step 1: Escrever os testes que falham**

```js
test('talhões citados na mensagem de erro', () => {
  assert.deepStrictEqual([...ctx.drTalhoesDoErro('O shape enviado não cobre os talhões 3, 10.')], [3, 10]);
  assert.deepStrictEqual([...ctx.drTalhoesDoErro('Talhões que não existem na Base de hoje: 7.')], [7]);
  assert.deepStrictEqual([...ctx.drTalhoesDoErro('A área de aplicação ficou vazia: o projeto ficaria sem nenhum talhão.')], []);
  assert.deepStrictEqual([...ctx.drTalhoesDoErro(null)], []);
});

test('a seleção volta a partir do escopo da geração com erro', () => {
  const escopo = { incluir: [{ talhao: 3, fonte: 'sistema' }, { talhao: 10, fonte: 'shape', envio_id: 55 }], remover: [6] };
  const r = ctx.drSelecaoDoEscopo(escopo);
  assert.deepStrictEqual([...r.sel].map(e => [...e]), [[3, 'sistema'], [10, 'shape']]);
  assert.deepStrictEqual([...r.rem], [6]);
  assert.strictEqual(r.ajusteId, 55);
  assert.strictEqual(JSON.stringify(ctx.drEscopo(r.sel, r.rem, r.ajusteId)), JSON.stringify(escopo));
  const v = ctx.drSelecaoDoEscopo(null);
  assert.strictEqual(v.sel.size + v.rem.size, 0);
  assert.strictEqual(v.ajusteId, null);
});

test('limites dos talhões para enquadrar o mapa', () => {
  const quad = (t, x, y) => ({ type: 'Feature', properties: { camada: 'talhao', talhao: t },
    geometry: { type: 'Polygon', coordinates: [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y]]] } });
  const multi = { type: 'Feature', properties: { camada: 'talhao', talhao: 12 },
    geometry: { type: 'MultiPolygon', coordinates: [[[[30, 30], [31, 30], [31, 31], [30, 30]]], [[[40, 40], [41, 40], [41, 41], [40, 40]]]] } };
  const geo = { type: 'FeatureCollection', features: [quad(3, 0, 0), quad(10, 5, 5), quad(6, 20, 20), multi] };
  assert.strictEqual(JSON.stringify(ctx.drLimitesTalhoes(geo, [3, 10])), JSON.stringify([[0, 0], [6, 6]]));
  assert.strictEqual(JSON.stringify(ctx.drLimitesTalhoes(geo, [12])), JSON.stringify([[30, 30], [41, 41]]));
  assert.strictEqual(ctx.drLimitesTalhoes(geo, [99]), null);
});

test('nota depois de voltar para corrigir', () => {
  assert.strictEqual(ctx.drNotaCorrecao([3, 10]), 'Corrija os talhões marcados em vermelho e gere de novo: 3, 10.');
  assert.strictEqual(ctx.drNotaCorrecao([]), 'A seleção da tentativa anterior voltou. Confira e gere de novo.');
});
```

  Acrescente um teste de painel (montagem de `DR` conforme as Global Constraints). Com `DR.doc = 'normal'` e uma geração `erro` com `escopo`, `corpo + rodape` de `drPainel_erro()`:
  - contém `Corrigir e gerar de novo`;
  - não contém `Descartar e montar de novo`.

  Com `DR.doc = 'catacao'`, contém `Enviar outros arquivos` e `Descartar`.

- [ ] **Step 2: Rodar e ver falhar.** `node --test tests/app/drone_puro.test.js` → FAIL.

- [ ] **Step 3: Implementar.**
  - **Funções puras** em `app/drone-dados.js`, junto de `drEscopo`.
  - **`drPainel_erro`:**
    - Normal: botão principal `Corrigir e gerar de novo` → `drCorrigirErro()`;
    - Catação: botão principal `Enviar outros arquivos` → `drEnviar('infestacao')`, e o secundário `Descartar` → `drDescartar(id)`, que já confirma.
  - **`drCorrigirErro()`**, sem confirmação:
    1. Pegue a geração com erro de `drAtual()` e guarde `volta = drSelecaoDoEscopo(ger.escopo)` e `alvo = drTalhoesDoErro(ger.erro)`.
    2. Chame `drone_descartar` do mesmo jeito que `drDescartar` chama.
    3. Se falhar, pare: `DR.sel` e `DR.rem` não mudam e o erro aparece como em `drDescartar`.
    4. Se der certo, recarregue como `drDescartar` recarrega.
    5. Aplique `DR.sel`, `DR.rem` e `DR.ajusteId` de `volta` e `DR.notaCorrecao = drNotaCorrecao(alvo)`.
    6. Chame `drDestacarTalhoes(alvo, {enquadrar: true})` e `drPainelLateral()`.
  - **Mapa:**
    - camada `tal-destaque` logo depois de `tal-l`: tipo `line`, fonte `tal`, `line-color: DR_COR.destaque` (mesmo vermelho de `.dr-erro-caixa`), `line-width: 3`, `line-opacity: ['case',['boolean',['feature-state','destaque'],false],1,0]`;
    - `drAtualizarSelecaoMapa` acrescenta `destaque: DR.destaque.has(n)` ao `setFeatureState`.
  - **Painel `montando`:** com `DR.notaCorrecao`, mostra no topo `<div class="dr-nota" role="status">`, com o ícone `error` e o texto.

- [ ] **Step 4: Rodar e ver passar.** `node --test tests/app/drone_puro.test.js` e `py -m pytest tests/app/test_innerhtml_marcado.py` → PASS.

- [ ] **Step 5: Ver na demo.** Em `drone-fazenda-demo.html?estado=erro`, clicar `Corrigir e gerar de novo` e conferir:
  - painel em montagem com a nota citando 3 e 10;
  - talhões 3 e 10 com contorno vermelho e o mapa enquadrando os dois;
  - a seleção da demo de volta;
  - console sem erro.

  Se o `drRpc` falso da demo não aceitar `drone_descartar`, faça-o responder sucesso.

- [ ] **Step 6: Commit.**

```bash
git add app/drone-dados.js app/drone-fazenda.js app/drone-fazenda-demo.html tests/app/drone_puro.test.js
git commit -m "fix(drone): erro na geração volta para a montagem com os talhões destacados"
```

---

### Tarefa 4: Publicar e alertas

**Files:**
- Modify: `app/drone-dados.js` (três funções puras novas)
- Modify: `app/drone-fazenda.js` (`drPainel_previa`, `drPublicar`, `drDescartar`, nova `drAtualizarPublicar`)
- Modify: `app/drone.css` (botão de ação dentro de `.drp-alerta`)
- Modify: `app/drone-fazenda-demo.html` (estado `previa` com os alertas do teste abaixo e uma revisão Normal anterior)
- Test: `tests/app/drone_puro.test.js`

**Interfaces:**
- Consumes:
  - `drDestacarTalhoes` (Tarefa 3);
  - `droAbrir()` (janela de Obstáculos);
  - `drEnvioPendente(env, agora)` (plano de catação, Tarefa 4);
  - `DRP.motivo[gerId]`;
  - `DR.info.revs`.
- Produces:
  - `drMotivoObrigatorio(doc, revs) -> boolean`: `doc === 'normal'` e alguma revisão com `documento === 'normal'`. É a mesma regra de `drone_publicar_pedido`.
  - `drBloqueioPublicar({motivoObrigatorio, motivo, envioPendente}) -> string|null`:
    - `envioPendente` → `'Espere a leitura dos arquivos'`;
    - senão, obrigatório com motivo vazio ou só espaços → `'Escreva o motivo para publicar'`;
    - senão, `null`.
  - `drAcaoAlerta(texto) -> {tipo:'talhoes', talhoes:number[]} | {tipo:'obstaculos'} | null`:
    - texto que começa com `Talhão <n>` → talhões, testado antes;
    - texto que contém "obstáculo" (sem diferenciar maiúscula) → obstáculos;
    - resto → `null`.
  - `drAtualizarPublicar()`: recalcula o bloqueio e atualiza só `#dr-publicar` (`disabled` e rótulo), sem redesenhar o painel, para o foco ficar no campo.

- [ ] **Step 1: Escrever os testes que falham**

```js
test('motivo só é obrigatório na Normal que já tem revisão Normal', () => {
  assert.strictEqual(ctx.drMotivoObrigatorio('normal', [{ documento: 'normal', numero: 2 }]), true);
  assert.strictEqual(ctx.drMotivoObrigatorio('normal', [{ documento: 'catacao', numero: 1 }]), false);
  assert.strictEqual(ctx.drMotivoObrigatorio('normal', []), false);
  assert.strictEqual(ctx.drMotivoObrigatorio('catacao', [{ documento: 'catacao', numero: 3 }]), false);
});

test('Publicar diz o que falta antes de confirmar', () => {
  assert.strictEqual(ctx.drBloqueioPublicar({ motivoObrigatorio: true, motivo: '  ', envioPendente: false }), 'Escreva o motivo para publicar');
  assert.strictEqual(ctx.drBloqueioPublicar({ motivoObrigatorio: true, motivo: 'Ajuste de talhão', envioPendente: false }), null);
  assert.strictEqual(ctx.drBloqueioPublicar({ motivoObrigatorio: true, motivo: '', envioPendente: true }), 'Espere a leitura dos arquivos');
  assert.strictEqual(ctx.drBloqueioPublicar({ motivoObrigatorio: false, motivo: undefined, envioPendente: false }), null);
});

test('alertas da prévia viram ação', () => {
  const a = t => JSON.stringify(ctx.drAcaoAlerta(t));
  assert.strictEqual(a('Talhão 12: aplicável 1.20 ha de 8.00 ha (abaixo de 50%).'), '{"tipo":"talhoes","talhoes":[12]}');
  assert.strictEqual(a('Talhão 4: aplicável 0.10 ha de 2.00 ha infestados (abaixo de 50%; o resto caiu nos obstáculos).'), '{"tipo":"talhoes","talhoes":[4]}');
  assert.strictEqual(a('Talhão 9 sem AREA_PROD na Base; contado como 0 na área total.'), '{"tipo":"talhoes","talhoes":[9]}');
  assert.strictEqual(a('Obstáculos da classe 25 m têm mais de 24 meses.'), '{"tipo":"obstaculos"}');
  assert.strictEqual(a('Nenhum obstáculo cadastrado na classe 50 m.'), '{"tipo":"obstaculos"}');
  assert.strictEqual(ctx.drAcaoAlerta('Parte da infestação está fora dos talhões da fazenda e foi descartada.'), null);
});
```

  Acrescente um teste de painel para `drPainel_previa()` com:
  - `DR.doc = 'normal'`;
  - `DR.info.revs = [{documento: 'normal', numero: 1}]`;
  - geração `pronta` com `alertas` iguais aos dois primeiros textos do teste acima mais `'Nenhum obstáculo cadastrado na classe 50 m.'`;
  - `DRP.motivo` vazio.

  `corpo + rodape` contém:
  - `(obrigatório)`;
  - `id="dr-publicar"`, `disabled` e `Escreva o motivo para publicar`;
  - `Ver no mapa` e `Atualizar obstáculos`;
  - `Os alertas não impedem publicar.`

  Com `DRP.motivo[id] = 'Ajuste'`, não contém `Escreva o motivo para publicar`.

- [ ] **Step 2: Rodar e ver falhar.** `node --test tests/app/drone_puro.test.js` → FAIL.

- [ ] **Step 3: Implementar.**
  - **Funções puras** em `app/drone-dados.js`.
  - **`drPainel_previa`:**
    - rótulo `Motivo da revisão (obrigatório)` e `aria-required="true"` quando `drMotivoObrigatorio(DR.doc, DR.info.revs)`;
    - o `oninput` do campo ganha `;drAtualizarPublicar()`.
    - O botão Publicar ganha `id="dr-publicar"`:
      - desabilitado com o texto de `drBloqueioPublicar` quando há bloqueio;
      - com o rótulo de hoje quando não há;
      - `envioPendente` é `DR.doc === 'catacao' && drEnvioPendente(env, Date.now())`;
      - isso substitui a condição de `disabled` que a Tarefa 5 do plano de catação pôs ali.
    - Cada `.drp-alerta` com ação ganha um botão no fim:
      - `Ver no mapa` → `drDestacarTalhoes([n], {enquadrar: true})`;
      - `Atualizar obstáculos` → `droAbrir()`.
    - Depois da lista de alertas, `<div class="dr-nota">` com o ícone `info` e `Os alertas não impedem publicar.`
  - **`drPublicar`:** volta sem fazer nada se `drBloqueioPublicar` não for `null` (defesa; o botão já está desabilitado).
  - **`drPublicar` e `drDescartar`:** logo depois que a RPC dá certo, zeram `DR.destaque` e chamam `drAtualizarSelecaoMapa()`, para o contorno de "Ver no mapa" não ficar depois da prévia. Cancelar a confirmação mantém o destaque.

- [ ] **Step 4: Rodar e ver passar.** `node --test tests/app/drone_puro.test.js` e `py -m pytest tests/app/test_innerhtml_marcado.py` → PASS.

- [ ] **Step 5: Ver na demo.** Em `drone-fazenda-demo.html?estado=previa`, conferir:
  - Publicar desabilitado com "Escreva o motivo para publicar";
  - ao digitar, o botão habilita sem o campo perder o foco;
  - "Ver no mapa" destaca e enquadra o talhão, e Descartar em seguida tira o contorno;
  - "Atualizar obstáculos" abre a janela;
  - console sem erro.

- [ ] **Step 6: Commit.**

```bash
git add app/drone-dados.js app/drone-fazenda.js app/drone.css app/drone-fazenda-demo.html tests/app/drone_puro.test.js
git commit -m "fix(drone): motivo cobrado antes de publicar e alertas com ação"
```

---

### Tarefa 5: Banco — `pronta_em` e `drone_duracao_tipica()`

**Files:**
- Create: `supabase/migrations/20261210120000_drone_esperas.sql`
- Create: `supabase/migrations/volta/20261210120000_drone_esperas_volta.sql`
- Create: `tests/drone/banco_local.py` (ajudantes movidos)
- Create: `tests/drone/test_esperas_sql.py`
- Modify: `tests/drone/conftest.py` (fixtures movidas)
- Modify: `tests/drone/test_catacao_sql.py` (passa a importar os ajudantes)

**Interfaces:**
- Consumes (plano de catação, Tarefas 1 e 2): as fixtures `banco_drone` e `banco_drone_descartavel` e os ajudantes `como_editor(con, uid, sql, params)`, `como_servico(con, sql, params)`, `cenario(con) -> (cod, uid, sol_id)` e `envio_lido(...)`.
- Produces:
  - Coluna `hub.drone_geracoes.pronta_em timestamptz`.
  - Função de gatilho `hub.drone_marcar_pronta_em()` e gatilho `drone_geracoes_pronta_em`, `before update of status`.
    - Quando `new.status = 'pronta'` e `old.status is distinct from 'pronta'`, faz `new.pronta_em := coalesce(new.concluido_em, now())`.
    - Não muda mais nada.
  - Preenchimento inicial: `pronta_em = concluido_em` onde `status in ('pronta','descartada')`, `erro is null`, `previa_pdf is not null` e `concluido_em is not null`.
  - `hub.drone_duracao_tipica() returns jsonb` → `{"normal": int|null, "catacao": int|null, "publicacao": int|null}`, em segundos arredondados.
    - `normal`/`catacao`: mediana (`percentile_cont(0.5)`) de `pronta_em - pedido_em` nas 20 gerações mais recentes por `pronta_em` daquele tipo (`drone_solicitacoes.tipo`), só com `pronta_em > pedido_em`.
    - `publicacao`: a mesma conta com `concluido_em - publicar_pedido_em`, nas gerações `publicada` com `publicar_pedido_em` não nulo.
    - Menos de 3 amostras → `null`.
    - `language sql stable security definer set search_path = hub`.
    - `revoke all on function hub.drone_duracao_tipica() from public, anon;` e `grant execute on function hub.drone_duracao_tipica() to authenticated;`.

- [ ] **Step 1: Mover as fixtures sem mudar comportamento.**
  - `banco_drone` e `banco_drone_descartavel` vão para `tests/drone/conftest.py`.
  - `como_editor`, `como_servico`, `cenario` e `envio_lido` vão para `tests/drone/banco_local.py`. Importe-os do jeito que `test_catacao_sql.py` importa `tests.fluxo.hublocal`.
  - Rode `py -m pytest tests/drone/test_catacao_sql.py -v` → PASS.

- [ ] **Step 2: Escrever os testes que falham** em `tests/drone/test_esperas_sql.py`.
  - Ajudantes locais do arquivo, com inserts diretos pela conexão da fixture:
    - `solicitacao(con, cod, uid, tipo)`: o insert de solicitação de `cenario`, com o tipo pedido;
    - `geracao_pronta(con, sol, seg, i)`: insere a geração em `processando` com `pedido_em = T0 + i horas`, depois faz `update ... set status = 'pronta', concluido_em = pedido_em + seg segundos`, para o gatilho agir;
    - `publicada(con, sol, seg, i)`: insere com `status = 'publicada'`, `publicar_pedido_em = T0 + i h` e `concluido_em = publicar_pedido_em + seg s`.
  - `T0 = datetime(2026, 12, 1, 8, 0, tzinfo=timezone.utc)`.

```python
def test_pronta_em_marcada_ao_ficar_pronta(banco_drone):
    # geracao_pronta(..., 120, 0) -> pronta_em == T0 + 120 s

def test_pronta_em_nao_muda_na_publicacao(banco_drone):
    # depois de update status='publicada', concluido_em=T0 + 1 dia -> pronta_em continua T0 + 120 s

def test_duracao_tipica_mediana_por_tipo(banco_drone_descartavel):
    # Normal com 60, 120 e 600 s; Catação com 2 gerações
    # -> como_editor: {'normal': 120, 'catacao': None, 'publicacao': None}

def test_duracao_tipica_usa_as_20_mais_recentes(banco_drone_descartavel):
    # Normal: i=0 com 10000 s e i=1..20 com 100 s -> normal == 100

def test_duracao_publicacao(banco_drone_descartavel):
    # publicadas com 30, 60 e 90 s -> publicacao == 60

def test_duracao_tipica_fechada_para_anon(banco_drone_descartavel):
    # with pytest.raises(psycopg.errors.InsufficientPrivilege):
    #     with con.transaction(): con.execute('set local role anon'); con.execute('select hub.drone_duracao_tipica()')
```

- [ ] **Step 3: Rodar e ver falhar.** `py -m pytest tests/drone/test_esperas_sql.py -v` → FAIL (coluna e função inexistentes).

- [ ] **Step 4: Implementar a migration e a volta.**
  - A volta faz, nesta ordem:
    1. `drop function hub.drone_duracao_tipica()`;
    2. `drop trigger drone_geracoes_pronta_em on hub.drone_geracoes`;
    3. `drop function hub.drone_marcar_pronta_em()`;
    4. `alter table hub.drone_geracoes drop column pronta_em`.
  - Cabeçalho da volta: rodar antes da volta do plano de catação.

- [ ] **Step 5: Rodar e ver passar.** `py -m pytest tests/drone -v` → PASS (a suíte inteira do Drone).

- [ ] **Step 6: Commit.**

```bash
git add supabase/migrations/20261210120000_drone_esperas.sql supabase/migrations/volta/20261210120000_drone_esperas_volta.sql tests/drone/conftest.py tests/drone/banco_local.py tests/drone/test_catacao_sql.py tests/drone/test_esperas_sql.py
git commit -m "feat(drone): pronta_em e tempo típico de geração e publicação"
```

---

### Tarefa 6: Tela — esperas com tempo esperado

**Files:**
- Modify: `app/drone-dados.js` (`drTextoEspera`, `drPassosPublicacao`, `drInicioEspera`)
- Modify: `app/drone-fazenda.js`:
  - `drAbrirFazenda`, `drCarregarFazenda`, `drTempoAtualizar`, `drPainelLateral`;
  - `drPainel_gerando`, `drPainel_lendo`, `drPainel_publicando`;
  - novas `drPassosHtml` e `drAvisoAgenteHtml`.
- Modify: `app/drone.css` (só se a linha do tempo esperado pedir estilo)
- Modify: `app/drone-fazenda-demo.html`:
  - fixture com `duracao: {normal: 240, catacao: 300, publicacao: 90}`;
  - estado `publicando` com `publicar_pedido_em` de 2 min atrás.
- Test: `tests/app/drone_puro.test.js`

**Interfaces:**
- Consumes:
  - RPC `drone_duracao_tipica` (Tarefa 5);
  - do plano de catação: `drAgenteParado(ultimoCicloIso, agora)`, `DR.info.agente`, `drPainel_lendo`, `drPassosCatacao`.
- Produces:
  - `drTextoEspera(decorridoSeg, tipicoSeg) -> string`:
    - `''` com `tipicoSeg` nulo ou ≤ 0;
    - até `2 × tipico`: `Costuma levar cerca de N min.`;
    - acima: `Está demorando mais que o normal (costuma levar cerca de N min).`;
    - `N = max(1, round(tipico / 60))`.
  - `drPassosPublicacao(ger) -> {atual: 1|2, titulos: ['Pedido recebido','Subindo para o portal','Publicado']}`: `atual` é 1 sem `publicacao_iniciada_em` e 2 com ele. É a mesma convenção de `drPassosCatacao` (1 = primeiro passo em curso).
  - `drInicioEspera(est, ger) -> string|null`: `gerando` → `ger.pedido_em`; `publicando` → `ger.publicar_pedido_em`; resto → `null`.
  - `drPassosHtml(titulos, atual) -> string`:
    - os `<li>` de `<ol class="drp-gerando-passos">` que `drPainel_gerando` monta hoje;
    - passos antes de `atual` ficam `feito`, o `atual` fica `agora`.
    - Se a Tarefa 5 do plano de catação já criou um ajudante igual, use o dela e não crie outro.
  - `drAvisoAgenteHtml() -> string`: o aviso de agente parado que `drPainel_lendo` monta, ou `''`. Usado em `lendo`, `gerando` e `publicando`.
  - `DR.duracao: {normal, catacao, publicacao} | null`.
    - Buscado uma vez por abertura de fazenda: em `drCarregarFazenda`, só se `DR.duracao === undefined`, e `drAbrirFazenda` volta para `undefined`.
    - Erro da RPC → `null`, sem bloquear a carga.

- [ ] **Step 1: Escrever os testes que falham**

```js
test('tempo esperado: some sem histórico e avisa quando passa do dobro', () => {
  assert.strictEqual(ctx.drTextoEspera(30, null), '');
  assert.strictEqual(ctx.drTextoEspera(30, 0), '');
  assert.strictEqual(ctx.drTextoEspera(60, 240), 'Costuma levar cerca de 4 min.');
  assert.strictEqual(ctx.drTextoEspera(480, 240), 'Costuma levar cerca de 4 min.');
  assert.strictEqual(ctx.drTextoEspera(481, 240), 'Está demorando mais que o normal (costuma levar cerca de 4 min).');
  assert.strictEqual(ctx.drTextoEspera(10, 20), 'Costuma levar cerca de 1 min.');
});

test('passos da publicação e início de cada espera', () => {
  const T = '2026-12-10T10:00:00Z';
  const p = ctx.drPassosPublicacao({ publicar_pedido_em: T, publicacao_iniciada_em: null });
  assert.deepStrictEqual([...p.titulos], ['Pedido recebido', 'Subindo para o portal', 'Publicado']);
  assert.strictEqual(p.atual, 1);
  assert.strictEqual(ctx.drPassosPublicacao({ publicar_pedido_em: T, publicacao_iniciada_em: T }).atual, 2);
  const g = { pedido_em: 'A', publicar_pedido_em: 'B' };
  assert.strictEqual(ctx.drInicioEspera('gerando', g), 'A');
  assert.strictEqual(ctx.drInicioEspera('publicando', g), 'B');
  assert.strictEqual(ctx.drInicioEspera('previa', g), null);
});

test('passos em HTML: anteriores feitos, atual em curso', () => {
  const h = ctx.drPassosHtml(['a', 'b', 'c'], 2);
  assert.strictEqual(h.match(/class="feito"/g).length, 1);
  assert.strictEqual(h.match(/class="agora"/g).length, 1);
  assert.ok(h.includes('progress_activity') && h.includes('radio_button_unchecked'));
});
```

  Acrescente um teste de painel para `drPainel_publicando()` com:
  - geração `pronta`;
  - `publicar_pedido_em` de 1 min atrás e `publicacao_iniciada_em` nulo;
  - `publicar_motivo: 'Ajuste'`;
  - `DR.duracao = {publicacao: 90}`.

  `corpo` contém:
  - `Subindo para o portal`;
  - `id="dr-decorrido"`;
  - `Costuma levar cerca de 2 min.`;
  - `Ajuste`;
  - `Esperando o agente pegar o pedido`.

  Com `DR.info.agente` de 30 min atrás, contém `O agente está parado desde`.

- [ ] **Step 2: Rodar e ver falhar.** `node --test tests/app/drone_puro.test.js` → FAIL.

- [ ] **Step 3: Implementar.**
  - `drCarregarFazenda`: acrescente `publicacao_iniciada_em,publicar_motivo` ao `select` das gerações e busque `DR.duracao` conforme as Interfaces.
  - `drPainel_gerando`:
    - passos por `drPassosHtml`;
    - abaixo da linha do tempo, `<p id="dr-espera">` com `drTextoEspera` (tipo `DR.doc`);
    - em seguida, `drAvisoAgenteHtml()`.
  - `drPainel_publicando`, novo conteúdo:
    - topo com `Esperando o agente pegar o pedido` ou `O agente está enviando ao portal` e `#dr-decorrido` contando de `publicar_pedido_em`;
    - `#dr-espera` (tipo `publicacao`) e `drAvisoAgenteHtml()`;
    - passos de `drPassosPublicacao` por `drPassosHtml`;
    - `drLinhaResumo` de Revisão (`Rev` + `drRevProx(DR.doc)`), Motivo (só se houver) e Pedido em;
    - a nota `Pode sair desta tela. Quando a publicação terminar, a revisão aparece no portal de downloads.`
  - `drPainel_lendo`: o aviso passa a vir de `drAvisoAgenteHtml()`, sem mudar o texto.
  - Relógio:
    - `drPainelLateral` liga o relógio quando `drInicioEspera(est, ger)` não é nulo, em vez de só em `gerando`;
    - `drTempoAtualizar` atualiza `#dr-decorrido` e `#dr-espera` a partir de `drInicioEspera`;
    - o típico é `DR.duracao?.[DR.doc]` em `gerando` e `DR.duracao?.publicacao` em `publicando`.

- [ ] **Step 4: Rodar e ver passar.** `node --test tests/app/drone_puro.test.js` e `py -m pytest tests/app/test_innerhtml_marcado.py` → PASS.

- [ ] **Step 5: Ver na demo.** Na `drone-fazenda-demo.html`, conferir:
  - `?estado=gerando` e `?estado=publicando`: passos, tempo correndo e "Costuma levar cerca de …";
  - com o agente parado na fixture: o aviso nos dois estados;
  - console sem erro.

- [ ] **Step 6: Commit.**

```bash
git add app/drone-dados.js app/drone-fazenda.js app/drone.css app/drone-fazenda-demo.html tests/app/drone_puro.test.js
git commit -m "feat(drone): tempo esperado e passos nas esperas de geração e publicação"
```

---

### Tarefa 7: Obstáculos, legenda e gaveta de atenção

**Files:**
- Modify: `app/drone-dados.js`:
  - novas `drMotivoConflito`, `drResumoPendencias`, `drIconeObstaculos`, `drMostraNovo` e `drSemAcento`;
  - `drPlanoEnvio` passa a usar `drMotivoConflito`;
  - a linha que hoje normaliza o nome (`.normalize('NFD')...toLowerCase()`, perto da linha 31) passa a usar `drSemAcento`.
- Modify: `app/drone-obstaculos.js` (`droRodape`)
- Modify: `app/drone-fazenda.js` (`drCabecalhoHtml`, `drLegendaHtml` e quem a chama)
- Modify: `app/drone-inicio.js` (nova `driFiltrarAtencao`; `driAtencaoAbrir`)
- Modify: `app/drone.css` (campo de busca da gaveta; seta no fim da linha)
- Modify: `app/drone-inicio-demo.html` (mais de 5 fazendas em `incompletas`)
- Test: `tests/app/drone_puro.test.js`

**Interfaces:**
- Produces:
  - `drMotivoConflito(g) -> string`: o texto de conflito que `drPlanoEnvio` monta hoje. É só extração, sem mudar o texto.
  - `drResumoPendencias(grupos, escolhas) -> string`, com as partes na ordem abaixo, juntadas por `' · '`:
    1. falta de arquivo: com 1 camada, `<base>: falta .x, .y`; com mais, `Faltam arquivos em N camadas`;
    2. conflito: com 1, `drMotivoConflito(g)`; com mais, `N camadas com nome repetido`;
    3. classe: `Escolha a classe de N camadas` (`1 camada`), contando as camadas sem classe 15, 25 ou 50.
    - Sem pendência → `''`.
  - `drIconeObstaculos(tom) -> string`: `'proc'` → `'progress_activity'`; `'velho'` e `'erro'` → `'warning'`; resto → `'layers'`.
  - `drMostraNovo(est, doc) -> boolean`: `doc === 'normal'` e `est` em `previa` ou `publicando`. Recebe o estado do processo, nunca `'consulta'`.
  - `drSemAcento(s) -> string`: NFD, sem diacríticos, minúsculas.
  - `driFiltrarAtencao(itens, texto) -> itens[]`:
    - texto vazio ou só espaços devolve tudo;
    - senão, fica o item cujo `String(cod_faz)` contém o texto ou cujo `drSemAcento(fazenda)` contém `drSemAcento(texto)`.

- [ ] **Step 1: Escrever os testes que falham**

```js
test('rodapé de Obstáculos resume todas as pendências', () => {
  const g = (base, falta) => ({ chave: base, base, falta, conflito: false, origens: [''], partes: {}, nomes: {} });
  assert.strictEqual(ctx.drResumoPendencias([g('rede', ['shx'])], { rede: 15 }), 'rede: falta .shx');
  assert.strictEqual(ctx.drResumoPendencias([g('rede', ['shx']), g('arv', ['dbf', 'prj']), g('poste', [])], {}),
    'Faltam arquivos em 2 camadas · Escolha a classe de 3 camadas');
  assert.strictEqual(ctx.drResumoPendencias([g('poste', [])], {}), 'Escolha a classe de 1 camada');
  const c = { ...g('rede', []), conflito: true, origens: ['a.zip', 'b.zip'] };
  assert.strictEqual(ctx.drResumoPendencias([c], { rede: 15 }), 'rede: mesmo nome em a.zip e b.zip — renomeie um deles');
  assert.strictEqual(ctx.drResumoPendencias([g('poste', [])], { poste: 25 }), '');
});

test('ícone de Obstáculos só alerta quando há problema', () => {
  assert.strictEqual(ctx.drIconeObstaculos('ok'), 'layers');
  assert.strictEqual(ctx.drIconeObstaculos('velho'), 'warning');
  assert.strictEqual(ctx.drIconeObstaculos('erro'), 'warning');
  assert.strictEqual(ctx.drIconeObstaculos('proc'), 'progress_activity');
});

test('legenda mostra "novo nesta prévia" também durante a publicação', () => {
  assert.strictEqual(ctx.drMostraNovo('previa', 'normal'), true);
  assert.strictEqual(ctx.drMostraNovo('publicando', 'normal'), true);
  assert.strictEqual(ctx.drMostraNovo('previa', 'catacao'), false);
  assert.strictEqual(ctx.drMostraNovo('montando', 'normal'), false);
});

test('busca na gaveta de atenção por código ou nome, sem acento', () => {
  const it = [{ cod_faz: 10974, fazenda: 'São João', extra: '40%' }, { cod_faz: 10008, fazenda: 'Pedra', extra: '80%' }];
  assert.deepStrictEqual([...ctx.driFiltrarAtencao(it, 'SAO')].map(x => x.cod_faz), [10974]);
  assert.deepStrictEqual([...ctx.driFiltrarAtencao(it, '1000')].map(x => x.cod_faz), [10008]);
  assert.strictEqual(ctx.driFiltrarAtencao(it, '  ').length, 2);
});
```

- [ ] **Step 2: Rodar e ver falhar.** `node --test tests/app/drone_puro.test.js` → FAIL.

- [ ] **Step 3: Implementar.**
  - **Funções puras** conforme as Interfaces. Os testes antigos de `drPlanoEnvio` continuam passando sem mudança.
  - **`droRodape`:** quando não está pronto e há camadas, o texto passa a ser `drResumoPendencias(DRO.grupos, DRO.escolhas)`. O rótulo do botão não muda.
  - **`drCabecalhoHtml`:** o ícone vem de `drIconeObstaculos(ch.tom)`, no lugar de `proc?'progress_activity':'warning'`.
  - **`drLegendaHtml`:** "novo nesta prévia" depende de `drMostraNovo(est, DR.doc)`, com `est` igual ao de `drEtapasEstado`.
  - **`driAtencaoAbrir`:**
    - com mais de 5 itens, campo `<input type="search">` com o placeholder `Buscar por código ou nome` e `aria-label` igual, acima da lista;
    - ao digitar, a lista e a contagem são refeitas com `driFiltrarAtencao` (`N de M fazendas` enquanto filtra);
    - o clique numa linha abre a fazenda do item filtrado;
    - o foco inicial vai para o campo, quando ele existe;
    - toda linha termina com `<span aria-hidden="true" class="ico">chevron_right</span>`;
    - Esc, o X e o fundo continuam fechando.

- [ ] **Step 4: Rodar e ver passar.** `node --test tests/app/drone_puro.test.js` e `py -m pytest tests/app/test_innerhtml_marcado.py` → PASS.

- [ ] **Step 5: Ver nas demos.** Conferir:
  - `drone-fazenda-demo.html?obst=…`: ícone neutro com obstáculos em dia e alerta com `velho`/`erro`; janela de Obstáculos com duas camadas sem `.shx` e sem classe mostra as duas pendências no rodapé;
  - `?estado=publicando`: legenda com "novo nesta prévia";
  - Início: gaveta "Normais incompletas" filtrando por "sao" e por código, mantendo a seta no fim de cada linha;
  - console sem erro.

- [ ] **Step 6: Commit.**

```bash
git add app/drone-dados.js app/drone-obstaculos.js app/drone-fazenda.js app/drone-inicio.js app/drone.css app/drone-inicio-demo.html tests/app/drone_puro.test.js
git commit -m "fix(drone): pendências de Obstáculos, ícone neutro, legenda na publicação e busca na gaveta"
```

---

### Tarefa 8: Anúncios para leitor de tela

**Files:**
- Modify: `app/drone-dados.js` (`drTextoTransicao`)
- Modify: `app/drone-inicio.js` (`driTextoAnuncio`; `driDesenhar`; a função que mostra o Início, a que faz `document.getElementById('dri').hidden=false`)
- Modify: `app/drone-fazenda.js` (nova `drAnunciar`; `drPainelLateral`, `drAbrirFazenda`, `drTrocarDoc`)
- Modify: `app/drone.css` (`.dr-sr`, visível só para leitor de tela)
- Test: `tests/app/drone_puro.test.js`

**Interfaces:**
- Consumes (plano de catação, Tarefas 4 e 5): `drUltimoEnvio(envios, tipo, solId)` e `DR.info.envios` com `erro` e `solicitacao_id`.
- Produces:
  - `drTextoTransicao(de, para, envioErro) -> string|null`. `envioErro` diz se o último envio de infestação da solicitação tem `erro` (leitura que falhou ou `Arquivos lidos, mas a prévia não foi pedida: …`, do plano de catação):
    - `de` nulo ou igual a `para` → `null`;
    - `de === 'lendo'` com `envioErro` → `'Falha ao processar os arquivos.'`, testado antes das regras abaixo (a prévia antiga pode continuar na tela, então `para` pode ser `previa`);
    - → `lendo`: `'Lendo os arquivos.'`;
    - `lendo` → `gerando`: `'Arquivos lidos. Gerando a prévia.'`; outro → `gerando`: `'Gerando a prévia.'`;
    - `publicando` → `previa`: `'Falha ao publicar.'`; outro → `previa`: `'Prévia pronta para conferir.'`;
    - → `erro`: `'A geração falhou.'`;
    - → `publicando`: `'Publicando no portal.'`;
    - `publicando` → `montando` ou `catacao`: `'Revisão publicada no portal.'`;
    - resto → `null`.
  - `driTextoAnuncio(colAntes, colDepois, sol) -> string|null`:
    - só quando `colDepois === 'analisar'` e `colAntes` existe e é diferente;
    - prévia pronta: `Prévia pronta para conferir: <fazenda>.`;
    - erro de geração: `Erro na geração: <fazenda>.`;
    - erro de publicação: `Erro ao publicar: <fazenda>.`.
  - `drAnunciar(texto)`:
    - garante `<div id="dr-anuncio" class="dr-sr" role="status" aria-live="polite">` no `body`;
    - esvazia o `textContent` e o preenche no próximo `requestAnimationFrame`.
  - `DR.estAnuncio`: o último estado do processo anunciado, zerado (`null`) em `drAbrirFazenda` e `drTrocarDoc`.

- [ ] **Step 1: Escrever os testes que falham**

```js
test('anúncios de mudança no painel da fazenda', () => {
  const t = ctx.drTextoTransicao;
  assert.strictEqual(t(null, 'gerando'), null);
  assert.strictEqual(t('gerando', 'gerando'), null);
  assert.strictEqual(t('catacao', 'lendo'), 'Lendo os arquivos.');
  assert.strictEqual(t('montando', 'gerando'), 'Gerando a prévia.');
  assert.strictEqual(t('lendo', 'gerando'), 'Arquivos lidos. Gerando a prévia.');
  assert.strictEqual(t('gerando', 'previa'), 'Prévia pronta para conferir.');
  assert.strictEqual(t('gerando', 'erro'), 'A geração falhou.');
  assert.strictEqual(t('previa', 'publicando'), 'Publicando no portal.');
  assert.strictEqual(t('publicando', 'previa'), 'Falha ao publicar.');
  assert.strictEqual(t('publicando', 'montando'), 'Revisão publicada no portal.');
  assert.strictEqual(t('previa', 'montando'), null);
  assert.strictEqual(t('lendo', 'previa', true), 'Falha ao processar os arquivos.');
  assert.strictEqual(t('lendo', 'catacao', true), 'Falha ao processar os arquivos.');
  assert.strictEqual(t('lendo', 'previa', false), 'Prévia pronta para conferir.');
  assert.strictEqual(t('lendo', 'catacao', false), null);
  assert.strictEqual(t('lendo', 'erro', false), 'A geração falhou.');
});

test('anúncios do Início quando um cartão chega em A analisar', () => {
  const T = '2026-12-10T10:00:00Z';
  const pronta = { fazenda: 'Pedra', geracao: { status: 'pronta' } };
  const erro = { fazenda: 'Pedra', geracao: { status: 'erro', erro: 'x' } };
  const pubErro = { fazenda: 'Pedra', geracao: { status: 'pronta', publicar_pedido_em: T, publicacao_erro: 'y' } };
  assert.strictEqual(ctx.driTextoAnuncio('desenvolvimento', 'analisar', pronta), 'Prévia pronta para conferir: Pedra.');
  assert.strictEqual(ctx.driTextoAnuncio('desenvolvimento', 'analisar', erro), 'Erro na geração: Pedra.');
  assert.strictEqual(ctx.driTextoAnuncio('desenvolvimento', 'analisar', pubErro), 'Erro ao publicar: Pedra.');
  assert.strictEqual(ctx.driTextoAnuncio('solicitacoes', 'analisar', pronta), 'Prévia pronta para conferir: Pedra.');
  assert.strictEqual(ctx.driTextoAnuncio(undefined, 'analisar', pronta), null);
  assert.strictEqual(ctx.driTextoAnuncio('analisar', 'analisar', pronta), null);
  assert.strictEqual(ctx.driTextoAnuncio('solicitacoes', 'desenvolvimento', pronta), null);
});
```

- [ ] **Step 2: Rodar e ver falhar.** `node --test tests/app/drone_puro.test.js` → FAIL.

- [ ] **Step 3: Implementar.**
  - **`drPainelLateral`:**
    - calcula o estado do processo (igual ao de `drEtapasEstado`);
    - anuncia `drTextoTransicao(DR.estAnuncio, est, envioErro)` quando não for nulo, com `envioErro = !!drUltimoEnvio(DR.info.envios, 'infestacao', sol?.id)?.erro`;
    - guarda `DR.estAnuncio = est`. Assim quem só lê também ouve.
  - **`drAbrirFazenda` e a função que mostra o Início:** chamam `drAnunciar('')`, para a região existir antes do primeiro anúncio.
  - **`driDesenhar`:**
    - antes do `Mo.mover`, guarda a coluna atual de cada cartão (`id → el.closest('.dri-col').dataset.col`);
    - depois, junta os `driTextoAnuncio(antes.get(id), c, sol)` não nulos e anuncia todos numa chamada só;
    - no primeiro desenho não há cartões antes, então nada é anunciado.
  - **CSS** de `.dr-sr`: `position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap`.

- [ ] **Step 4: Rodar e ver passar.** `node --test tests/app/drone_puro.test.js` e `py -m pytest tests/app/test_innerhtml_marcado.py` → PASS.

- [ ] **Step 5: Ver na demo.** Em `drone-fazenda-demo.html?estado=gerando`, troque pelo console o status da geração da fixture para `pronta` e chame `drRedesenhar()`.
  - Confira `document.getElementById('dr-anuncio').textContent === 'Prévia pronta para conferir.'`.
  - Recarregar a página não anuncia nada.

- [ ] **Step 6: Commit.**

```bash
git add app/drone-dados.js app/drone-inicio.js app/drone-fazenda.js app/drone.css tests/app/drone_puro.test.js
git commit -m "feat(drone): anúncios das mudanças de estado para leitor de tela"
```

---

### Tarefa 9: Publicação (só com autorização do Leo)

**Files:** nenhum arquivo novo.

**Interfaces:**
- Consumes: as Tarefas 1 a 8 deste plano e a Tarefa 6 do plano de catação.

- [ ] **Step 1: Rodar tudo.**
  - `node --test tests/app/drone_puro.test.js`
  - `py -m pytest tests/app/test_innerhtml_marcado.py tests/drone -v`
  - Esperado: PASS em tudo.
  - Peça a revisão do branch inteiro com `superpowers:requesting-code-review`.

- [ ] **Step 2: Parar e pedir autorização ao Leo.** Liste o que vai ser escrito em produção:
  - as duas migrations, na ordem `20261210110000` (catação) e `20261210120000` (esta);
  - o merge na `main` e o push;
  - o `git pull` e o reinício do agente no servidor Geo, por causa do plano de catação.

- [ ] **Step 3: Publicar junto com a Tarefa 6 do plano de catação.**
  - Siga os passos dela, acrescentando a migration `20261210120000` depois da `20261210110000`.
  - Depois de aplicar, confira em leitura pelo pooler que `select hub.drone_duracao_tipica()` devolve um JSON com as chaves `normal`, `catacao` e `publicacao`.
  - Lembre que a `main` local tem o commit 18298bb ainda não enviado: `git pull --rebase` antes do merge.

- [ ] **Step 4: Teste na tela de produção, se o Leo autorizar.** `py tests/app/teste_drone_tela.py` (Playwright + Edge, conta de teste, fazenda 10974; gera e descarta).

- [ ] **Step 5: Limpar o worktree** depois que os dois planos estiverem publicados.
