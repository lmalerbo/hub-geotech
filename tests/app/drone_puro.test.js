// Funções puras da tela do Drone. Roda com: node --test tests/app/drone_puro.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const vm = require('vm');

const ctx = { document: {}, sb: {}, console };
vm.createContext(ctx);
for (const f of ['drone-dados', 'drone-previa', 'drone-inicio', 'drone-fazenda', 'drone-obstaculos'])
  vm.runInContext(fs.readFileSync(__dirname + '/../../app/' + f + '.js', 'utf8'), ctx);
ctx.esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const drAtualizarSelecaoMapaOriginal = ctx.drAtualizarSelecaoMapa;

test('Catação pode gerar de novo depois de descartar ou dar erro', () => {
  assert.strictEqual(ctx.drPodeGerarCatacao({ status: 'solicitado' }), true);
  assert.strictEqual(ctx.drPodeGerarCatacao({ status: 'em_elaboracao' }), true);
  assert.strictEqual(ctx.drPodeGerarCatacao({ status: 'aguardando_infestacao' }), false);
  assert.strictEqual(ctx.drPodeGerarCatacao(null), false);
});

test('nome de arquivo seguro para o Storage (sem acento, mantém a classe)', () => {
  assert.strictEqual(ctx.drNomeSeguro('Obstáculos 15m (rede).shp'), 'Obstaculos_15m__rede_.shp');
  assert.strictEqual(ctx.drNomeSeguro('Infestação.ZIP'), 'Infestacao.ZIP');
  assert.strictEqual(ctx.drNomeSeguro('../x.shp'), '.._x.shp'.replace('..', '__'));
});

test('botão do shape de ajuste mostra o estado do envio', () => {
  assert.strictEqual(ctx.drRotuloShape(null), 'Enviar shape de ajuste');
  assert.strictEqual(ctx.drRotuloShape({ status: 'fila' }), 'Shape em processamento…');
  assert.strictEqual(ctx.drRotuloShape({ status: 'ok' }), 'Shape enviado ✓ (trocar)');
  assert.strictEqual(ctx.drRotuloShape({ status: 'erro' }), 'Erro no shape — enviar outro');
});

test('formulário de solicitação valida fazenda e data', () => {
  assert.strictEqual(ctx.drValidarSolicitacao({ cod: '', data: '' }), 'Escolha a fazenda.');
  assert.strictEqual(ctx.drValidarSolicitacao({ cod: '10008', data: '2000-01-01' }), 'A data desejada já passou.');
  assert.strictEqual(ctx.drValidarSolicitacao({ cod: '10008', data: '' }), null);
});

test('quem pode cancelar uma solicitação', () => {
  const editor = { id: 'e', role: 'editor', perms: { drone: true } };
  const solic = { id: 's', role: 'solicitante', perms: { drone: true } };
  const sol = { solicitante_id: 's', status: 'solicitado' };
  ctx.podeEditar = () => true;
  assert.strictEqual(ctx.drPodeCancelar(sol, null, editor), true);
  assert.strictEqual(ctx.drPodeCancelar(sol, { status: 'pronta' }, editor), true);
  assert.strictEqual(ctx.drPodeCancelar(sol, { status: 'processando' }, editor), false);         // agente trabalhando
  assert.strictEqual(ctx.drPodeCancelar(sol, { status: 'pronta', publicar_pedido_em: 'x' }, editor), false); // publicando
  ctx.podeEditar = () => false;
  assert.strictEqual(ctx.drPodeCancelar(sol, null, solic), true);                                 // a própria, sem prévia
  assert.strictEqual(ctx.drPodeCancelar(sol, { status: 'pronta' }, solic), false);              // já tem prévia
  assert.strictEqual(ctx.drPodeCancelar({ ...sol, solicitante_id: 'outro' }, null, solic), false); // de outra pessoa
});

test('último envio de um tipo: erro antigo não vale depois de um envio novo ok', () => {
  const envios = [   // do mais novo para o mais antigo, como vem do banco
    { id: 9, tipo: 'ajuste', status: 'erro' },
    { id: 8, tipo: 'obstaculos', status: 'ok' },
    { id: 7, tipo: 'obstaculos', status: 'erro' },
  ];
  assert.strictEqual(ctx.drUltimoEnvio(envios, 'obstaculos').id, 8);
  assert.strictEqual(ctx.drUltimoEnvio(envios, 'ajuste').id, 9);
  assert.strictEqual(ctx.drUltimoEnvio(envios, 'infestacao'), null);
  assert.strictEqual(ctx.drUltimoEnvio(null, 'obstaculos'), null);
});

test('assinatura dos obstáculos muda quando chega versão nova (descarta o desenho guardado)', () => {
  const a = ctx.drAssinaturaObst([{ classe_m: 25, versao: 1 }, { classe_m: 15, versao: 1 }]);
  const b = ctx.drAssinaturaObst([{ classe_m: 15, versao: 1 }, { classe_m: 25, versao: 1 }]);
  const c = ctx.drAssinaturaObst([{ classe_m: 15, versao: 2 }, { classe_m: 25, versao: 1 }]);
  assert.strictEqual(a, '15:1|25:1');
  assert.strictEqual(a, b);            // a ordem não importa
  assert.notStrictEqual(a, c);         // versão nova muda a assinatura
  assert.strictEqual(ctx.drAssinaturaObst([]), '');
  assert.strictEqual(ctx.drAssinaturaObst(null), '');
});

test('assinaturas: painel ignora enviado_em e muda com o status da geração', () => {
  const geo = { normal: { revisao: 2 }, catacao: null, cobertura_pct: 100,
    features: [{ properties: { camada: 'talhao', talhao: 1, status: 'ok', area_ha: 10 }, geometry: null }] };
  const info = { faz: { cod_faz: 1, nome: 'X' }, sols: [], obst: [{ classe_m: 15, versao: 1 }], revs: [],
    ger: [{ id: 5, status: 'fila' }], envios: [{ id: 1, tipo: 'obstaculos', status: 'ok', enviado_em: '2026-10-01' }] };
  const a = ctx.drAssinaturas(info, geo, 'normal');
  const b = ctx.drAssinaturas({ ...info, envios: [{ ...info.envios[0], enviado_em: '2026-10-02' }] }, geo, 'normal');
  assert.strictEqual(a.painel, b.painel);
  const c = ctx.drAssinaturas({ ...info, ger: [{ id: 5, status: 'processando' }] }, geo, 'normal');
  assert.notStrictEqual(a.painel, c.painel);
  assert.strictEqual(a.mapa, c.mapa);
  assert.notStrictEqual(a.mapa, ctx.drAssinaturas(info, geo, 'catacao').mapa);
  assert.deepStrictEqual(Object.keys(a).sort(), ['cab', 'etapas', 'mapa', 'obst', 'painel']);
});

test('partes mudadas: tudo na primeira vez, só o que mudou depois', () => {
  const x = { cab: '1', painel: '2', obst: '3', mapa: '4' };
  assert.deepStrictEqual([...ctx.drPartesMudadas(null, x)], ['cab', 'painel', 'obst', 'mapa']);
  assert.deepStrictEqual([...ctx.drPartesMudadas(x, { ...x, painel: '9' })], ['painel']);
  assert.deepStrictEqual([...ctx.drPartesMudadas(x, { ...x })], []);
});

test('resposta de outra fazenda é descartada', () => {
  assert.strictEqual(ctx.drRespostaValida(10372, 10156), false);
  assert.strictEqual(ctx.drRespostaValida(10372, 10372), true);
  assert.strictEqual(ctx.drRespostaValida('10372:3', '10372:4'), false);   // ciclo antigo da mesma fazenda
});

test('ocupado: geração em andamento, publicação pedida ou envio na fila', () => {
  const info = { envios: [] };
  assert.strictEqual(ctx.drOcupado(info, null), false);
  assert.strictEqual(ctx.drOcupado(info, { status: 'fila' }), true);
  assert.strictEqual(ctx.drOcupado(info, { status: 'processando' }), true);
  assert.strictEqual(ctx.drOcupado(info, { status: 'pronta' }), false);
  assert.strictEqual(ctx.drOcupado(info, { status: 'pronta', publicar_pedido_em: 'x' }), true);
  assert.strictEqual(ctx.drOcupado(info, { status: 'pronta', publicar_pedido_em: 'x', publicacao_erro: 'e' }), false);
  assert.strictEqual(ctx.drOcupado({ envios: [{ status: 'processando' }] }, null), true);
});

test('talhões em geração saem do escopo, só com a geração em andamento', () => {
  const esc = { incluir: [{ talhao: 3, fonte: 'sistema' }, { talhao: 7, fonte: 'shape' }], remover: [9] };
  assert.deepStrictEqual([...ctx.drTalhoesGerando({ status: 'processando', escopo: esc })], [3, 7]);
  assert.deepStrictEqual([...ctx.drTalhoesGerando({ status: 'pronta', escopo: esc })], []);
  assert.deepStrictEqual([...ctx.drTalhoesGerando({ status: 'fila', escopo: null })], []);   // Catação
  assert.deepStrictEqual([...ctx.drTalhoesGerando(null)], []);
});

test('polling: um timer só, para e pausa com a aba oculta ou fora da tela', () => {
  const timers = new Map(); let seq = 0;
  const c = { console, sb: {}, document: { visibilityState: 'visible' },
    setTimeout: (f, ms) => { timers.set(++seq, f); return seq; }, clearTimeout: id => timers.delete(id) };
  vm.createContext(c);
  vm.runInContext(fs.readFileSync(__dirname + '/../../app/drone-dados.js', 'utf8'), c);
  let n = 0; const fn = () => n++;
  c.drPollIniciar(fn, 5000); c.drPollIniciar(fn, 5000);
  assert.strictEqual(timers.size, 1);
  c.drPollParar(); assert.strictEqual(timers.size, 0);
  c.document.visibilityState = 'hidden'; c.drPollIniciar(fn, 5000);
  assert.strictEqual(timers.size, 0);                       // aba oculta: não agenda
  c.document.visibilityState = 'visible'; c.drPollAgendar();
  assert.strictEqual(timers.size, 1);                       // voltou: retoma
  c.drPollVisivel(false); assert.strictEqual(timers.size, 0); // saiu da view drone
  c.drPollVisivel(true); assert.strictEqual(timers.size, 1);
  const [id, f] = [...timers][0]; timers.delete(id); f();   // dispara como o navegador: o timer some
  assert.strictEqual(n, 1);
  assert.strictEqual(timers.size, 0);                       // roda uma vez; só reagenda se fn chamar drPollIniciar de novo
});

test('coluna do Início segue a esteira (spec §3.1)', () => {
  const c = g => ctx.driColuna({ status: 'em_elaboracao', geracao: g });
  assert.strictEqual(ctx.driColuna({ status: 'solicitado', geracao: null }), 'solicitacoes');
  assert.strictEqual(ctx.driColuna({ status: 'em_elaboracao', geracao: null }), 'solicitacoes');
  assert.strictEqual(ctx.driColuna({ status: 'aguardando_obstaculos' }), 'solicitacoes');
  assert.strictEqual(c({ status: 'fila' }), 'desenvolvimento');
  assert.strictEqual(c({ status: 'processando' }), 'desenvolvimento');
  assert.strictEqual(c({ status: 'erro', erro: 'x' }), 'analisar');
  assert.strictEqual(c({ status: 'pronta', publicar_pedido_em: '2026-10-28T10:00Z' }), 'desenvolvimento');
  assert.strictEqual(c({ status: 'pronta', publicar_pedido_em: '2026-10-28T10:00Z', publicacao_erro: 'x' }), 'analisar');
  assert.strictEqual(c({ status: 'pronta' }), 'analisar');
});

test('situação do cartão', () => {
  const s = (status, g) => ctx.driSituacao({ status, geracao: g || null, observacao: 'obs' });
  assert.strictEqual(s('aguardando_obstaculos').txt, 'Aguardando obstáculos');
  assert.strictEqual(s('aguardando_infestacao').ico, 'pest_control');
  assert.strictEqual(s('solicitado').txt, 'obs');                       // sem pendência: a observação
  assert.strictEqual(ctx.driSituacao({ status: 'solicitado' }), null);   // nem observação: nada
  assert.strictEqual(s('em_elaboracao', { status: 'processando' }).cls, 'vivo');
  assert.match(s('em_elaboracao', { status: 'erro', erro: 'sem feições' }).txt, /^Erro na geração: sem feições/);
  assert.strictEqual(s('em_elaboracao', { status: 'pronta', publicar_pedido_em: 'x' }).txt, 'Publicando no portal…');
  assert.match(s('em_elaboracao', { status: 'pronta', publicar_pedido_em: 'x', publicacao_erro: 'falhou' }).txt, /^Erro ao publicar: falhou/);
  assert.strictEqual(s('em_elaboracao', { status: 'pronta', alertas: 2 }).txt, 'Prévia · 2 alertas');
  assert.strictEqual(s('em_elaboracao', { status: 'pronta', alertas: 1 }).txt, 'Prévia · 1 alerta');
  assert.strictEqual(s('em_elaboracao', { status: 'pronta', alertas: 0 }).cls, 'ok');
});

test('tempos curtos do cartão', () => {
  const agora = new Date('2026-10-28T15:00:00-03:00');
  assert.strictEqual(ctx.driDesde('2026-10-28T14:59:40-03:00', agora), 'agora');
  assert.strictEqual(ctx.driDesde('2026-10-28T14:55:00-03:00', agora), '5 min');
  assert.strictEqual(ctx.driDesde('2026-10-28T12:00:00-03:00', agora), '3 h');
  assert.strictEqual(ctx.driDesde('2026-10-26T15:00:00-03:00', agora), '2 dias');
  assert.strictEqual(ctx.driDesde(null, agora), '');
  assert.strictEqual(ctx.driQuando('2026-10-28T08:00:00-03:00', agora), 'hoje');
  assert.strictEqual(ctx.driQuando('2026-10-27T23:00:00-03:00', agora), 'ontem');
  assert.strictEqual(ctx.driQuando('2026-10-24T10:00:00-03:00', agora), 'há 4 dias');
});

test('polling do Início só com item andando', () => {
  const p = (...g) => ({ solicitacoes: g.map((x, i) => ({ id: i, status: 'em_elaboracao', geracao: x })) });
  assert.strictEqual(ctx.driAndamento(p(null, { status: 'pronta' })), false);
  assert.strictEqual(ctx.driAndamento(p({ status: 'erro' })), false);
  assert.strictEqual(ctx.driAndamento(p({ status: 'fila' })), true);
  assert.strictEqual(ctx.driAndamento(p({ status: 'pronta', publicar_pedido_em: 'x' })), true);
  assert.strictEqual(ctx.driAndamento(p({ status: 'pronta', publicar_pedido_em: 'x', publicacao_erro: 'e' })), false);
  assert.strictEqual(ctx.driAndamento(null), false);
});

test('itens da Atenção aceitam código solto (painel antigo) e objeto (painel novo)', () => {
  assert.deepStrictEqual([...ctx.driAtencaoItens({ fora_da_base: [10974] }, 'fora_da_base')].map(x => ({ ...x })),
    [{ cod_faz: 10974, fazenda: '', extra: '' }]);
  assert.deepStrictEqual({ ...ctx.driAtencaoItens({ obstaculos_antigos: [{ cod_faz: 1, fazenda: 'A' }] }, 'obstaculos_antigos')[0] },
    { cod_faz: 1, fazenda: 'A', extra: '' });
  assert.strictEqual(ctx.driAtencaoItens({ incompletas: [{ cod_faz: 2, fazenda: 'B', pct: 40 }] }, 'incompletas')[0].extra, '40%');
  assert.strictEqual(ctx.driAtencaoItens({}, 'incompletas').length, 0);
});

test('cartão: data-id, nome escapado e "Conferir →" só para quem edita', () => {
  const sol = { id: 7, cod_faz: 10, fazenda: 'Faz <b>', tipo: 'catacao', status: 'em_elaboracao',
    criado_em: '2026-10-28T10:00Z', geracao: { status: 'pronta', alertas: 0, concluido_em: '2026-10-28T11:00Z' } };
  const agora = new Date('2026-10-28T12:00Z');
  const ed = ctx.driCartaoHtml(sol, { editor: true, agora });
  const le = ctx.driCartaoHtml(sol, { editor: false, agora });
  assert.match(ed, /data-id="7"/);
  assert.match(ed, /Faz &lt;b&gt;/);
  assert.match(ed, /Catação/);
  assert.match(ed, /Conferir →/);
  assert.doesNotMatch(le, /Conferir →/);
});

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

test('plano de reconciliação dos cartões por data-id', () => {
  const pl = ctx.driPlano([{ id: '1', ass: 'a' }, { id: '2', ass: 'b' }, { id: '3', ass: 'c' }],
                          [{ id: '2', ass: 'b' }, { id: '3', ass: 'X' }, { id: '4', ass: 'd' }]);
  assert.deepStrictEqual([...pl.remover], ['1']);
  assert.deepStrictEqual([...pl.trocar], ['3']);
  assert.deepStrictEqual([...pl.inserir], ['4']);
});

test('cartão de erro convida a abrir para corrigir', () => {
  const sol = { id: 8, cod_faz: 11, fazenda: 'F', tipo: 'normal', status: 'em_elaboracao', geracao: { status: 'erro', erro: 'x' } };
  assert.match(ctx.driCartaoHtml(sol, { editor: true }), /dri-card erro[\s\S]*Abrir para corrigir →/);
  assert.doesNotMatch(ctx.driCartaoHtml({ ...sol, geracao: { status: 'fila' } }, { editor: false }), /Abrir para corrigir/);
});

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

test('estado do painel: um por vez; quem não edita só consulta (Foco 4)', () => {
  const E = (doc, ger, edita = true, sol = { status: 'solicitado' }) => ctx.drEstadoPainel({ doc, sol, ger, edita });
  assert.strictEqual(E('normal', null), 'montando');
  assert.strictEqual(E('catacao', null), 'catacao');
  assert.strictEqual(E('catacao', null, true, null), 'catacao');
  assert.strictEqual(E('normal', { status: 'fila' }), 'gerando');
  assert.strictEqual(E('catacao', { status: 'processando' }), 'gerando');
  assert.strictEqual(E('normal', { status: 'pronta' }), 'previa');
  assert.strictEqual(E('normal', { status: 'pronta', publicar_pedido_em: 'x' }), 'publicando');
  assert.strictEqual(E('normal', { status: 'pronta', publicar_pedido_em: 'x', publicacao_erro: 'e' }), 'previa');
  assert.strictEqual(E('normal', { status: 'erro' }), 'erro');
  for (const ger of [null, { status: 'fila' }, { status: 'pronta' }, { status: 'pronta', publicar_pedido_em: 'x' }, { status: 'erro' }])
    for (const doc of ['normal', 'catacao']) assert.strictEqual(E(doc, ger, false), 'consulta');
});

test('chip de Obstáculos: processando e erro vêm do último envio; âmbar com classe de mais de 24 meses', () => {
  const hoje = new Date('2026-10-29T12:00:00');
  const obst = [{ classe_m: 15, enviado_em: '2026-09-30T12:00:00' }, { classe_m: 25, enviado_em: '2026-01-10T12:00:00' },
    { classe_m: 50, enviado_em: '2025-03-01T12:00:00' }];
  assert.deepStrictEqual({ ...ctx.drChipObstaculos(obst, [], hoje) }, { texto: '3 classes · 30/09/26', tom: 'ok' });
  const velho = [...obst.slice(0, 2), { classe_m: 50, enviado_em: '2024-09-01T12:00:00' }];
  assert.strictEqual(ctx.drChipObstaculos(velho, [], hoje).tom, 'velho');
  assert.deepStrictEqual({ ...ctx.drChipObstaculos(obst, [{ tipo: 'obstaculos', status: 'processando' }], hoje) },
    { texto: 'processando envio…', tom: 'proc' });
  assert.deepStrictEqual({ ...ctx.drChipObstaculos(obst, [{ tipo: 'obstaculos', status: 'fila' }], hoje) },
    { texto: 'processando envio…', tom: 'proc' });
  assert.deepStrictEqual({ ...ctx.drChipObstaculos(obst, [{ tipo: 'obstaculos', status: 'erro' }], hoje) },
    { texto: 'erro no último envio', tom: 'erro' });
  // envio de outro tipo não conta; erro antigo seguido de ok não conta (o primeiro é o mais novo)
  assert.strictEqual(ctx.drChipObstaculos(obst, [{ tipo: 'ajuste', status: 'erro' }], hoje).tom, 'ok');
  assert.strictEqual(ctx.drChipObstaculos(obst, [{ tipo: 'obstaculos', status: 'ok' }, { tipo: 'obstaculos', status: 'erro' }], hoje).tom, 'ok');
  assert.deepStrictEqual({ ...ctx.drChipObstaculos([obst[0]], [], hoje) }, { texto: '1 classe · 30/09/26', tom: 'ok' });
  assert.deepStrictEqual({ ...ctx.drChipObstaculos([], [], hoje) }, { texto: 'sem cadastro', tom: 'velho' });
});

test('escopo por talhão: cada um com a sua fonte; Shape sem envio é erro', () => {
  const sel = new Map([[10, 'shape'], [3, 'sistema'], [6, 'sistema']]);
  const e = ctx.drEscopo(sel, new Set([12, 4]), 77);
  assert.strictEqual(JSON.stringify(e), JSON.stringify({
    incluir: [{ talhao: 3, fonte: 'sistema' }, { talhao: 6, fonte: 'sistema' }, { talhao: 10, fonte: 'shape', envio_id: 77 }],
    remover: [4, 12] }));
  assert.throws(() => ctx.drEscopo(sel, new Set(), null), /shape de ajuste/);
  assert.strictEqual(JSON.stringify(ctx.drEscopo(new Map([[3, 'sistema']]), new Set(), null)),
    JSON.stringify({ incluir: [{ talhao: 3, fonte: 'sistema' }], remover: [] }));
});

test('indicadores da prévia: diferença para a vigente; Catação sem cobertura', () => {
  const r = { aplicacao_ha: 412.8, cobertura_pct: 94 };
  assert.deepStrictEqual({ ...ctx.drIndicadoresPrevia(r, { area_ha: 341.4, cobertura_pct: 82 }, 'normal') },
    { area: 412.8, deltaArea: 412.8 - 341.4, cob: 94, cobAntes: 82 });
  assert.deepStrictEqual({ ...ctx.drIndicadoresPrevia(r, { area_ha: 20 }, 'catacao') },
    { area: 412.8, deltaArea: 412.8 - 20, cob: null, cobAntes: null });
  assert.deepStrictEqual({ ...ctx.drIndicadoresPrevia(r, null, 'normal') },        // primeira revisão
    { area: 412.8, deltaArea: null, cob: 94, cobAntes: null });
  assert.deepStrictEqual({ ...ctx.drIndicadoresPrevia(null, null, 'normal') },
    { area: null, deltaArea: null, cob: null, cobAntes: null });
});

test('situação do talhão na lista da revisão', () => {
  assert.strictEqual(ctx.drSituacaoTalhao({ status: 'sem_projeto' }), 'sem projeto');
  assert.strictEqual(ctx.drSituacaoTalhao({ status: 'com_projeto', desde_rev: 1 }), 'refazer Rev1');
  assert.strictEqual(ctx.drSituacaoTalhao({ status: 'com_projeto', desde_rev: 0 }), 'refazer Rev0');
});

test('tempo decorrido da geração', () => {
  const t0 = Date.parse('2026-10-29T14:00:00Z');
  assert.strictEqual(ctx.drDecorrido('2026-10-29T14:00:00Z', t0 + 45e3), '45 s');
  assert.strictEqual(ctx.drDecorrido('2026-10-29T14:00:00Z', t0 + 72e3), '1 min 12 s');
  assert.strictEqual(ctx.drDecorrido('2026-10-29T14:00:00Z', t0 + 3900e3), '1 h 05 min');
  assert.strictEqual(ctx.drDecorrido('2026-10-29T14:00:00Z', t0 - 5e3), '0 s');    // relógio adiantado
  assert.strictEqual(ctx.drDecorrido(null, t0), '');
});

test('linha de contexto da solicitação', () => {
  assert.strictEqual(ctx.drContextoSol({ solicitante: 'Ana', observacao: 'Completar talhões do bloco norte', data_desejada: '2026-11-05' }),
    'Solicitação de Ana · “Completar talhões do bloco norte” · para 05/11');
  assert.strictEqual(ctx.drContextoSol({ solicitante: 'Ana' }), 'Solicitação de Ana');
  assert.strictEqual(ctx.drContextoSol({ observacao: 'x' }), 'Solicitação · “x”');
  assert.strictEqual(ctx.drContextoSol(null), '');
});

test('arrastar para o painel aceita só as extensões do shape (sem maiúscula)', () => {
  assert.deepStrictEqual([...ctx.drArquivosAceitos(['A.SHP', 'b.zip', 'c.pdf', 'pasta'])], ['A.SHP', 'b.zip']);
});

test('camadas de um envio: nomes-base únicos, sem pasta nem extensão', () => {
  assert.deepStrictEqual([...ctx.drCamadasEnvio({ arquivos: ['10372/1/manchas_buva.shp', '10372/1/manchas_buva.dbf',
    '10372/1/manchas_buva.SHX', '10372/1/manchas_capim.shp', '10372/1/pacote.zip'] })], ['manchas_buva', 'manchas_capim', 'pacote']);
  assert.deepStrictEqual([...ctx.drCamadasEnvio(null)], []);
});

const A = (nome, origem = '', tamanho = 10) => ({ nome, origem, tamanho });

test('classe pelo nome do arquivo (mesma regra do agente)', () => {
  const casos = [
    ['restricoes15m.shp', 15], ['Restrições 25 m.shp', 25], ['rede_50m_cemig.shp', 50],
    ['linhas_cemig.shp', null], ['obst_30m.shp', null],
    // os mesmos de tests/drone/test_insumos.py::test_classe_pelo_nome
    ['restricoes15m', 15], ['Restrições 15m', 15], ['15M', 15], ['retricoes25m', 25], ['resrtricoes50m', 50],
    ['restricoes50m_rede', 50], ['REDE50', 50], ['restricoes10m', null], ['Arvores', null],
    ['pasta/sub/app_50m.SHP', 50], ['15m_rede_50m.shp', 15],
  ];
  for (const [n, c] of casos) assert.strictEqual(ctx.drClassePeloNome(n), c, n);
});

test('nome com a classe na frente volta à mesma classe pelo regex do agente', () => {
  assert.strictEqual(ctx.drNomeComClasse(25, 'linhas_cemig.shp'), '25m_linhas_cemig.shp');
  assert.strictEqual(ctx.drNomeComClasse(15, 'obst.zip/pasta/Rede 50m.SHP'), '15m_Rede_50m.shp');
  assert.strictEqual(ctx.drNomeComClasse(50, 'Área Mata.PRJ'), '50m_Area_Mata.prj');
  assert.strictEqual(ctx.drClassePeloNome(ctx.drNomeComClasse(25, 'linhas_cemig.shp')), 25);
  assert.strictEqual(ctx.drClassePeloNome(ctx.drNomeComClasse(15, 'rede_50m.shp')), 15);
});

test('agrupa as partes pelo nome-base, com extensão maiúscula e pasta do zip', () => {
  const g = ctx.drAgruparArquivos([A('REDE_25m.SHP'), A('rede_25m.shx'), A('rede_25m.dbf'), A('rede_25m.prj'),
    A('pasta/app_mata.shp', 'obst.zip'), A('pasta/app_mata.shx', 'obst.zip'), A('pasta/app_mata.dbf', 'obst.zip'),
    A('pasta/app_mata.prj', 'obst.zip'), A('pasta/app_mata.cpg', 'obst.zip'), A('leia-me.txt')]);
  assert.strictEqual(g.length, 2);
  assert.deepStrictEqual([...g[0].falta], []);
  assert.strictEqual(g[0].classe, 25);
  assert.strictEqual(g[0].conflito, false);
  assert.deepStrictEqual(Object.keys(g[1].partes).sort(), ['cpg', 'dbf', 'prj', 'shp', 'shx']);
  assert.deepStrictEqual([...g[1].origens], ['obst.zip']);
  assert.strictEqual(g[1].classe, null);
});

test('partes que faltam: .shx e .prj bloqueiam, .cpg não', () => {
  const g = ctx.drAgruparArquivos([A('a15m.shp'), A('a15m.dbf'), A('a15m.prj'), A('b25m.shp'), A('b25m.shx'), A('b25m.dbf')]);
  assert.deepStrictEqual([...g[0].falta], ['shx']);
  assert.deepStrictEqual([...g[1].falta], ['prj']);
});

test('mesmo nome-base em dois zips é conflito; o mesmo arquivo duas vezes não', () => {
  const partes = (o) => ['shp', 'shx', 'dbf', 'prj'].map(e => A('linhas.' + e, o));
  const g = ctx.drAgruparArquivos([...partes('a.zip'), ...partes('b.zip')]);
  assert.strictEqual(g.length, 1);
  assert.strictEqual(g[0].conflito, true);
  assert.deepStrictEqual([...g[0].origens], ['a.zip', 'b.zip']);
  const r = ctx.drAgruparArquivos([...partes(''), A('linhas.shp')]);   // repetido: mesmo nome, origem e tamanho
  assert.strictEqual(r[0].conflito, false);
});

test('nome com espaço e acento agrupa com a versão sem acento e mantém o nome para mostrar', () => {
  const g = ctx.drAgruparArquivos([A('Área de Mata 50m.shp'), A('Área de Mata 50m.shx'), A('Área de Mata 50m.dbf'), A('Área de Mata 50m.prj')]);
  assert.strictEqual(g.length, 1);
  assert.strictEqual(g[0].base, 'Área de Mata 50m');
  assert.strictEqual(g[0].classe, 50);
});

test('dica da classe', () => {
  assert.strictEqual(ctx.drDicaClasse(25, 25).texto, 'pelo nome do arquivo');
  assert.strictEqual(ctx.drDicaClasse(25, 50).texto, 'trocada por você');
  assert.strictEqual(ctx.drDicaClasse(null, 15).texto, 'trocada por você');
  assert.strictEqual(ctx.drDicaClasse(null, null).tom, 'aviso');
});

test('plano do envio: bloqueia sem classe, com parte faltando ou conflito', () => {
  const ok = ctx.drAgruparArquivos(['shp', 'shx', 'dbf', 'prj'].map(e => A('linhas.' + e)));
  assert.strictEqual(ctx.drPlanoEnvio([], {}).pronto, false);
  assert.match(ctx.drPlanoEnvio(ok, {}).motivo, /classe/);
  const p = ctx.drPlanoEnvio(ok, { [ok[0].chave]: 25 });
  assert.strictEqual(p.pronto, true);
  assert.deepStrictEqual([...p.arquivos.map(a => a.nome)],
    ['25m_linhas.shp', '25m_linhas.shx', '25m_linhas.dbf', '25m_linhas.prj']);
  const falta = ctx.drAgruparArquivos([A('x15m.shp'), A('x15m.dbf'), A('x15m.prj')]);
  assert.match(ctx.drPlanoEnvio(falta, { [falta[0].chave]: 15 }).motivo, /\.shx/);
});

test('resumo diz as classes novas e junta camadas da mesma classe', () => {
  const g = ctx.drAgruparArquivos(['a15m', 'b25m', 'c25m'].flatMap(b => ['shp', 'shx', 'dbf', 'prj'].map(e => A(b + '.' + e))));
  const esc = Object.fromEntries(g.map(x => [x.chave, x.classe]));
  assert.strictEqual(ctx.drPlanoEnvio(g, esc).resumo,
    'Vai criar uma versão nova de 15 m, 25 m (2 camadas juntas). Classes que não aparecem aqui continuam como estão.');
});

test('cartões das classes: sempre três, âmbar com mais de 24 meses', () => {
  const hoje = new Date('2026-10-29T12:00:00Z');
  const c = ctx.drCartoesObst([{ classe_m: 25, versao: 2, enviado_em: '2026-09-30T12:00:00Z', n_feicoes: 6 },
    { classe_m: 50, versao: 1, enviado_em: '2023-11-10T12:00:00Z', n_feicoes: 22 }], hoje);
  assert.deepStrictEqual([...c.map(x => x.classe)], [15, 25, 50]);
  assert.strictEqual(c[0].texto, 'sem cadastro');
  assert.strictEqual(c[1].texto, 'v2 · 30/09/2026 · 6 feições');
  assert.strictEqual(c[1].velho, false);
  assert.strictEqual(c[2].velho, true);
  assert.match(c[2].texto, /mais de 24 meses/);
});

test('envio de obstáculos parado há mais de 2 h conta como travado e libera novo envio', () => {
  const agora = new Date('2026-11-02T12:00:00Z');
  const env = (status, enviado_em) => ({ tipo: 'obstaculos', status, enviado_em });
  assert.strictEqual(ctx.drEnvioTravado(env('fila', '2026-11-02T09:30:00Z'), agora), true);
  assert.strictEqual(ctx.drEnvioTravado(env('processando', '2026-11-02T09:30:00Z'), agora), true);
  assert.strictEqual(ctx.drEnvioTravado(env('fila', '2026-11-02T10:30:00Z'), agora), false);
  assert.strictEqual(ctx.drEnvioTravado(env('ok', '2026-11-01T09:30:00Z'), agora), false);
  assert.strictEqual(ctx.drEnvioTravado(env('fila', undefined), agora), false);   // sem data: não dá para dizer
  assert.strictEqual(ctx.drEnvioTravado(null, agora), false);
  const obst = [{ classe_m: 15, enviado_em: '2026-09-30T12:00:00' }];
  assert.deepStrictEqual({ ...ctx.drChipObstaculos(obst, [env('fila', '2026-11-02T09:30:00Z')], agora) },
    { texto: 'envio parado', tom: 'velho' });
  assert.strictEqual(ctx.drChipObstaculos(obst, [env('fila', '2026-11-02T11:30:00Z')], agora).tom, 'proc');
});

test('resposta do Supabase com erro lança em vez de virar lista vazia', () => {
  const ok = { data: [1], error: null };
  assert.strictEqual(ctx.drSemErro(ok), ok);
  assert.throws(() => ctx.drSemErro({ data: null, error: { message: 'JWT expired' } }), /JWT expired/);
  assert.throws(() => ctx.drSemErro({ data: null, error: {} }), /Falha ao ler o banco/);
});

test('talhões fora da Base: lista só os que vêm marcados para sair', () => {
  const geo = { features: [
    { properties: { camada: 'talhao', talhao: 2, status: 'com_projeto' } },
    { properties: { camada: 'talhao', talhao: 8, status: 'fora_da_base' } },
    { properties: { camada: 'talhao', talhao: 3, status: 'sem_projeto' } },
    { properties: { camada: 'normal' } }] };
  assert.deepStrictEqual([...ctx.drForaDaBase(geo)], [8]);
  assert.deepStrictEqual([...ctx.drForaDaBase(null)], []);
});

test('clique em área sobreposta: cada ferramenta pula o talhão que ela não aceita', () => {
  const fora = { properties: { talhao: 8, status: 'fora_da_base' } };
  const novo = { properties: { talhao: 803, status: 'sem_projeto' } };
  assert.strictEqual(ctx.drTalhaoDoClique([fora, novo], false).talhao, 803);
  assert.strictEqual(ctx.drTalhaoDoClique([novo, fora], true).talhao, 8);
  assert.strictEqual(ctx.drTalhaoDoClique([fora], false).talhao, 8);
  assert.strictEqual(ctx.drTalhaoDoClique([novo], true).talhao, 803);
});

test('marca fora da Base uma vez por montagem, só no estado montando', () => {
  const geo = { features: [{ properties: { camada: 'talhao', talhao: 8, status: 'fora_da_base' } }] };
  const rem = new Set();
  assert.strictEqual(ctx.drMarcarForaDaBase(geo, 'previa', rem, false), false);   // marca quando a prévia sair
  assert.strictEqual(ctx.drMarcarForaDaBase(geo, 'consulta', rem, false), false);
  assert.strictEqual(ctx.drMarcarForaDaBase(geo, 'catacao', rem, false), false);
  assert.deepStrictEqual([...rem], []);
  assert.strictEqual(ctx.drMarcarForaDaBase(geo, 'montando', rem, false), true);
  assert.deepStrictEqual([...rem], [8]);
  rem.delete(8);                                                                  // analista desmarcou
  assert.strictEqual(ctx.drMarcarForaDaBase(geo, 'montando', rem, true), true);
  assert.deepStrictEqual([...rem], []);
});

test('janela da prévia diz o que sai do projeto', () => {
  assert.match(ctx.drSaiHtml({ escopo: { remover: [8] } }), /Sai do projeto<\/h3>Talhão 8</);
  assert.match(ctx.drSaiHtml({ escopo: { remover: [1, 2] } }), /Talhões 1, 2</);
  assert.strictEqual(ctx.drSaiHtml({ escopo: { remover: [] } }), '');
  assert.strictEqual(ctx.drSaiHtml({}), '');
});

test('Encerrar projeto só para quem edita, com projeto vigente e nenhum talhão na Base', () => {
  const fora = { properties: { camada: 'talhao', talhao: 1, status: 'fora_da_base' } };
  const base = { properties: { camada: 'talhao', talhao: 2, status: 'com_projeto' } };
  assert.strictEqual(ctx.drPodeEncerrar({ normal: { revisao: 0 }, features: [fora] }, true), true);
  assert.strictEqual(ctx.drPodeEncerrar({ catacao: { revisao: 0 }, features: [] }, true), true);
  assert.strictEqual(ctx.drPodeEncerrar({ normal: { revisao: 0 }, features: [fora] }, false), false);
  assert.strictEqual(ctx.drPodeEncerrar({ normal: { revisao: 0 }, features: [fora, base] }, true), false);
  assert.strictEqual(ctx.drPodeEncerrar({ normal: null, catacao: null, features: [] }, true), false);
});

test('na conferência o mapa pinta a prévia e deixa a vigente só como contorno', () => {
  const vig = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [] }, properties: { camada: 'catacao' } };
  const tal = { type: 'Feature', geometry: null, properties: { camada: 'talhao', talhao: 1 } };
  const geo = { features: [tal, vig] };
  const prev = { type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: [] }, properties: {} };
  // prévia carregada: preenchimento = prévia, contorno = vigente
  let c = ctx.drCamadasAplicacao(geo, 'catacao', 'previa', { gerId: 7, feature: prev }, 7);
  assert.strictEqual(JSON.stringify(c.apl.features), JSON.stringify([prev]));
  assert.strictEqual(JSON.stringify(c.vig.features), JSON.stringify([vig]));
  // fora da conferência, ou prévia de outra geração: mapa como sempre
  for (const [est, previa] of [['consulta', { gerId: 7, feature: prev }], ['previa', { gerId: 6, feature: prev }], ['previa', null]]) {
    c = ctx.drCamadasAplicacao(geo, 'catacao', est, previa, 7);
    assert.strictEqual(JSON.stringify(c.apl.features), JSON.stringify([vig]));
    assert.strictEqual(JSON.stringify(c.vig.features), JSON.stringify([]));
  }
  // prévia vazia (geração sem área) não apaga a vigente do contorno
  c = ctx.drCamadasAplicacao(geo, 'catacao', 'previa', { gerId: 7, feature: null }, 7);
  assert.strictEqual(JSON.stringify(c.apl.features), JSON.stringify([]));
  assert.strictEqual(JSON.stringify(c.vig.features), JSON.stringify([vig]));
});

// ── Catação em um passo: regras da tela ──
const AGORA = new Date('2026-12-10T15:00:00Z');
const minAtras = m => new Date(AGORA - m * 6e4).toISOString();
const envC = (status, min, extra = {}) => ({ tipo: 'infestacao', status, enviado_em: minAtras(min), ...extra });

test('último envio com solicitação ignora envio de outra solicitação e de outro tipo', () => {
  const envios = [
    { id: 4, tipo: 'obstaculos', status: 'ok', solicitacao_id: 7 },
    { id: 3, tipo: 'infestacao', status: 'ok', solicitacao_id: 8 },
    { id: 2, tipo: 'infestacao', status: 'erro', solicitacao_id: 7 },
  ];
  assert.strictEqual(ctx.drUltimoEnvio(envios, 'infestacao', 7).id, 2);
  assert.strictEqual(ctx.drUltimoEnvio(envios, 'infestacao', 8).id, 3);
  assert.strictEqual(ctx.drUltimoEnvio(envios, 'infestacao').id, 3);           // sem solId: como antes
  assert.strictEqual(ctx.drUltimoEnvio(envios, 'infestacao', null), null);     // sem solicitação aberta: nada
  assert.strictEqual(ctx.drUltimoEnvio(envios, 'infestacao', 99), null);
});

test('envio pendente: fila/processando recente; travado, ok e erro não contam', () => {
  assert.strictEqual(ctx.drEnvioPendente(envC('fila', 5), AGORA), true);
  assert.strictEqual(ctx.drEnvioPendente(envC('processando', 5), AGORA), true);
  assert.strictEqual(ctx.drEnvioPendente(envC('fila', 180), AGORA), false);
  assert.strictEqual(ctx.drEnvioPendente(envC('ok', 5), AGORA), false);
  assert.strictEqual(ctx.drEnvioPendente(envC('erro', 5), AGORA), false);
  assert.strictEqual(ctx.drEnvioPendente(null, AGORA), false);
});

test('estado do painel com envio de infestação: lendo, publicando, previa, montando', () => {
  const sol = { status: 'solicitado' };
  const E = (doc, ger, env) => ctx.drEstadoPainel({ doc, sol, ger, edita: true, env, agora: AGORA });
  assert.strictEqual(E('catacao', { status: 'pronta' }, envC('fila', 5)), 'lendo');
  assert.strictEqual(E('catacao', { status: 'erro' }, envC('processando', 5)), 'lendo');
  assert.strictEqual(E('catacao', null, envC('fila', 5)), 'lendo');
  assert.strictEqual(E('catacao', { status: 'pronta', publicar_pedido_em: 'x' }, envC('fila', 5)), 'publicando');
  assert.strictEqual(E('catacao', { status: 'pronta' }, envC('erro', 5)), 'previa');
  assert.strictEqual(E('catacao', { status: 'pronta' }, envC('fila', 180)), 'previa');   // travado não segura
  assert.strictEqual(E('catacao', { status: 'pronta' }, undefined), 'previa');
  assert.strictEqual(E('normal', null, envC('fila', 5)), 'montando');
  assert.strictEqual(ctx.drEstadoPainel({ doc: 'catacao', sol, ger: null, edita: false, env: envC('fila', 5), agora: AGORA }), 'consulta');
});

test('passos da catação: lendo, gerando, pronta', () => {
  const p = ctx.drPassosCatacao({ env: envC('fila', 5), ger: null, agora: AGORA });
  assert.strictEqual(p.atual, 1);
  assert.strictEqual(JSON.stringify([...p.titulos]), JSON.stringify(['Lendo os arquivos', 'Gerando a prévia', 'Pronta para conferir']));
  assert.strictEqual(ctx.drPassosCatacao({ env: envC('ok', 5), ger: { status: 'fila' }, agora: AGORA }).atual, 2);
  assert.strictEqual(ctx.drPassosCatacao({ env: envC('ok', 5), ger: { status: 'processando' }, agora: AGORA }).atual, 2);
  assert.strictEqual(ctx.drPassosCatacao({ env: envC('ok', 5), ger: { status: 'pronta' }, agora: AGORA }).atual, 3);
  assert.strictEqual(ctx.drPassosCatacao({ env: envC('fila', 5), ger: { status: 'pronta' }, agora: AGORA }).atual, 1);   // leitura vale primeiro
});

test('geração manual some enquanto há envio pendente', () => {
  const sol = { status: 'solicitado' };
  assert.strictEqual(ctx.drPodeGerarManual(sol, null, AGORA), true);
  assert.strictEqual(ctx.drPodeGerarManual(sol, envC('ok', 5), AGORA), true);
  assert.strictEqual(ctx.drPodeGerarManual(sol, envC('fila', 5), AGORA), false);
  assert.strictEqual(ctx.drPodeGerarManual(sol, envC('fila', 180), AGORA), true);
  assert.strictEqual(ctx.drPodeGerarManual({ status: 'aguardando_infestacao' }, null, AGORA), false);
});

test('agente parado: só depois de 10 min sem sinal', () => {
  assert.strictEqual(ctx.drAgenteParado('', AGORA), null);
  assert.strictEqual(ctx.drAgenteParado(null, AGORA), null);
  assert.strictEqual(ctx.drAgenteParado('lixo', AGORA), null);
  assert.strictEqual(ctx.drAgenteParado(minAtras(5), AGORA), null);
  assert.match(ctx.drAgenteParado(minAtras(25), AGORA), /^\d{2}:\d{2}$/);
});

test('confirmação ao substituir a prévia', () => {
  const pronta = ctx.drConfirmacaoSubstituir({ status: 'pronta' }, 4);
  assert.strictEqual(pronta, 'Existe uma prévia esperando conferência (Rev4). Ela será descartada quando os arquivos novos forem lidos. Se os arquivos derem erro, ela continua.');
  const gerando = ctx.drConfirmacaoSubstituir({ status: 'fila' }, 4);
  assert.strictEqual(gerando, 'Existe uma prévia sendo gerada (Rev4). Ela será descartada quando os arquivos novos forem lidos. Se os arquivos derem erro, ela continua.');
  assert.match(ctx.drConfirmacaoSubstituir({ status: 'processando' }, 2), /sendo gerada/);
  assert.strictEqual(ctx.drConfirmacaoSubstituir(null, 4), null);
  assert.strictEqual(ctx.drConfirmacaoSubstituir({ status: 'erro' }, 4), null);
  assert.strictEqual(ctx.drConfirmacaoSubstituir({ status: 'pronta', publicar_pedido_em: 'x' }, 4), null);
});

test('origem da prévia: arquivos, envio, manchas e o que ela substituiu', () => {
  const inf = { arquivo_origem: 'inf.zip', enviado_em: '2026-12-10T12:00:00Z', n_feicoes: 12 };
  const sem = ctx.drOrigemPrevia(inf, null).map(l => [...l]);
  assert.strictEqual(sem.length, 3);
  assert.strictEqual(JSON.stringify(sem.map(l => l[0])), JSON.stringify(['Arquivos', 'Enviado em', 'Manchas']));
  assert.strictEqual(sem[0][1], 'inf.zip');
  assert.strictEqual(sem[2][1], '12');
  const com = ctx.drOrigemPrevia(inf, { concluido_em: '2026-12-09T12:00:00Z' }).map(l => [...l]);
  assert.strictEqual(com.length, 4);
  assert.strictEqual(com[3][0], 'Substituiu');
  assert.ok(com[3][1].startsWith('a prévia de '));
});

// ── Catação em um passo: painéis e envio ──
// DR e DRP são const de topo (não aparecem em ctx): pega o objeto vivo e monta o estado que drAtual() lê.
const DRV = vm.runInContext('DR', ctx);
const minReal = m => new Date(Date.now() - m * 6e4).toISOString();
function montarDR({ doc = 'catacao', sols = [], ger = [], envios = [], agente = '', origem = null, revCatacao = 3 } = {}) {
  DRV.cod = 10372;
  DRV.doc = doc;
  DRV.geo = { features: [], normal: { revisao: 2, area_ha: 100 }, catacao: { revisao: revCatacao, area_ha: 12 }, cobertura_pct: 80 };
  DRV.info = { faz: { nome: 'Faz. Teste' }, sols, ger, envios, obst: [], revs: [], agente, origem };
  DRV.painel = { solicitacoes: [] };
  ctx.podeEditar = () => true;
  ctx.fmtNum = n => String(n);
  return DRV;
}
const solCat = { id: 2, tipo: 'catacao', status: 'solicitado', criado_em: minReal(60) };
const envInf = (status, min, extra = {}) => ({ id: 5, tipo: 'infestacao', solicitacao_id: 2, status, enviado_em: minReal(min), arquivos: ['10372/1/a.shp'], ...extra });

test('painel da catação sem solicitação: texto fixo e área de soltar, sem Abrir Catação', () => {
  montarDR();
  const p = ctx.drPainel_catacao();
  assert.ok(p.corpo.includes('Um levantamento novo substitui a Catação inteira.'));
  assert.ok(p.corpo.includes('dr-solta'));
  assert.ok(!p.corpo.includes('Abrir Catação'));
  assert.ok(!p.rodape.includes('Gerar prévia'));    // nada para gerar sem envio
  assert.strictEqual(typeof ctx.drAbrirCatacao, 'undefined');
});

test('painel da catação: envio ok com motivo e sem geração mostra o motivo e o botão manual', () => {
  const motivo = 'Arquivos lidos, mas a prévia não foi pedida: Existe publicação em andamento';
  montarDR({ sols: [solCat], envios: [envInf('ok', 30, { erro: motivo })] });
  const p = ctx.drPainel_catacao();
  assert.ok(p.corpo.includes(motivo));
  assert.ok(p.rodape.includes('Gerar prévia'));
  assert.ok(!/disabled/.test(p.rodape));
  assert.ok(p.corpo.includes('dr-solta'));
});

test('painel da catação: envio com erro aparece acima da área de soltar', () => {
  montarDR({ sols: [solCat], envios: [envInf('erro', 30, { erro: 'Arquivo sem .prj' })] });
  const p = ctx.drPainel_catacao();
  assert.ok(p.corpo.indexOf('Arquivo sem .prj') > -1);
  assert.ok(p.corpo.indexOf('Arquivo sem .prj') < p.corpo.indexOf('dr-solta'));
});

test('painel lendo: três passos e aviso de agente parado', () => {
  montarDR({ sols: [solCat], envios: [envInf('fila', 5)], agente: minReal(30) });
  const p = ctx.drPainel_lendo();
  for (const t of ['Lendo os arquivos', 'Gerando a prévia', 'Pronta para conferir']) assert.ok(p.corpo.includes(t), t);
  assert.ok(p.corpo.includes('O agente está parado desde'));
  assert.ok(p.corpo.includes('O pedido fica na fila até ele voltar.'));
  assert.strictEqual(p.rodape, '');
  montarDR({ sols: [solCat], envios: [envInf('fila', 5)], agente: minReal(2) });
  assert.ok(!ctx.drPainel_lendo().corpo.includes('O agente está parado'));
  montarDR({ sols: [solCat], envios: [envInf('fila', 5)], agente: '' });
  assert.ok(!ctx.drPainel_lendo().corpo.includes('O agente está parado'));
});

test('painel lendo com prévia pronta: avisa que ela continua e deixa abri-la', () => {
  montarDR({ sols: [solCat], envios: [envInf('processando', 5)], ger: [{ id: 9, solicitacao_id: 2, status: 'pronta' }] });
  const p = ctx.drPainel_lendo();
  assert.ok(p.corpo.includes('drPrevAbrir()'));
  assert.ok(p.corpo.includes('Rev4'));
  montarDR({ sols: [solCat], envios: [envInf('processando', 5)] });
  assert.ok(!ctx.drPainel_lendo().corpo.includes('drPrevAbrir'));
});

test('painel gerando da catação usa os três passos da catação', () => {
  montarDR({ sols: [solCat], envios: [envInf('ok', 30)], ger: [{ id: 9, solicitacao_id: 2, status: 'processando', pedido_em: minReal(2) }], agente: minReal(40) });
  const p = ctx.drPainel_gerando();
  assert.ok(p.corpo.includes('Lendo os arquivos'));
  assert.ok(p.corpo.includes('Pronta para conferir'));
  assert.ok(p.corpo.includes('O agente está parado desde'));
  // Normal não muda
  montarDR({ doc: 'normal', sols: [{ id: 1, tipo: 'normal', status: 'em_elaboracao' }], ger: [{ id: 8, solicitacao_id: 1, status: 'fila', pedido_em: minReal(1) }] });
  const n = ctx.drPainel_gerando();
  assert.ok(n.corpo.includes('Pedido recebido'));
  assert.ok(!n.corpo.includes('Lendo os arquivos'));
});

test('painel da prévia da catação: origem, substituída, enviar novo levantamento e Publicar travado com leitura pendente', () => {
  const origem = { inf: { arquivo_origem: 'inf.zip', enviado_em: '2026-12-10T12:00:00Z', n_feicoes: 12 }, substituida: { concluido_em: '2026-12-09T12:00:00Z' } };
  const ger = { id: 9, solicitacao_id: 2, status: 'pronta', alertas: [], resumo: { aplicacao_ha: 20 } };
  montarDR({ sols: [solCat], ger: [ger], envios: [envInf('ok', 30)], origem });
  const p = ctx.drPainel_previa();
  assert.ok(p.corpo.includes('Manchas'));
  assert.ok(p.corpo.includes('Substituiu'));
  assert.ok(p.corpo.includes('inf.zip'));
  assert.ok(p.corpo.includes('Enviar novo levantamento'));
  assert.ok(p.corpo.includes("drEnviar('infestacao')"));
  assert.ok(/drPublicar\(9\)/.test(p.rodape) && !/class="dr-btn"[^>]*disabled/.test(p.rodape));
  montarDR({ sols: [solCat], ger: [ger], envios: [envInf('fila', 5)], origem });
  assert.ok(/class="dr-btn"[^>]*disabled/.test(ctx.drPainel_previa().rodape));
  montarDR({ sols: [solCat], ger: [ger], envios: [], origem: { inf: { ...origem.inf, n_feicoes: undefined }, substituida: null } });
  const q = ctx.drPainel_previa().corpo;
  assert.ok(!q.includes('undefined') && !q.includes('Substituiu'));
  // Normal não ganha origem nem envio de levantamento
  montarDR({ doc: 'normal', sols: [{ id: 1, tipo: 'normal', status: 'em_elaboracao' }], ger: [{ id: 8, solicitacao_id: 1, status: 'pronta', alertas: [] }], origem });
  const n = ctx.drPainel_previa().corpo;
  assert.ok(!n.includes('Manchas') && !n.includes('Enviar novo levantamento'));
});

test('painel da prévia da catação: envio travado há mais de 2 h não bloqueia o Publicar', () => {
  const ger = { id: 9, solicitacao_id: 2, status: 'pronta', alertas: [], resumo: { aplicacao_ha: 20 } };
  montarDR({ sols: [solCat], ger: [ger], envios: [envInf('fila', 180)] });
  const r = ctx.drPainel_previa().rodape;
  assert.ok(/drPublicar\(9\)/.test(r) && !/class="dr-btn"[^>]*disabled/.test(r));
});

test('painel de consulta conhece o estado lendo', () => {
  montarDR({ sols: [solCat], envios: [envInf('fila', 5)] });
  assert.ok(ctx.drPainel_consulta().corpo.includes('Lendo os arquivos'));
});

// Envio em um passo: confirmação, solicitação sob demanda e p_gerar.
function prepararEnvio({ sols = [solCat], ger = [], confirma = true } = {}) {
  montarDR({ sols, ger });
  const chamadas = [], confirmacoes = [], erros = [];
  const fimOcupado = async () => {};
  ctx.document = { createElement: () => ({}), getElementById: () => null };
  ctx.Mo = { ocupado: () => fimOcupado, progresso: () => ({ atualizar() {}, processando() {}, fim() {} }) };
  ctx.confirmar = async (t, o) => { confirmacoes.push([t, o]); return confirma; };
  ctx.drSubirComProgresso = async () => {};
  ctx.drRpc = async (n, a) => { chamadas.push([n, a]); return n === 'drone_solicitar' ? 77 : 5; };
  ctx.drCarregarFazenda = async () => {};
  ctx.drCarregarPainel = () => {};
  ctx.drErro = e => erros.push(String(e.message || e));
  return { chamadas, confirmacoes, erros };
}
const arq = n => ({ name: n, size: 10 });

test('enviar infestação com solicitação aberta registra com p_gerar true', async () => {
  const r = prepararEnvio();
  await ctx.drEnviarArquivos('infestacao', [arq('a.zip')], null, null);
  assert.strictEqual(r.confirmacoes.length, 0);
  assert.strictEqual(r.chamadas.length, 1);
  assert.strictEqual(r.chamadas[0][0], 'drone_registrar_envio');
  assert.strictEqual(r.chamadas[0][1].p_gerar, true);
  assert.strictEqual(r.chamadas[0][1].p_solicitacao_id, 2);
});

test('enviar infestação sem solicitação abre a Catação sozinho', async () => {
  const r = prepararEnvio({ sols: [] });
  await ctx.drEnviarArquivos('infestacao', [arq('a.zip')], null, null);
  assert.strictEqual(r.chamadas[0][0], 'drone_solicitar');
  assert.strictEqual(r.chamadas[0][1].p_tipo, 'catacao');
  assert.strictEqual(r.chamadas[1][0], 'drone_registrar_envio');
  assert.strictEqual(r.chamadas[1][1].p_solicitacao_id, 77);
  assert.strictEqual(r.chamadas[1][1].p_gerar, true);
});

test('enviar por cima de prévia pronta pede confirmação; negar não envia nada', async () => {
  const pronta = [{ id: 9, solicitacao_id: 2, status: 'pronta' }];
  let r = prepararEnvio({ ger: pronta, confirma: false });
  await ctx.drEnviarArquivos('infestacao', [arq('a.zip')], null, null);
  assert.strictEqual(r.confirmacoes.length, 1);
  assert.ok(r.confirmacoes[0][0].startsWith('Existe uma prévia esperando conferência (Rev4).'));
  assert.strictEqual(r.confirmacoes[0][1].titulo, 'Novo levantamento');
  assert.strictEqual(r.confirmacoes[0][1].ok, 'Enviar');
  assert.strictEqual(r.chamadas.length, 0);
  r = prepararEnvio({ ger: pronta, confirma: true });
  await ctx.drEnviarArquivos('infestacao', [arq('a.zip')], null, null);
  assert.strictEqual(r.chamadas.length, 1);
});

test('enviar infestação com publicação em andamento é recusado', async () => {
  const r = prepararEnvio({ ger: [{ id: 9, solicitacao_id: 2, status: 'pronta', publicar_pedido_em: 'x' }] });
  await ctx.drEnviarArquivos('infestacao', [arq('a.zip')], null, null);
  assert.strictEqual(r.chamadas.length, 0);
  assert.strictEqual(r.confirmacoes.length, 0);
  assert.strictEqual(r.erros.length, 1);
});

test('enviar obstáculo ou ajuste não leva p_gerar', async () => {
  const r = prepararEnvio();
  await ctx.drEnviarArquivos('ajuste', [arq('a.zip')], null, null);
  assert.strictEqual(r.chamadas[0][0], 'drone_registrar_envio');
  assert.ok(!('p_gerar' in r.chamadas[0][1]));
});

// ── Erro sem perder a montagem ──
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

const solNormal = { id: 1, tipo: 'normal', status: 'em_elaboracao', criado_em: minReal(60) };
const escopoErro = { incluir: [{ talhao: 3, fonte: 'sistema' }, { talhao: 10, fonte: 'shape', envio_id: 55 }], remover: [6] };
const gerErro = { id: 11, solicitacao_id: 1, status: 'erro', erro: 'O shape enviado não cobre os talhões 3, 10.', escopo: escopoErro };

test('painel de erro: Normal volta para a montagem; Catação reenvia os arquivos', () => {
  montarDR({ doc: 'normal', sols: [solNormal], ger: [gerErro] });
  const n = ctx.drPainel_erro(), tn = n.corpo + n.rodape;
  assert.match(tn, /Corrigir e gerar de novo/);
  assert.doesNotMatch(tn, /Descartar e montar de novo/);
  montarDR({ doc: 'catacao', sols: [solCat], ger: [{ ...gerErro, id: 12, solicitacao_id: 2, escopo: null }] });
  const c = ctx.drPainel_erro(), tc = c.corpo + c.rodape;
  assert.match(tc, /Enviar outros arquivos/);
  assert.match(tc, /Descartar/);
  assert.doesNotMatch(tc, /Corrigir e gerar de novo/);
});

function prepararCorrecao({ falha = false, escopo = escopoErro } = {}) {
  const D = montarDR({ doc: 'normal', sols: [solNormal], ger: [{ ...gerErro, escopo }] });
  const chamadas = [], erros = [], fases = [];
  ctx.window = {};
  ctx.document = { createElement: () => ({}), getElementById: () => null };
  ctx.Mo = { ocupado: () => async () => {} };
  ctx.drRpc = async (n, a) => { chamadas.push([n, a]); if (falha) throw new Error('sem rede'); return null; };
  ctx.drCarregarFazenda = async () => { fases.push('recarregou'); };
  ctx.drCarregarPainel = () => {};
  ctx.drPainelLateral = () => { fases.push('painel'); };
  ctx.drErro = e => erros.push(String(e.message || e));
  D.sel = new Map([[99, 'sistema']]); D.rem = new Set(); D.ajusteId = null; D.mapa = null;
  D.destaque = new Set(); D.notaCorrecao = null;
  return { D, chamadas, erros, fases };
}

test('corrigir erro: descarta, recarrega e devolve a seleção da tentativa com os talhões destacados', async () => {
  const r = prepararCorrecao();
  await ctx.drCorrigirErro();
  assert.strictEqual(JSON.stringify(r.chamadas), JSON.stringify([['drone_descartar', { p_geracao_id: 11 }]]));
  assert.deepStrictEqual([...r.D.sel].map(e => [...e]), [[3, 'sistema'], [10, 'shape']]);
  assert.deepStrictEqual([...r.D.rem], [6]);
  assert.strictEqual(r.D.ajusteId, 55);
  assert.deepStrictEqual([...r.D.destaque], [3, 10]);
  assert.strictEqual(r.D.notaCorrecao, 'Corrija os talhões marcados em vermelho e gere de novo: 3, 10.');
  assert.deepStrictEqual(r.fases, ['recarregou', 'painel']);
});

test('corrigir erro: se o descarte falhar, a seleção não muda e o erro aparece', async () => {
  const r = prepararCorrecao({ falha: true });
  await ctx.drCorrigirErro();
  assert.deepStrictEqual([...r.D.sel].map(e => [...e]), [[99, 'sistema']]);
  assert.strictEqual(r.D.notaCorrecao ?? null, null);
  assert.strictEqual(r.erros.length, 1);
  assert.deepStrictEqual(r.fases, []);
});

test('corrigir erro de geração antiga (sem escopo): não quebra e volta com a seleção vazia', async () => {
  const r = prepararCorrecao({ escopo: null });
  await ctx.drCorrigirErro();
  assert.strictEqual(r.erros.length, 0);
  assert.strictEqual(r.D.sel.size + r.D.rem.size, 0);
  assert.strictEqual(r.D.ajusteId, null);
  assert.deepStrictEqual([...r.D.destaque], [3, 10]);
});

for (const [onde, campo, valor] of [['no descarte', 'cod', 99999], ['na recarga', 'cod', 99999], ['no descarte', 'doc', 'catacao'], ['na recarga', 'doc', 'catacao']]) {
  test(`corrigir erro: se a fazenda ou o documento mudar ${onde} (${campo}), nada da tentativa antiga é aplicado`, async () => {
    const r = prepararCorrecao();
    const muda = () => { r.D[campo] = valor; r.D.sel = new Map(); r.D.rem = new Set(); r.D.ajusteId = null; r.D.notaCorrecao = null; r.D.destaque = new Set(); };
    if (onde === 'no descarte') ctx.drRpc = async () => { muda(); return null; };
    else ctx.drCarregarFazenda = async () => { muda(); };
    await ctx.drCorrigirErro();
    assert.strictEqual(r.D.sel.size + r.D.rem.size, 0);
    assert.strictEqual(r.D.ajusteId, null);
    assert.strictEqual(r.D.notaCorrecao, null);
    assert.strictEqual(r.D.destaque.size, 0);
    assert.deepStrictEqual(r.fases, []);
    r.D[campo] = campo === 'cod' ? 10372 : 'normal';
  });
}

// ── Publicar e alertas ──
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

const DRPV = vm.runInContext('DRP', ctx);
const alertasPrevia = [
  'Talhão 12: aplicável 1.20 ha de 8.00 ha (abaixo de 50%).',
  'Talhão 4: aplicável 0.10 ha de 2.00 ha infestados (abaixo de 50%; o resto caiu nos obstáculos).',
  'Nenhum obstáculo cadastrado na classe 50 m.',
];
const gerPronta = { id: 21, solicitacao_id: 1, status: 'pronta', alertas: alertasPrevia, resumo: { aplicacao_ha: 50, cobertura_pct: 90 } };

test('painel da prévia da Normal: motivo obrigatório trava o Publicar e os alertas ganham ação', () => {
  const D = montarDR({ doc: 'normal', sols: [solNormal], ger: [gerPronta] });
  D.info.revs = [{ documento: 'normal', numero: 1 }];
  for (const k of Object.keys(DRPV.motivo)) delete DRPV.motivo[k];
  const p = ctx.drPainel_previa(), t = p.corpo + p.rodape;
  assert.ok(t.includes('(obrigatório)'));
  assert.ok(t.includes('aria-required="true"'));
  assert.match(p.rodape, /id="dr-publicar"[^>]*disabled/);
  assert.ok(t.includes('Escreva o motivo para publicar'));
  assert.ok(t.includes('Ver no mapa') && t.includes('Atualizar obstáculos'));
  assert.ok(t.includes('Os alertas não impedem publicar.'));
  assert.strictEqual((t.match(/Ver no mapa/g) || []).length, 2);
  assert.strictEqual((t.match(/Atualizar obstáculos/g) || []).length, 1);   // o alerta do talhão 4 fala de obstáculos, mas a ação é o mapa
  assert.ok(p.corpo.includes('drDestacarTalhoes([12]'));
  DRPV.motivo[21] = 'Ajuste';
  const q = ctx.drPainel_previa(), tq = q.corpo + q.rodape;
  assert.ok(!tq.includes('Escreva o motivo para publicar'));
  assert.ok(!/id="dr-publicar"[^>]*disabled/.test(q.rodape));
  assert.ok(tq.includes('value="Ajuste"'));
  delete DRPV.motivo[21];
});

test('painel da prévia: Normal sem revisão Normal e Catação não pedem motivo', () => {
  const D = montarDR({ doc: 'normal', sols: [solNormal], ger: [gerPronta] });
  D.info.revs = [{ documento: 'catacao', numero: 1 }];
  const n = ctx.drPainel_previa(), tn = n.corpo + n.rodape;
  assert.ok(!tn.includes('(obrigatório)') && !tn.includes('aria-required'));
  assert.ok(!/id="dr-publicar"[^>]*disabled/.test(n.rodape));
  assert.ok(n.rodape.includes('Publicar no portal'));
  const c = montarDR({ sols: [solCat], ger: [{ ...gerPronta, solicitacao_id: 2, alertas: [] }], envios: [envInf('fila', 5)] });
  c.info.revs = [{ documento: 'catacao', numero: 3 }];
  const tc = ctx.drPainel_previa();
  assert.ok(!tc.corpo.includes('(obrigatório)'));
  assert.match(tc.rodape, /id="dr-publicar"[^>]*disabled/);          // leitura pendente continua travando
  assert.ok(tc.rodape.includes('Espere a leitura dos arquivos'));
});

test('alerta sem ação não ganha botão', () => {
  const D = montarDR({ doc: 'normal', sols: [solNormal], ger: [{ ...gerPronta, alertas: ['Parte da infestação está fora dos talhões da fazenda e foi descartada.'] }] });
  D.info.revs = [];
  const p = ctx.drPainel_previa();
  assert.ok(!p.corpo.includes('Ver no mapa') && !p.corpo.includes('Atualizar obstáculos'));
  assert.ok(p.corpo.includes('Os alertas não impedem publicar.'));
});

test('drAtualizarPublicar mexe só no botão Publicar, sem redesenhar o painel', () => {
  const D = montarDR({ doc: 'normal', sols: [solNormal], ger: [gerPronta] });
  D.info.revs = [{ documento: 'normal', numero: 1 }];
  const btn = { disabled: false, innerHTML: '', textContent: '' };
  ctx.document = { getElementById: id => id === 'dr-publicar' ? btn : null };
  DRPV.motivo[21] = '   ';
  ctx.drAtualizarPublicar();
  assert.strictEqual(btn.disabled, true);
  assert.ok(btn.textContent.includes('Escreva o motivo para publicar'));
  DRPV.motivo[21] = 'Ajuste de talhão';
  ctx.drAtualizarPublicar();
  assert.strictEqual(btn.disabled, false);
  assert.ok(btn.innerHTML.includes('Publicar no portal'));
  delete DRPV.motivo[21];
  ctx.document = { createElement: () => ({}), getElementById: () => null };
});

function prepararPublicar({ confirma = true, falha = false } = {}) {
  const D = montarDR({ doc: 'normal', sols: [solNormal], ger: [gerPronta] });
  D.info.revs = [{ documento: 'normal', numero: 1 }];
  D.destaque = new Set([12]);
  const chamadas = [], confirmacoes = [], erros = [], fases = [];
  ctx.window = {};
  ctx.document = { createElement: () => ({}), getElementById: () => null };
  ctx.Mo = { ocupado: () => async () => {} };
  ctx.confirmar = async (t, o) => { confirmacoes.push(t); return confirma; };
  ctx.drRpc = async (n, a) => { chamadas.push([n, a]); if (falha) throw new Error('sem rede'); return null; };
  ctx.drCarregarFazenda = async () => { fases.push('recarregou'); };
  ctx.drCarregarPainel = () => {};
  ctx.drAtualizarSelecaoMapa = () => { fases.push('mapa:' + D.destaque.size); };
  ctx.drErro = e => erros.push(String(e.message || e));
  return { D, chamadas, confirmacoes, erros, fases };
}

test('Publicar bloqueado (motivo vazio) não confirma nem chama o banco', async () => {
  const r = prepararPublicar();
  for (const k of Object.keys(DRPV.motivo)) delete DRPV.motivo[k];
  await ctx.drPublicar(21);
  assert.strictEqual(r.confirmacoes.length, 0);
  assert.strictEqual(r.chamadas.length, 0);
  assert.strictEqual(r.D.destaque.size, 1);
});

test('Publicar com motivo: chama o banco e tira o destaque de "Ver no mapa"', async () => {
  const r = prepararPublicar();
  DRPV.motivo[21] = 'Ajuste';
  await ctx.drPublicar(21);
  assert.strictEqual(JSON.stringify(r.chamadas), JSON.stringify([['drone_publicar_pedido', { p_geracao_id: 21, p_motivo: 'Ajuste' }]]));
  assert.strictEqual(r.D.destaque.size, 0);
  assert.ok(r.fases.includes('mapa:0'));
  delete DRPV.motivo[21];
});

test('Publicar cancelado ou com falha mantém o destaque', async () => {
  DRPV.motivo[21] = 'Ajuste';
  let r = prepararPublicar({ confirma: false });
  await ctx.drPublicar(21);
  assert.strictEqual(r.chamadas.length, 0);
  assert.strictEqual(r.D.destaque.size, 1);
  r = prepararPublicar({ falha: true });
  await ctx.drPublicar(21);
  assert.strictEqual(r.erros.length, 1);
  assert.strictEqual(r.D.destaque.size, 1);
  delete DRPV.motivo[21];
});

test('Descartar tira o destaque depois que o banco responde; cancelar mantém', async () => {
  let r = prepararPublicar({ confirma: false });
  await ctx.drDescartar(21);
  assert.strictEqual(r.chamadas.length, 0);
  assert.strictEqual(r.D.destaque.size, 1);
  r = prepararPublicar();
  await ctx.drDescartar(21);
  assert.strictEqual(JSON.stringify(r.chamadas), JSON.stringify([['drone_descartar', { p_geracao_id: 21 }]]));
  assert.strictEqual(r.D.destaque.size, 0);
  assert.ok(r.fases.includes('mapa:0'));
  r = prepararPublicar({ falha: true });
  await ctx.drDescartar(21);
  assert.strictEqual(r.D.destaque.size, 1);
});

test('Publicar: se a fazenda mudar durante a espera, o destaque da outra fazenda não é apagado', async () => {
  const r = prepararPublicar();
  DRPV.motivo[21] = 'Ajuste';
  ctx.drRpc = async () => { r.D.cod = 99999; r.D.destaque = new Set([7]); return null; };
  await ctx.drPublicar(21);
  assert.deepStrictEqual([...r.D.destaque], [7]);
  r.D.cod = 10372;
  delete DRPV.motivo[21];
});

// ── esperas com tempo esperado ──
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
  assert.strictEqual(ctx.drInicioEspera('gerando', null), null);
});

test('passos em HTML: anteriores feitos, atual em curso', () => {
  const h = ctx.drPassosHtml(['a', 'b', 'c'], 2);
  assert.strictEqual(h.match(/class="feito"/g).length, 1);
  assert.strictEqual(h.match(/class="agora"/g).length, 1);
  assert.ok(h.includes('progress_activity') && h.includes('radio_button_unchecked'));
});

test('painel publicando: passos, tempo decorrido, tempo esperado, motivo e aviso do agente', () => {
  const ger = { id: 20, solicitacao_id: 1, status: 'pronta', pedido_em: minReal(30), publicar_pedido_em: minReal(1), publicacao_iniciada_em: null, publicar_motivo: 'Ajuste' };
  const D = montarDR({ doc: 'normal', sols: [solNormal], ger: [ger], agente: minReal(1) });
  D.duracao = { publicacao: 90 };
  const p = ctx.drPainel_publicando();
  for (const t of ['Subindo para o portal', 'id="dr-decorrido"', 'Costuma levar cerca de 2 min.', 'Ajuste', 'Esperando o agente pegar o pedido', 'Pode sair desta tela']) assert.ok(p.corpo.includes(t), t);
  assert.ok(!p.corpo.includes('O agente está parado'));
  D.info.agente = minReal(30);
  assert.ok(ctx.drPainel_publicando().corpo.includes('O agente está parado desde'));
  // já subindo: muda o topo; sem motivo e sem histórico, nada de linha de motivo nem de tempo esperado
  D.info.ger = [{ ...ger, publicacao_iniciada_em: minReal(0.5), publicar_motivo: null }];
  D.duracao = null;
  const q = ctx.drPainel_publicando();
  assert.ok(q.corpo.includes('O agente está enviando ao portal'));
  assert.ok(!q.corpo.includes('Motivo'));
  assert.ok(!q.corpo.includes('Costuma levar'));
  D.duracao = undefined;
});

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

// ── Rodada 1 da Tarefa 7: legenda por estado ──
function legenda(doc, est) {
  const tipo = doc;
  const D = montarDR({ doc, sols: [{ id: 7, tipo, status: 'solicitado', criado_em: minReal(60) }], ger: [{ id: 21, solicitacao_id: 7, status: 'pronta' }] });
  D.previa = { gerId: 21, feature: null };
  return ctx.drLegendaHtml(est);
}

test('legenda da Normal em publicando: só a vigente e "novo nesta prévia"', () => {
  const h = legenda('normal', 'publicando');
  assert.ok(h.includes('novo nesta prévia'));
  assert.ok(!h.includes('prévia Rev'));
  assert.ok(!h.includes('vigente (Rev'));      // o tracejado da vigente só existe na prévia
  assert.ok(h.includes('aplicação vigente'));
});

test('legenda da Catação em publicando: Catação vigente, sem "novo nesta prévia"', () => {
  const h = legenda('catacao', 'publicando');
  assert.ok(h.includes('Catação vigente (Rev3)'));
  assert.ok(!h.includes('novo nesta prévia'));
  assert.ok(!h.includes('prévia Rev'));
});

test('legenda da Normal em prévia continua igual', () => {
  const h = legenda('normal', 'previa');
  assert.ok(h.includes('prévia Rev3'));
  assert.ok(h.includes('vigente (Rev2)'));
  assert.ok(h.includes('novo nesta prévia'));
  assert.ok(h.includes('15 m') && h.includes('50 m'));
});

test('busca da gaveta com consulta acentuada acha com e sem acento', () => {
  const it = [{ cod_faz: 1, fazenda: 'Sao Jose' }, { cod_faz: 2, fazenda: 'São João' }, { cod_faz: 3, fazenda: 'Pedra' }];
  assert.deepStrictEqual([...ctx.driFiltrarAtencao(it, 'são')].map(x => x.cod_faz), [1, 2]);
});

test('resumo de pendências: dois conflitos e falta mais conflito juntos', () => {
  const g = (base, extra = {}) => ({ chave: base, base, falta: [], conflito: false, origens: [''], partes: {}, nomes: {}, ...extra });
  const c = base => g(base, { conflito: true, origens: ['a.zip', 'b.zip'] });
  assert.strictEqual(ctx.drResumoPendencias([c('rede'), c('arv')], { rede: 15, arv: 25 }), '2 camadas com nome repetido');
  assert.strictEqual(ctx.drResumoPendencias([g('poste', { falta: ['shx'] }), c('rede')], { poste: 15, rede: 25 }),
    'poste: falta .shx · rede: mesmo nome em a.zip e b.zip — renomeie um deles');
});

// ── Anúncios para leitor de tela ──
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
  assert.strictEqual(t('publicando', 'catacao'), 'Revisão publicada no portal.');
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

// drPainelLateral num contexto novo (testes antes deste trocam funções do ctx principal) e com um documento de mentira:
// o que importa é o que ele anuncia, e quando.
function painelComAnuncios() {
  const c = { document: {}, sb: {}, console, setInterval: () => 1, clearInterval: () => {} };
  vm.createContext(c);
  for (const f of ['drone-dados', 'drone-previa', 'drone-inicio', 'drone-fazenda', 'drone-obstaculos'])
    vm.runInContext(fs.readFileSync(__dirname + '/../../app/' + f + '.js', 'utf8'), c);
  c.esc = ctx.esc;
  const falas = [];
  const el = () => ({ innerHTML: '', scrollTop: 0, contains: () => false, insertAdjacentHTML() {}, querySelector: () => null });
  const els = { 'dr-side-corpo': el(), 'dr-side': el(), 'dr-side-cab': el(), 'dr-side-rodape': el() };
  c.document = { getElementById: id => els[id] || null };
  c.drMapaUi = () => {}; c.drMostrarPdf = () => {};
  c.drAnunciar = t => falas.push(t);
  c.podeEditar = () => true; c.fmtNum = n => String(n);
  const DR2 = vm.runInContext('DR', c);
  const monta = ({ doc = 'catacao', sols = [], ger = [], envios = [] }) => {
    DR2.cod = 10372; DR2.doc = doc;
    DR2.geo = { features: [], normal: { revisao: 2, area_ha: 100 }, catacao: { revisao: 3, area_ha: 12 }, cobertura_pct: 80 };
    DR2.info = { faz: { nome: 'Faz. Teste' }, sols, ger, envios, obst: [], revs: [], agente: '', origem: null };
    DR2.painel = { solicitacoes: [] };
  };
  return { c, DR2, falas, monta };
}

test('drPainelLateral anuncia só quando o estado muda, e a primeira leitura é muda', () => {
  const { c, DR2, falas, monta } = painelComAnuncios();
  monta({ sols: [solCat], envios: [envInf('ok', 30)], ger: [{ id: 9, solicitacao_id: 2, status: 'processando', pedido_em: minReal(2) }] });
  c.drPainelLateral();
  assert.deepStrictEqual([...falas], []);              // primeira leitura: nada
  assert.strictEqual(DR2.estAnuncio, 'gerando');
  c.drPainelLateral(); c.drPainelLateral();            // o relógio e os recarregamentos repetem o mesmo estado
  assert.deepStrictEqual([...falas], []);
  DR2.info.ger = [{ id: 9, solicitacao_id: 2, status: 'pronta' }];
  c.drPainelLateral();
  assert.deepStrictEqual([...falas], ['Prévia pronta para conferir.']);
  c.drPainelLateral();
  assert.strictEqual(falas.length, 1);                 // repetir não anuncia de novo
});

test('drPainelLateral: arquivo novo quebrado com prévia antiga na tela anuncia a falha', () => {
  const { c, DR2, falas, monta } = painelComAnuncios();
  monta({ sols: [solCat], envios: [envInf('processando', 1)], ger: [{ id: 9, solicitacao_id: 2, status: 'pronta' }] });
  c.drPainelLateral();
  assert.strictEqual(DR2.estAnuncio, 'lendo');
  DR2.info.envios = [envInf('erro', 1, { erro: 'Arquivo sem .prj' })];
  c.drPainelLateral();
  assert.strictEqual(DR2.estAnuncio, 'previa');
  assert.deepStrictEqual([...falas], ['Falha ao processar os arquivos.']);
});

test('trocar de fazenda ou de documento não anuncia transição falsa', async () => {
  const { c, DR2, falas, monta } = painelComAnuncios();
  c.drMarcarFora = () => {}; c.drRedesenhar = () => {}; c.drAtualizarSelecaoMapa = () => {};
  monta({ sols: [solCat], envios: [envInf('processando', 1)] });
  c.drPainelLateral();
  assert.strictEqual(DR2.estAnuncio, 'lendo');
  c.drTrocarDoc('normal');
  assert.strictEqual(DR2.estAnuncio, null);
  monta({ doc: 'normal', sols: [{ id: 3, tipo: 'normal', status: 'solicitado', criado_em: minReal(60) }], ger: [{ id: 10, solicitacao_id: 3, status: 'pronta' }] });
  c.drPainelLateral();                                 // outro documento já em 'previa': sem fala
  assert.deepStrictEqual([...falas], []);
  assert.strictEqual(DR2.estAnuncio, 'previa');
  // trocar de fazenda: drAbrirFazenda zera o estado antes de carregar
  c.droFechar = () => {}; c.drPollParar = () => {}; c.drMapaDescartar = () => {}; c.drCarregarFazenda = async () => {};
  c.Mo = { carregando() {}, pronto() {} };
  c.document = { getElementById: () => ({}) };
  await c.drAbrirFazenda(20000, 'normal');
  assert.strictEqual(DR2.estAnuncio, null);
  assert.deepStrictEqual([...falas], ['']);            // só a região viva sendo criada, sem frase
});

test('drAnunciar: região viva única, esvaziada e preenchida no quadro seguinte', () => {
  const corpo = { filhos: [], appendChild(n) { this.filhos.push(n); } };
  const salvo = { doc: ctx.document, raf: ctx.requestAnimationFrame };
  const filas = [];
  ctx.requestAnimationFrame = f => filas.push(f);
  ctx.document = {
    body: corpo,
    getElementById: id => corpo.filhos.find(n => n.id === id) || null,
    createElement: () => ({ id: '', className: '', textContent: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } }),
  };
  try {
    ctx.drAnunciar('');
    assert.strictEqual(corpo.filhos.length, 1);
    const n = corpo.filhos[0];
    assert.strictEqual(n.id, 'dr-anuncio');
    assert.strictEqual(n.className, 'dr-sr');
    assert.strictEqual(n.attrs.role, 'status');
    assert.strictEqual(n.attrs['aria-live'], 'polite');
    ctx.drAnunciar('Gerando a prévia.');
    assert.strictEqual(corpo.filhos.length, 1);          // reaproveita a região
    assert.strictEqual(n.textContent, '');               // esvazia primeiro
    filas.forEach(f => f());
    assert.strictEqual(n.textContent, 'Gerando a prévia.');
  } finally { ctx.document = salvo.doc; ctx.requestAnimationFrame = salvo.raf; }
});

test('anúncio do Início sem nome de fazenda não diz "undefined"', () => {
  assert.strictEqual(ctx.driTextoAnuncio('desenvolvimento', 'analisar', { geracao: { status: 'pronta' } }), 'Prévia pronta para conferir.');
  assert.strictEqual(ctx.driTextoAnuncio('desenvolvimento', 'analisar', { geracao: { status: 'erro' } }), 'Erro na geração.');
});

test('quem só lê também ouve os anúncios do painel da fazenda', () => {
  const { c, DR2, falas, monta } = painelComAnuncios();
  c.podeEditar = () => false;
  monta({ sols: [solCat], envios: [envInf('ok', 30)], ger: [{ id: 9, solicitacao_id: 2, status: 'processando', pedido_em: minReal(2) }] });
  c.drPainelLateral();
  assert.strictEqual(DR2.estAnuncio, 'gerando');       // o painel é 'consulta', o anúncio segue o processo
  DR2.info.ger = [{ id: 9, solicitacao_id: 2, status: 'pronta' }];
  c.drPainelLateral();
  assert.deepStrictEqual([...falas], ['Prévia pronta para conferir.']);
});

test('Início oculto (fazenda aberta) não anuncia cartões de outras fazendas', () => {
  const { c, DR2, falas } = painelComAnuncios();
  const sol = { fazenda: 'Pedra', geracao: { status: 'pronta' } };
  const novos = { solicitacoes: [], desenvolvimento: [], analisar: [{ id: '1', sol }] };
  const antes = new Map([['1', 'desenvolvimento']]);
  DR2.cod = 10372;
  c.driAnunciarMudancas(antes, novos);
  assert.deepStrictEqual([...falas], []);
  DR2.cod = null;
  c.driAnunciarMudancas(antes, novos);
  assert.deepStrictEqual([...falas], ['Prévia pronta para conferir: Pedra.']);
});

test('drAnunciar: anúncio mais novo cancela o quadro pendente do anterior', () => {
  const corpo = { filhos: [], appendChild(n) { this.filhos.push(n); } };
  const salvo = { doc: ctx.document, raf: ctx.requestAnimationFrame };
  const filas = [];
  ctx.requestAnimationFrame = f => filas.push(f);
  ctx.document = {
    body: corpo,
    getElementById: id => corpo.filhos.find(n => n.id === id) || null,
    createElement: () => ({ id: '', className: '', textContent: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } }),
  };
  try {
    ctx.drAnunciar('Gerando a prévia.');
    ctx.drAnunciar('');                                // trocar de tela limpa a região
    filas.forEach(f => f());
    assert.strictEqual(corpo.filhos[0].textContent, '');
  } finally { ctx.document = salvo.doc; ctx.requestAnimationFrame = salvo.raf; }
});

// ── Correções da revisão final ──
const gerComPedido = (extra = {}) => ({ id: 9, solicitacao_id: 2, status: 'pronta', alertas: [], resumo: { aplicacao_ha: 20 }, pedido_em: minReal(60), ...extra });

test('drErroEnvioVisivel: só envio de infestação falho (ou com aviso) mais novo que a geração mostrada', () => {
  const g = gerComPedido();
  const falha = envInf('erro', 5, { erro: 'Arquivo sem .prj' });
  const aviso = envInf('ok', 5, { erro: 'Arquivos lidos, mas a prévia não foi pedida: x' });
  assert.strictEqual(ctx.drErroEnvioVisivel(falha, g).erro, 'Arquivo sem .prj');
  assert.strictEqual(ctx.drErroEnvioVisivel(aviso, g).status, 'ok');
  assert.strictEqual(ctx.drErroEnvioVisivel(envInf('erro', 120, { erro: 'velho' }), g), null);   // a geração é mais nova
  assert.strictEqual(ctx.drErroEnvioVisivel(envInf('ok', 5), g), null);                          // ok sem aviso
  assert.strictEqual(ctx.drErroEnvioVisivel(envInf('fila', 5), g), null);
  assert.strictEqual(ctx.drErroEnvioVisivel(null, g), null);
});

test('painel da prévia da catação: arquivo novo com erro aparece acima e a prévia antiga continua', () => {
  montarDR({ sols: [solCat], ger: [gerComPedido()], envios: [envInf('erro', 5, { erro: 'Arquivo sem .prj' })] });
  const p = ctx.drPainel_previa();
  assert.ok(p.corpo.includes('<div class="dr-err">Arquivo sem .prj</div>'));
  assert.ok(p.corpo.indexOf('Arquivo sem .prj') < p.corpo.indexOf('dr-pdf'));
  assert.ok(p.corpo.includes('dr-pdf') && /drPublicar\(9\)/.test(p.rodape));
});

test('painel da prévia da catação: aviso do encadeamento (envio ok com motivo) aparece', () => {
  const motivo = 'Arquivos lidos, mas a prévia não foi pedida: Existe publicação em andamento';
  montarDR({ sols: [solCat], ger: [gerComPedido()], envios: [envInf('ok', 5, { erro: motivo })] });
  const p = ctx.drPainel_previa();
  assert.ok(p.corpo.includes('dr-nota aviso') && p.corpo.includes(motivo));
});

test('painel da prévia: erro de envio antigo ou de outro documento não aparece', () => {
  montarDR({ sols: [solCat], ger: [gerComPedido()], envios: [envInf('erro', 120, { erro: 'Arquivo velho' })] });
  assert.ok(!ctx.drPainel_previa().corpo.includes('Arquivo velho'));
  montarDR({ doc: 'normal', sols: [{ id: 1, tipo: 'normal', status: 'em_elaboracao' }], ger: [{ id: 8, solicitacao_id: 1, status: 'pronta', alertas: [], pedido_em: minReal(60) }],
    envios: [envInf('erro', 5, { erro: 'Arquivo sem .prj', solicitacao_id: 1 })] });
  assert.ok(!ctx.drPainel_previa().corpo.includes('Arquivo sem .prj'));
});

test('painel de erro da catação: o erro do arquivo novo vale mais que o da geração antiga', () => {
  const ger = { id: 9, solicitacao_id: 2, status: 'erro', erro: 'Falha da geração antiga', pedido_em: minReal(60) };
  montarDR({ sols: [solCat], ger: [ger], envios: [envInf('erro', 5, { erro: 'Arquivo sem .prj' })] });
  const p = ctx.drPainel_erro();
  assert.ok(p.corpo.includes('Arquivo sem .prj') && !p.corpo.includes('Falha da geração antiga'));
  montarDR({ sols: [solCat], ger: [ger], envios: [envInf('erro', 120, { erro: 'Arquivo sem .prj' })] });   // envio mais velho que a geração
  const q = ctx.drPainel_erro();
  assert.ok(q.corpo.includes('Falha da geração antiga') && !q.corpo.includes('Arquivo sem .prj'));
  montarDR({ doc: 'normal', sols: [{ id: 1, tipo: 'normal', status: 'em_elaboracao' }], ger: [{ ...ger, solicitacao_id: 1 }], envios: [envInf('erro', 5, { erro: 'Arquivo sem .prj', solicitacao_id: 1 })] });
  assert.ok(ctx.drPainel_erro().corpo.includes('Falha da geração antiga'));
});

test('painel da catação: envio travado há mais de 2 h diz que o envio parou', () => {
  montarDR({ sols: [solCat], envios: [envInf('fila', 180)] });
  const p = ctx.drPainel_catacao();
  assert.ok(p.corpo.includes('O envio dos arquivos parou'));
  assert.ok(p.corpo.includes('mais de 2 h'));
  assert.ok(p.corpo.indexOf('O envio dos arquivos parou') < p.corpo.indexOf('dr-solta'));
  assert.ok(p.corpo.includes('dr-solta'));
  montarDR({ sols: [solCat], envios: [envInf('fila', 5)] });
  assert.ok(!ctx.drPainel_catacao().corpo.includes('parou'));
  montarDR({ sols: [solCat], envios: [envInf('ok', 180)] });
  assert.ok(!ctx.drPainel_catacao().corpo.includes('parou'));
});

test('assinatura das etapas muda quando o envio de infestação passa a pendente', () => {
  const g = gerComPedido();
  const base = montarDR({ sols: [solCat], ger: [g], envios: [envInf('ok', 30)] });
  const antes = ctx.drAssinaturas(base.info, base.geo, 'catacao');
  const lendo = montarDR({ sols: [solCat], ger: [g], envios: [envInf('processando', 1)] });
  const depois = ctx.drAssinaturas(lendo.info, lendo.geo, 'catacao');
  assert.notStrictEqual(antes.etapas, depois.etapas);
  const igual = montarDR({ sols: [solCat], ger: [g], envios: [envInf('ok', 31)] });
  assert.strictEqual(antes.etapas, ctx.drAssinaturas(igual.info, igual.geo, 'catacao').etapas);   // o relógio não muda a parte
});

test('drPainelLateral: envio ok com só o aviso do encadeamento não anuncia falha nos arquivos', () => {
  const { c, DR2, falas, monta } = painelComAnuncios();
  monta({ sols: [solCat], envios: [envInf('processando', 1)], ger: [{ id: 9, solicitacao_id: 2, status: 'pronta' }] });
  c.drPainelLateral();
  assert.strictEqual(DR2.estAnuncio, 'lendo');
  DR2.info.envios = [envInf('ok', 1, { erro: 'Arquivos lidos, mas a prévia não foi pedida: Existe publicação em andamento' })];
  c.drPainelLateral();
  assert.strictEqual(DR2.estAnuncio, 'previa');
  assert.ok(!falas.includes('Falha ao processar os arquivos.'));
});

test('sem "agora": drEnvioPendente, drEnvioTravado e drAgenteParado usam a hora atual', () => {
  assert.strictEqual(ctx.drEnvioPendente(envInf('fila', 5)), true);
  assert.strictEqual(ctx.drEnvioPendente(envInf('fila', 180)), false);
  assert.strictEqual(ctx.drEnvioTravado(envInf('fila', 5)), false);
  assert.strictEqual(ctx.drEnvioTravado(envInf('fila', 180)), true);
  assert.strictEqual(ctx.drAgenteParado(minReal(5)), null);
  assert.match(ctx.drAgenteParado(minReal(30)), /^\d{2}:\d{2}$/);
});

// ── Shape de ajuste ainda na fila: o botão Gerar prévia espera ──
test('drBloqueioShape: só bloqueia quando há talhão de shape e o envio não está ok', () => {
  assert.strictEqual(ctx.drBloqueioShape([], null), null);
  assert.strictEqual(ctx.drBloqueioShape([], { status: 'fila' }), null);
  assert.strictEqual(ctx.drBloqueioShape([3], null), 'Envie o shape de ajuste para gerar a prévia.');
  assert.strictEqual(ctx.drBloqueioShape([3], undefined), 'Envie o shape de ajuste para gerar a prévia.');
  assert.strictEqual(ctx.drBloqueioShape([3], { status: 'erro' }), 'O shape de ajuste deu erro. Envie outro para gerar a prévia.');
  assert.strictEqual(ctx.drBloqueioShape([3], { status: 'ok' }), null);
  assert.strictEqual(ctx.drBloqueioShape([3], { status: 'fila' }), 'Aguardando a leitura do shape de ajuste…');
  assert.strictEqual(ctx.drBloqueioShape([3], { status: 'processando' }), 'Aguardando a leitura do shape de ajuste…');
});

function montarComShape(status, agente = '') {
  const D = montarDR({ doc: 'normal', sols: [solNormal], envios: [{ id: 55, tipo: 'ajuste', solicitacao_id: 1, status, enviado_em: minReal(5) }], agente });
  D.sel = new Map([[3, 'shape']]);
  D.rem = new Set();
  D.ajusteId = 55;
  return ctx.drPainel_montando();
}

test('painel de montagem: shape na fila desabilita Gerar prévia e explica no rodapé', () => {
  const p = montarComShape('fila');
  assert.match(p.rodape, /<button class="dr-btn" disabled /);
  assert.match(p.rodape, /<p class="dr-msg-l" role="status">Aguardando a leitura do shape de ajuste…<\/p>/);
});

test('painel de montagem: shape ok libera Gerar prévia e some o aviso', () => {
  const p = montarComShape('ok');
  assert.doesNotMatch(p.rodape, /disabled/);
  assert.doesNotMatch(p.rodape, /role="status"/);
});

test('painel de montagem: shape com erro mantém bloqueado; agente parado aparece no corpo', () => {
  const p = montarComShape('erro', minReal(40));
  assert.match(p.rodape, /disabled/);
  assert.match(p.rodape, /O shape de ajuste deu erro\. Envie outro para gerar a prévia\./);
  assert.match(p.corpo, /O agente está parado desde/);
});

test('painel de montagem sem shape: botão segue só o número de talhões', () => {
  const D = montarDR({ doc: 'normal', sols: [solNormal] });
  D.sel = new Map([[3, 'sistema']]); D.rem = new Set(); D.ajusteId = null;
  const p = ctx.drPainel_montando();
  assert.doesNotMatch(p.rodape, /disabled/);
  assert.doesNotMatch(p.rodape, /role="status"/);
});

// ── Normal em lote: regras puras de Todos, Fonte de todos e talhões não cobertos ──

const geoTeste = { features: [
  { properties: { camada: 'talhao', talhao: 1, status: 'sem_projeto', area_ha: 1 } },
  { properties: { camada: 'talhao', talhao: 2, status: 'com_projeto', area_ha: 2 } },
  { properties: { camada: 'talhao', talhao: 3, status: 'com_projeto', area_ha: 3 } },
  { properties: { camada: 'talhao', talhao: 9, status: 'fora_da_base', area_ha: 9 } },
  { properties: { camada: 'obstaculo' } }
]};

test('Todos: inclui a Base inteira, mantém a fonte, tira de Remover só o que entrou', () => {
  const sel = new Map([[2, 'shape']]);
  const rem = new Set([3, 9]);
  const selOrig = new Map(sel);
  const remOrig = new Set(rem);
  const r = ctx.drTodosTalhoes(geoTeste, sel, rem);
  assert.deepStrictEqual([...r.sel].map(e => [...e]).sort((a, b) => a[0] - b[0]), [[1, 'sistema'], [2, 'shape'], [3, 'sistema']]);
  assert.deepStrictEqual([...r.rem].sort((a, b) => a - b), [9]);
  assert.deepStrictEqual([...sel], [...selOrig]);
  assert.deepStrictEqual([...rem], [...remOrig]);
});

test('Fonte de todos: comum, misturada ou vazia', () => {
  assert.strictEqual(ctx.drFonteDeTodos(new Map([[1, 'shape'], [2, 'shape']])), 'shape');
  assert.strictEqual(ctx.drFonteDeTodos(new Map([[1, 'sistema'], [2, 'shape']])), null);
  assert.strictEqual(ctx.drFonteDeTodos(new Map()), null);
});

test('não cobertos: só com envio ok e lista', () => {
  const sel = new Map([[3, 'shape'], [2, 'shape'], [1, 'sistema']]);
  assert.deepStrictEqual([...ctx.drNaoCobertos(sel, null)], []);
  assert.deepStrictEqual([...ctx.drNaoCobertos(sel, { status: 'fila', talhoes_cobertos: [1] })], []);
  assert.deepStrictEqual([...ctx.drNaoCobertos(sel, { status: 'ok', talhoes_cobertos: null })], []);
  assert.deepStrictEqual([...ctx.drNaoCobertos(sel, { status: 'ok', talhoes_cobertos: [2] })], [3]);
  assert.deepStrictEqual([...ctx.drNaoCobertos(sel, { status: 'ok', talhoes_cobertos: [] })], [2, 3]);
});

test('não cobertos acompanham a seleção', () => {
  const sel = new Map([[3, 'sistema'], [2, 'shape']]);
  assert.deepStrictEqual([...ctx.drNaoCobertos(sel, { status: 'ok', talhoes_cobertos: [2] })], []);
});

test('resolver não cobertos: tirar manda o com projeto para Remover', () => {
  const props = new Map([[1, { status: 'sem_projeto' }], [2, { status: 'com_projeto' }]]);
  const sel = new Map([[1, 'shape'], [2, 'shape'], [3, 'shape']]);
  const rem = new Set([9]);
  const rTirar = ctx.drResolverNaoCobertos(sel, rem, [1, 2], props, 'tirar');
  assert.deepStrictEqual([...rTirar.sel].map(e => [...e]).sort((a, b) => a[0] - b[0]), [[3, 'shape']]);
  assert.deepStrictEqual([...rTirar.rem].sort((a, b) => a - b), [2, 9]);
  const rManter = ctx.drResolverNaoCobertos(sel, rem, [1, 2], props, 'manter');
  assert.deepStrictEqual([...rManter.sel].map(e => [...e]).sort((a, b) => a[0] - b[0]), [[3, 'shape']]);
  assert.deepStrictEqual([...rManter.rem].sort((a, b) => a - b), [9]);
  assert.deepStrictEqual([...sel].map(e => [...e]), [[1, 'shape'], [2, 'shape'], [3, 'shape']]);
  assert.deepStrictEqual([...rem], [9]);
});

test('drBloqueioShape: não cobertos travam só com o envio ok', () => {
  assert.strictEqual(ctx.drBloqueioShape([3], { status: 'ok' }, [3]), 'Resolva os talhões que o shape não cobre.');
  assert.strictEqual(ctx.drBloqueioShape([3], { status: 'fila' }, [3]), 'Aguardando a leitura do shape de ajuste…');
  assert.strictEqual(ctx.drBloqueioShape([3], { status: 'ok' }, []), null);
  assert.strictEqual(ctx.drBloqueioShape([3], { status: 'ok' }), null);
});

// ── drPainel_montando: Todos, Fonte de todos, aviso de não cobertos, destaque no mapa ──

function montarComNaoCobertos({ statusProj4 = 'com_projeto', talhoesCobertos = [3], agente = '' } = {}) {
  const D = montarDR({ doc: 'normal', sols: [solNormal], envios: [{ id: 55, tipo: 'ajuste', solicitacao_id: 1, status: 'ok', enviado_em: minReal(5), talhoes_cobertos: talhoesCobertos }], agente });
  D.geo.features = [
    { properties: { camada: 'talhao', talhao: 3, status: 'com_projeto', area_ha: 10 } },
    { properties: { camada: 'talhao', talhao: 4, status: statusProj4, area_ha: 10 } },
    { properties: { camada: 'obstaculo' } }
  ];
  D.sel = new Map([[3, 'shape'], [4, 'shape']]);
  D.rem = new Set();
  D.ajusteId = 55;
  return ctx.drPainel_montando();
}

test('painel: shape ok que não cobre um talhão avisa e trava', () => {
  DRV.destaque = new Set(); DRV.rem = new Set(); DRV.modoRemover = false;
  const p = montarComNaoCobertos({ statusProj4: 'com_projeto', talhoesCobertos: [3] });
  assert.ok(p.corpo.includes('O shape não cobre 1 talhão: 4.'), 'aviso de não cobertos');
  assert.ok(p.corpo.includes('Tirar do projeto'), 'botão Tirar do projeto');
  assert.ok(p.corpo.includes('Deixar como estão'), 'botão Deixar como estão');
  assert.match(p.rodape, /disabled/);
  assert.ok(p.rodape.includes('Resolva os talhões que o shape não cobre.'), 'bloqueio no rodapé');
});

test('painel: não coberto só sem projeto mostra um botão', () => {
  DRV.destaque = new Set(); DRV.rem = new Set(); DRV.modoRemover = false;
  const p = montarComNaoCobertos({ statusProj4: 'sem_projeto', talhoesCobertos: [3] });
  assert.ok(p.corpo.includes('Tirar da seleção'), 'botão Tirar da seleção');
  assert.ok(!p.corpo.includes('Deixar como estão'), 'sem botão Deixar como estão');
  assert.ok(!p.corpo.includes('Tirar do projeto'), 'sem botão Tirar do projeto');
});

test('painel: envio sem lista não avisa', () => {
  DRV.destaque = new Set(); DRV.rem = new Set(); DRV.modoRemover = false;
  const p = montarComNaoCobertos({ talhoesCobertos: null });
  assert.ok(!p.corpo.includes('não cobre'), 'sem aviso de não cobertos');
  assert.ok(!p.rodape.match(/disabled/), 'sem disabled no rodapé');
});

test('painel: Fonte de todos com 2 ou mais talhões', () => {
  DRV.destaque = new Set(); DRV.rem = new Set(); DRV.modoRemover = false;
  const D = montarDR({ doc: 'normal', sols: [solNormal] });
  D.sel = new Map([[3, 'sistema'], [4, 'sistema']]);
  D.ajusteId = null;
  D.geo.features = [
    { properties: { camada: 'talhao', talhao: 3, status: 'com_projeto', area_ha: 10 } },
    { properties: { camada: 'talhao', talhao: 4, status: 'com_projeto', area_ha: 10 } }
  ];
  let p = ctx.drPainel_montando();
  assert.ok(p.corpo.includes('Fonte de todos'), 'tem Fonte de todos');
  assert.match(p.corpo, /aria-pressed="true"[^>]*data-foco="todos-s"/, 'botão Sistema pressionado');
  D.sel = new Map([[3, 'sistema']]);
  p = ctx.drPainel_montando();
  assert.ok(!p.corpo.includes('Fonte de todos'), 'sem Fonte de todos com 1 talhão');
});

test('ferramentas: Todos depois de Sem projeto', () => {
  const h = ctx.drFerramentasHtml();
  assert.ok(h.includes("drFerramenta('todos')"), 'tem botão Todos');
  assert.ok(h.indexOf("drFerramenta('todos')") > h.indexOf("drFerramenta('semprojeto')"), 'Todos depois de Sem projeto');
  assert.ok(h.includes('done_all'), 'ícone done_all');
});

test('ferramenta Todos inclui a Base e volta ao modo Incluir', () => {
  const D = montarDR({ doc: 'normal', sols: [solNormal] });
  D.geo.features = [
    { properties: { camada: 'talhao', talhao: 3, status: 'com_projeto', area_ha: 10 } },
    { properties: { camada: 'talhao', talhao: 4, status: 'sem_projeto', area_ha: 10 } }
  ];
  DRV.mapa = null;
  DRV.modoRemover = true;
  DRV.sel = new Map();
  DRV.rem = new Set([3]);
  const painelOriginal = ctx.drPainelLateral;
  ctx.drPainelLateral = () => {};
  try {
    ctx.drFerramenta('todos');
    const selOrdenado = [...DRV.sel].sort((a, b) => a[0] - b[0]);
    assert.deepStrictEqual(selOrdenado.map(e => [...e]), [[3, 'sistema'], [4, 'sistema']]);
    assert.strictEqual(DRV.rem.size, 0);
    assert.strictEqual(DRV.modoRemover, false);
  } finally {
    ctx.drPainelLateral = painelOriginal;
  }
});

test('mapa: não cobertos ficam destacados', () => {
  DRV.destaque = new Set(); DRV.rem = new Set(); DRV.modoRemover = false;
  const D = montarDR({ doc: 'normal', sols: [solNormal], envios: [{ id: 55, tipo: 'ajuste', solicitacao_id: 1, status: 'ok', enviado_em: minReal(5), talhoes_cobertos: [3] }] });
  D.geo.features = [
    { properties: { camada: 'talhao', talhao: 3, status: 'com_projeto', area_ha: 10 } },
    { properties: { camada: 'talhao', talhao: 4, status: 'com_projeto', area_ha: 10 } }
  ];
  D.sel = new Map([[3, 'shape'], [4, 'shape']]);
  D.rem = new Set();
  D.ajusteId = 55;
  ctx.drAtualizarSelecaoMapa = drAtualizarSelecaoMapaOriginal;
  const reg = [];
  DRV.mapa = { getSource: () => ({}), setFeatureState: (a, b) => reg.push([a.id, b.destaque]) };
  ctx.drAtualizarSelecaoMapa();
  assert.ok(reg.some(([id, dest]) => id === 4 && dest === true), 'talhão 4 destacado');
  assert.ok(reg.some(([id, dest]) => id === 3 && dest === false), 'talhão 3 não destacado');
  DRV.mapa = null;
});

// Os cliques do painel: o seletor "Fonte de todos" e os botões do aviso de cobertura.
function comPainelMudo(fn) {
  const original = ctx.drPainelLateral;
  ctx.drPainelLateral = () => {};
  try { fn(); } finally { ctx.drPainelLateral = original; }
}

test('clique em Fonte de todos troca todas as linhas', () => {
  const D = montarDR({ doc: 'normal', sols: [solNormal] });
  D.mapa = null; D.sel = new Map([[3, 'sistema'], [4, 'shape']]); D.rem = new Set();
  comPainelMudo(() => ctx.drFonteTodos('shape'));
  assert.deepStrictEqual([...DRV.sel].map(e => [...e]), [[3, 'shape'], [4, 'shape']]);
});

test('clique em Tirar do projeto: com projeto vai para Remover, sem projeto sai da seleção', () => {
  const D = montarDR({ doc: 'normal', sols: [solNormal], envios: [{ id: 55, tipo: 'ajuste', solicitacao_id: 1, status: 'ok', enviado_em: minReal(5), talhoes_cobertos: [3] }] });
  D.geo.features = [
    { properties: { camada: 'talhao', talhao: 3, status: 'com_projeto', area_ha: 10 } },
    { properties: { camada: 'talhao', talhao: 4, status: 'com_projeto', area_ha: 10 } },
    { properties: { camada: 'talhao', talhao: 7, status: 'sem_projeto', area_ha: 10 } }
  ];
  D.mapa = null; D.ajusteId = 55; D.rem = new Set();
  D.sel = new Map([[3, 'shape'], [4, 'shape'], [7, 'shape']]);
  comPainelMudo(() => ctx.drResolverCobertura('tirar'));
  assert.deepStrictEqual([...DRV.sel].map(e => [...e]), [[3, 'shape']]);
  assert.deepStrictEqual([...DRV.rem], [4]);
  D.sel = new Map([[3, 'shape'], [4, 'shape']]); D.rem = new Set();
  comPainelMudo(() => ctx.drResolverCobertura('manter'));
  assert.deepStrictEqual([...DRV.sel].map(e => [...e]), [[3, 'shape']]);
  assert.strictEqual(DRV.rem.size, 0);
  assert.strictEqual(ctx.drPainel_montando().corpo.includes('não cobre'), false);   // resolvido: o aviso some
});

test('depois de resolver o aviso, o foco vai para Gerar prévia (o botão clicado some)', () => {
  const D = montarDR({ doc: 'normal', sols: [solNormal], envios: [{ id: 55, tipo: 'ajuste', solicitacao_id: 1, status: 'ok', enviado_em: minReal(5), talhoes_cobertos: [3] }] });
  D.geo.features = [
    { properties: { camada: 'talhao', talhao: 3, status: 'com_projeto', area_ha: 10 } },
    { properties: { camada: 'talhao', talhao: 4, status: 'sem_projeto', area_ha: 10 } }
  ];
  D.mapa = null; D.ajusteId = 55; D.rem = new Set(); D.sel = new Map([[3, 'shape'], [4, 'shape']]);
  const docOriginal = ctx.document, pedidos = []; let focou = false;
  ctx.document = { querySelector: s => { pedidos.push(s); return { focus() { focou = true; } }; } };
  try { comPainelMudo(() => ctx.drResolverCobertura('manter')); } finally { ctx.document = docOriginal; }
  assert.deepStrictEqual(pedidos, ['[data-foco="gerar-normal"]:not([disabled])']);
  assert.ok(focou, 'foco no Gerar prévia');
  assert.ok(ctx.drPainel_montando().rodape.includes('data-foco="gerar-normal"'), 'o botão tem a marca de foco');
});
