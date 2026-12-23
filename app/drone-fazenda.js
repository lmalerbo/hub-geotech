// Drone: área de trabalho da fazenda (mapa, painel, envios, gerar/publicar). Carregado por index.html por último.
// Relógio do 'gerando' para com a aba oculta e religa ao voltar, se o painel ainda estiver nesse estado.
if(document.addEventListener)document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='hidden'){drTempoParar();return;}
  if(document.querySelector('#dr-side .drp-gerando')){drTempoAtualizar();if(!DR.tempo)DR.tempo=setInterval(drTempoAtualizar,1000);}
});

async function drAbrirFazenda(cod,doc){
  droFechar(true);
  DR.cod=cod;DR.doc=doc||'normal';DR.info=DR.geo=null;DRP.gerando.clear();DR.obstGeo=null;DR.obstAss=null;DR.obstLigarAoFim=false;DR.sel=new Map();DR.rem=new Set();DR.foraMarcado=false;DR.modoRemover=false;DR.ajusteId=null;DR.destaque=new Set();DR.notaCorrecao=null;DR.duracao=undefined;DR.estAnuncio=null;   // o tempo típico das esperas é buscado de novo a cada abertura
  drPollParar();drMapaDescartar();DR.ass=null;
  drAnunciar('');   // a região de anúncios existe antes do primeiro aviso
  const pnl=document.getElementById('dr-faz');
  DR.voo=null;
  Mo.carregando(pnl);await drCarregarFazenda();Mo.pronto(pnl);
  if(DR.abrirObst&&DR.cod===cod&&DR.ass){DR.abrirObst=false;droAbrir();}   // Faixa Atenção: obstáculos com mais de 24 meses
}

// Uma atualização por vez: resposta de outra fazenda (ou de um ciclo antigo) é descartada.
// A chave inclui o número do ciclo: um poll que estava em voo quando uma ação recarregou também é descartado.
async function drCarregarFazenda(){
  const cod=DR.cod,ciclo=DR.ciclo=(DR.ciclo||0)+1,chave=()=>DR.cod+':'+DR.ciclo,minha=cod+':'+ciclo;
  try{
    const [geo,faz,sols,obst,par,dur]=await Promise.all([
      drRpc('drone_mapa_fazenda',{p_cod_faz:cod}),
      sb.from('fazendas').select('cod_faz,nome').eq('cod_faz',cod).single().then(drSemErro),
      sb.from('drone_solicitacoes').select('id,tipo,status,observacao,solicitante_id,data_desejada,criado_em').eq('cod_faz',cod).neq('origem','legado').not('status','in','(ok,cancelado)').then(drSemErro),
      sb.from('drone_obstaculo_versoes').select('classe_m,versao,enviado_em,n_feicoes').eq('cod_faz',cod).eq('vigente',true).then(drSemErro),
      // sinal de vida do agente: só avisa, então uma falha aqui não derruba a tela
      sb.from('drone_parametros').select('valor').eq('chave','agente_ultimo_ciclo').then(r=>r.error?{data:[]}:r,()=>({data:[]})),
      // tempo típico das esperas (uma vez por abertura): sem ele a tela só não mostra a frase de tempo esperado
      DR.duracao===undefined?drRpc('drone_duracao_tipica').then(d=>d||null,()=>null):DR.duracao]);
    if(!drRespostaValida(minha,chave()))return;
    DR.duracao=dur;
    const sIds=(sols.data||[]).map(s=>s.id),solCat=(sols.data||[]).find(s=>s.tipo==='catacao')||null;
    const ger=sIds.length?await sb.from('drone_geracoes').select('id,solicitacao_id,status,alertas,erro,previa_pdf,publicar_pedido_em,publicacao_iniciada_em,publicar_motivo,publicacao_erro,resumo,escopo,pedido_em,iniciado_em,concluido_em,infestacao_id,substitui_geracao_id')
      .in('solicitacao_id',sIds).neq('status','descartada').neq('status','publicada').order('id',{ascending:false}).then(drSemErro):{data:[]};
    if(!drRespostaValida(minha,chave()))return;
    // Os 5 últimos envios da fazenda podem ser todos de obstáculos: o último de infestação da Catação aberta vem à parte.
    const [env,envInf]=await Promise.all([
      sb.from('drone_envios').select('id,tipo,status,erro,enviado_em,arquivos,classe_m,solicitacao_id,gerar_ao_terminar,talhoes_cobertos').eq('cod_faz',cod).order('id',{ascending:false}).limit(5).then(drSemErro),
      solCat?sb.from('drone_envios').select('id,tipo,status,erro,enviado_em,arquivos,classe_m,solicitacao_id,gerar_ao_terminar,talhoes_cobertos').eq('tipo','infestacao').eq('solicitacao_id',solCat.id).order('id',{ascending:false}).limit(1).then(drSemErro):{data:[]}]);
    if(!drRespostaValida(minha,chave()))return;
    const envios=[...(env.data||[])];
    (envInf.data||[]).forEach(e=>{if(!envios.some(x=>x.id===e.id))envios.push(e);});
    envios.sort((a,b)=>b.id-a.id);
    // De onde veio a prévia de catação pronta: a infestação dela e, se houver, a prévia que ela substituiu.
    const gc=solCat?(ger.data||[]).find(g=>g.solicitacao_id===solCat.id&&g.status==='pronta'):null;
    let origem=null;
    if(gc&&gc.infestacao_id){
      const [inf,sub]=await Promise.all([
        sb.from('drone_infestacoes').select('id,arquivo_origem,n_feicoes,enviado_em').eq('id',gc.infestacao_id).then(drSemErro),
        gc.substitui_geracao_id?sb.from('drone_geracoes').select('id,concluido_em').eq('id',gc.substitui_geracao_id).then(drSemErro):{data:[]}]);
      if(!drRespostaValida(minha,chave()))return;
      if(inf.data&&inf.data[0])origem={gerId:gc.id,inf:{...inf.data[0],n_feicoes:inf.data[0].n_feicoes??'—'},substituida:(sub.data&&sub.data[0])||null};
    }
    const proj=await sb.from('projetos').select('id').eq('modulo_id','drone').eq('tipo','individual').eq('cod_faz',cod).then(drSemErro);
    if(!drRespostaValida(minha,chave()))return;
    const revs=proj.data&&proj.data.length?await sb.from('projeto_revisoes').select('numero,documento,motivo,criado_em')
      .eq('projeto_id',proj.data[0].id).order('numero',{ascending:false}).then(drSemErro):{data:[]};
    if(!drRespostaValida(minha,chave()))return;
    DR.geo=geo;DR.info={faz:faz.data,sols:sols.data||[],obst:obst.data||[],ger:ger.data||[],envios,revs:revs.data||[],
      agente:(par.data&&par.data[0]&&par.data[0].valor)||'',origem};
    const ass=drAssinaturaObst(DR.info.obst);
    if(ass!==DR.obstAss){DR.obstAss=ass;DR.obstGeo=null;}
  }catch(e){
    if(!drRespostaValida(minha,chave()))return;
    // Já desenhada: mantém o mapa, mostra o erro no painel e tenta de novo no próximo ciclo.
    if(DR.ass){drErro(e);drPollIniciar(drCicloFazenda,5000);}
    else document.getElementById('dr-faz').innerHTML=`<div class="dr-vazio dr-err">${esc(e.message)}</div>`; // esc-ok
    return;
  }
  drMarcarFora();
  drRedesenhar();
  if(drOcupado(DR.info,drAtual().ger))drPollIniciar(drCicloFazenda,5000);
  else drPollParar();
}
async function drCicloFazenda(){await drCarregarFazenda();drCarregarPainel();}

// Desenha só as partes que mudaram desde o ciclo anterior (assinaturas em drAssinaturas).
function drRedesenhar(){
  const ass=drAssinaturas(DR.info,DR.geo,DR.doc),partes=drPartesMudadas(DR.ass,ass);
  DR.ass=ass;drDesenhar(partes);
}
// Troca Normal/Catação: o mapa fica, só as fontes e a cor mudam.
function drTrocarDoc(doc){if(doc===DR.doc)return;DR.doc=doc;DR.sel=new Map();DR.rem=new Set();DR.foraMarcado=false;DR.destaque=new Set();DR.notaCorrecao=null;DR.estAnuncio=null;drMarcarFora();drRedesenhar();drAtualizarSelecaoMapa();}
function drMarcarFora(){
  const {sol,ger}=drAtual();
  DR.foraMarcado=drMarcarForaDaBase(DR.geo,drEstadoPainel({doc:DR.doc,sol,ger,edita:podeEditar('drone'),env:drEnvioCatacao()}),DR.rem,DR.foraMarcado);
}
function drDesenhar(partes){
  const tem=p=>partes.includes(p);
  if(!DR.mapa||!document.getElementById('dr-map')){drMapaDescartar();drEsqueleto();drAjustarAltura();drMapaCriar();drPainelLateral();drEtapasAtualizar();}
  else{
    if(tem('cab')){
      drMenuFechar();
      const bts=()=>[...document.querySelectorAll('#dr-ph button')],i=bts().indexOf(document.activeElement);   // o cabeçalho é trocado inteiro: o foco volta ao botão na mesma posição
      document.getElementById('dr-ph').outerHTML=drCabecalhoHtml(); // esc-ok
      if(i>=0)bts()[i]?.focus();
    }
    if(tem('etapas'))drEtapasAtualizar();
    if(tem('mapa'))drMapaAtualizar();
    if(tem('obst')&&DR.obstLigarAoFim){DR.obstLigarAoFim=false;drObstaculos(true);}   // envio feito nesta tela: a camada liga sozinha
    else if(tem('obst')&&DR.mostrarObst)drObstaculos(true);
    if(DR.obstLigarAoFim&&typeof droProcessando==='function'&&!droProcessando())DR.obstLigarAoFim=false;   // envio terminou sem versão nova (erro): desarma
    if(tem('painel')){drPainelLateral();drAtualizarSelecaoMapa();}   // o estado 'ger' dos talhões segue a geração
  }
  if(typeof droAtualizar==='function')droAtualizar();   // janela de obstáculos aberta acompanha o polling
  drVooPublicacao();drAnimGeracao();
}
function drEsqueleto(){
  // esc-ok
  document.getElementById('dr-faz').innerHTML=drCabecalhoHtml()+`
    <div id="dr-etapas" class="dr-etapas"></div>
    <div class="dr-trab"><div class="dr-mapa-box">
      <div class="dr-map" id="dr-map"></div>
      <div class="dr-ferr" id="dr-ferr" role="toolbar" aria-label="Ferramentas do mapa" hidden></div>
      <div class="dr-dica" id="dr-dica" hidden></div>
      <div id="dr-camadas"></div>
      <div class="dr-leg" id="dr-leg"></div>
    </div>
    <aside class="dr-side" id="dr-side" aria-label="Painel"><div class="dr-side-cab" id="dr-side-cab"></div><div class="dr-side-corpo" id="dr-side-corpo"></div><div class="dr-side-rodape" id="dr-side-rodape"></div></aside></div>`;
  DR.etapaAtiva=null;DR.camadasAb=false;
  // Arrastar fora da área de soltar não faz o navegador abrir o arquivo. Registrado uma vez só no #dr-faz.
  const faz=document.getElementById('dr-faz');
  if(faz&&!faz._dragOk){faz._dragOk=true;['dragover','drop'].forEach(ev=>faz.addEventListener(ev,e=>e.preventDefault()));}
}
// Atualiza as fontes do mapa que já existe (o 'load' lê DR.geo se ainda estiver carregando).
function drMapaAtualizar(){
  const m=DR.mapa;if(!m||!m.getSource('tal'))return;
  m.getSource('tal').setData({type:'FeatureCollection',features:DR.geo.features.filter(f=>f.properties.camada==='talhao')});
  const c=drCamadasMapa();DR.modoMapa=c.modo;
  m.getSource('apl').setData(c.apl);m.getSource('vig').setData(c.vig);
  m.setPaintProperty('apl-f','fill-color',DR_COR[DR.doc]);
  const leg=document.getElementById('dr-leg-apl');if(leg)leg.style.background=DR_COR[DR.doc];
  drAtualizarSelecaoMapa();
}
// Fontes 'apl'/'vig' conforme o estado (drCamadasAplicacao); modo muda quando a prévia entra ou sai.
function drCamadasMapa(){
  const {sol,ger}=drAtual(),est=drEstadoPainel({doc:DR.doc,sol,ger,edita:true,env:drEnvioCatacao()}),gerId=ger?ger.id:null;
  const c=drCamadasAplicacao(DR.geo,DR.doc,est,DR.previa,gerId);
  return{...c,modo:c.vig.features.length||est==='previa'&&DR.previa&&DR.previa.gerId===gerId?'previa-'+gerId:'vigente'};
}
// Na conferência busca a área da prévia uma vez por geração e redesenha o mapa; fora dela volta à vigente.
function drPreviaMapa(est,ger){
  if(est==='previa'&&ger&&(!DR.previa||DR.previa.gerId!==ger.id)&&DR.previaCarregando!==ger.id){
    const id=DR.previaCarregando=ger.id;
    drRpc('drone_previa_geom',{p_geracao_id:id})
      .then(f=>{if(DR.previaCarregando!==id)return;DR.previa={gerId:id,feature:f||null};drMapaAtualizar();drMapaUi();})
      .catch(e=>drErro(e))
      .finally(()=>{if(DR.previaCarregando===id)DR.previaCarregando=null;});
  }
  if(DR.mapa&&DR.mapa.getSource('vig')&&drCamadasMapa().modo!==DR.modoMapa)drMapaAtualizar();
}
function drMapaDescartar(){
  drPulsarGeracao(false);
  DR.varr&&DR.varr.parar();DR.varr=null;drTempoParar();
  drMenuFechar();drRevisoesFechar();   // sair da fazenda fecha o menu ⋯ e a gaveta de revisões
  DR.mapa&&DR.mapa.remove();DR.mapa=null;   // também depois de um erro que apagou #dr-faz
}
// Espera da geração: varredura no mapa, pulso nos talhões do escopo e trilho no painel.
function drAnimGeracao(){
  const {ger}=drAtual(),on=!!ger&&['fila','processando'].includes(ger.status);
  const box=document.getElementById('dr-map');
  if(on&&!DR.varr&&box)DR.varr=Mo.varredura(box);
  if(!on&&DR.varr){DR.varr.parar();DR.varr=null;}
  drPulsarGeracao(on);
  const g=document.querySelector('#dr-side .drp-gerando');   // painel só é redesenhado quando muda
  if(g&&!g.querySelector(':scope>.mo-trilho'))Mo.trilho(g);
}
// Pulso do contorno dos talhões em geração: line-opacity da camada tal-l só no estado 'ger', ~20 quadros/s.
function drPulsarGeracao(on){
  const m=DR.mapa,calmo=matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(!on||calmo||!m||!m.getLayer('tal-l')){
    cancelAnimationFrame(DR.pulso);DR.pulso=null;
    if(m&&m.getLayer('tal-l'))m.setPaintProperty('tal-l','line-opacity',1);
    return;
  }
  if(DR.pulso)return;
  const t0=performance.now();let ult=0;
  const passo=t=>{
    if(DR.mapa!==m||!m.getLayer('tal-l')){DR.pulso=null;return;}
    if(t-ult>=50&&!DR_POLL.fora){ult=t;                      // fora da view do Drone: não pinta
      const op=.35+.65*(.5+.5*Math.cos((t-t0)/1600*2*Math.PI));
      m.setPaintProperty('tal-l','line-opacity',['case',['boolean',['feature-state','ger'],false],op,1]);}
    DR.pulso=requestAnimationFrame(passo);
  };
  DR.pulso=requestAnimationFrame(passo);
}
// Camada nova chega em 300 ms (0 com menos movimento).
function drFadeCamada(id,prop,final){
  const m=DR.mapa;if(!m||!m.getLayer(id))return;
  const ms=matchMedia('(prefers-reduced-motion: reduce)').matches?0:300;
  m.setPaintProperty(id,prop+'-transition',{duration:ms,delay:0});
  requestAnimationFrame(()=>{if(m.getLayer(id))m.setPaintProperty(id,prop,final);});
}

function drCabecalhoHtml(){
  const g=DR.geo,i=DR.info,tal=g.features.filter(f=>f.properties.camada==='talhao');
  const area=tal.filter(f=>f.properties.status!=='fora_da_base').reduce((s,f)=>s+(f.properties.area_ha||0),0);
  const pct=g.cobertura_pct,ch=drChipObstaculos(i.obst,i.envios,new Date()),proc=ch.tom==='proc';
  const aba=(doc,tit,x,extra)=>`<button class="dr-aba${DR.doc===doc?' on':''}" aria-pressed="${DR.doc===doc}" onclick="drTrocarDoc('${doc}')">${tit} <span>${x?'Rev'+x.revisao+(extra?' · '+extra:''):'sem projeto'}</span></button>`;
  const ico=`<span aria-hidden="true" class="ico${proc?' dr-gira':''}">${drIconeObstaculos(ch.tom)}</span>`;
  const chip=`<span class="dr-obst-chip tom-${ch.tom}">${esc(ch.texto)}</span>`;
  const obst=`<button class="dr-obst" onclick="droAbrir()">${ico}<b>Obstáculos</b>${chip}</button>`;
  return`<div class="dr-ph" id="dr-ph">
      <button class="dr-ini" onclick="driVoltar()"><span aria-hidden="true" class="ico">arrow_back</span>Início</button>
      <span class="dr-sep" aria-hidden="true"></span>
      <span class="dr-cod">${DR.cod}</span>
      <div class="dr-ident"><div class="nm">${esc(i.faz.nome)}</div><div class="sub">${tal.length} talhões · ${fmtNum(area)} ha</div></div>
      <nav aria-label="Documento" class="dr-abas">${aba('normal','Normal',g.normal,pct!=null?Math.floor(pct)+'%':'')}${aba('catacao','Catação',g.catacao,'')}</nav>
      <div class="dr-ph-dir">${obst}<button id="dr-mais" class="dr-mais" aria-label="Mais ações" aria-haspopup="menu" aria-expanded="false" onclick="drMenuAbrir()"><span aria-hidden="true" class="ico">more_horiz</span></button></div>
    </div>`;
}

// Publicação pedida: o drone sobrevoa o mapa até o agente responder. A tela é
// redesenhada a cada 5 s (polling); DR.voo guarda desde quando, para o voo
// continuar de onde estava. Quando a publicação some da lista (publicada) o
// drone pousa com ✓; se voltar com erro, mostra a falha.
function drVooPublicacao(){
  const mapa=document.getElementById('dr-map');if(!mapa)return;
  const {ger}=drAtual();
  if(ger&&ger.publicar_pedido_em&&!ger.publicacao_erro){
    if(!DR.voo||DR.voo.id!==ger.id)DR.voo={id:ger.id,desde:Date.now()};
    if(!mapa.querySelector(':scope>.mo-voo'))Mo.voo(mapa,{texto:'Publicando no portal…',desde:DR.voo.desde});
  }else if(DR.voo){
    const erro=ger&&ger.id===DR.voo.id&&ger.publicacao_erro;
    Mo.voo(mapa,{desde:DR.voo.desde}).pousar(!erro,erro?'Falha ao publicar':'Publicado no portal');
    DR.voo=null;
  }
}

// Cria o mapa uma vez por fazenda. As fontes saem de DR.geo/DR.doc na hora do 'load'.
function drMapaCriar(){
  const box=document.getElementById('dr-map');
  Mo.carregando(box);
  const m=new maplibregl.Map({container:'dr-map',attributionControl:false,
    style:{version:8,glyphs:'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',sources:{},
      layers:[{id:'fundo',type:'background',paint:{'background-color':'#f7f8fa'}}]}});
  DR.mapa=m;
  m.addControl(new maplibregl.NavigationControl({showCompass:false}),'top-right');
  m.on('load',()=>{
    const fc={type:'FeatureCollection',features:DR.geo.features.filter(f=>f.properties.camada==='talhao')};
    const c=drCamadasMapa();DR.modoMapa=c.modo;
    m.addSource('tal',{type:'geojson',data:fc,promoteId:'talhao'});
    m.addSource('apl',{type:'geojson',data:c.apl});
    m.addSource('vig',{type:'geojson',data:c.vig});
    m.addLayer({id:'tal-f',type:'fill',source:'tal',paint:{'fill-color':['case',
      ['boolean',['feature-state','rem'],false],'#fbe0e0',['boolean',['feature-state','sel'],false],'#d9defc',
      ['==',['get','status'],'sem_projeto'],DR_COR.sem,'#ffffff']}});
    m.addLayer({id:'apl-f',type:'fill',source:'apl',paint:{'fill-color':DR_COR[DR.doc],'fill-opacity':.75}});
    m.addLayer({id:'vig-l',type:'line',source:'vig',paint:{'line-color':'#1f2a30','line-width':1.5,'line-dasharray':[2,2]}});   // vigente na conferência
    m.addLayer({id:'tal-l',type:'line',source:'tal',paint:{'line-color':['case',
      ['boolean',['feature-state','rem'],false],DR_COR.rem,['boolean',['feature-state','sel'],false],DR_COR.sel,
      ['boolean',['feature-state','ger'],false],DR_COR.sel,
      ['boolean',['feature-state','novo'],false],'#2f7a3e',
      ['==',['get','status'],'fora_da_base'],DR_COR.fora,'#1f2a30'],
      'line-width':['case',['boolean',['feature-state','novo'],false],2.5,['case',['any',['boolean',['feature-state','sel'],false],['boolean',['feature-state','rem'],false],
        ['boolean',['feature-state','ger'],false],['==',['get','status'],'fora_da_base']],2,0.6]],
      'line-opacity':1}});
    m.addLayer({id:'tal-destaque',type:'line',source:'tal',paint:{'line-color':DR_COR.destaque,'line-width':3,   // talhões citados no erro da geração
      'line-opacity':['case',['boolean',['feature-state','destaque'],false],1,0]}});
    m.addLayer({id:'tal-t',type:'symbol',source:'tal',layout:{'text-field':['to-string',['get','talhao']],
      'text-font':['Open Sans Semibold'],'text-size':11},paint:{'text-color':'#1f2a30','text-halo-color':'#fff','text-halo-width':1.5}});
    const b=new maplibregl.LngLatBounds();
    fc.features.forEach(f=>(f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates)
      .forEach(p=>p[0].forEach(c=>b.extend(c))));
    if(!b.isEmpty())m.fitBounds(b,{padding:30,duration:0});
    Mo.pronto(box,{cascata:false});
    m.on('click','tal-f',e=>drClicarTalhao(drTalhaoDoClique(e.features,DR.modoRemover)));
    m.on('mouseenter','tal-f',()=>m.getCanvas().style.cursor='pointer');
    m.on('mouseleave','tal-f',()=>m.getCanvas().style.cursor='');
    drAtualizarSelecaoMapa();if(DR.mostrarObst)drObstaculos(true);drAnimGeracao();
  });
}

function drAtualizarSelecaoMapa(){
  const m=DR.mapa;if(!m||!m.getSource('tal'))return;
  const {ger}=drAtual(),gerando=new Set(drTalhoesGerando(ger)),
    novos=new Set(ger&&ger.status==='pronta'?((ger.escopo&&ger.escopo.incluir)||[]).map(i=>i.talhao):[]);
  const naoCobertos=new Set(drNaoCobertos(DR.sel,DR.info?drEnvioAjuste():null));
  const dest=new Set([...DR.destaque,...naoCobertos]);
  DR.geo.features.filter(f=>f.properties.camada==='talhao').forEach(f=>{
    const n=f.properties.talhao;
    m.setFeatureState({source:'tal',id:n},{sel:DR.sel.has(n),rem:DR.rem.has(n),ger:gerando.has(n),novo:novos.has(n),destaque:dest.has(n)});
  });
}

function drClicarTalhao(p){
  if(!podeEditar('drone')||DR.doc!=='normal')return;
  const {ger}=drAtual();if(ger)return;                       // prévia aberta: trava a seleção
  const n=p.talhao;
  if(DR.modoRemover){
    if(p.status==='sem_projeto')return;
    DR.rem.has(n)?DR.rem.delete(n):(DR.rem.add(n),DR.sel.delete(n));
  }else{
    if(p.status==='fora_da_base')return;
    DR.sel.has(n)?DR.sel.delete(n):(DR.sel.set(n,'sistema'),DR.rem.delete(n));
  }
  drAtualizarSelecaoMapa();drPainelLateral();
}

function drManterTalhao(n){DR.rem.delete(n);drAtualizarSelecaoMapa();drPainelLateral();}

function drSelecionarSemProjeto(){
  DR.geo.features.filter(f=>f.properties.camada==='talhao'&&f.properties.status==='sem_projeto')
    .forEach(f=>{DR.sel.set(f.properties.talhao,'sistema');DR.rem.delete(f.properties.talhao);});
  drAtualizarSelecaoMapa();drPainelLateral();
}

// Fonte de um talhão (Sistema | Shape), pelo seletor da linha do painel.
function drFonteTalhao(n,f){if(!DR.sel.has(n))return;DR.sel.set(n,f);drAtualizarSelecaoMapa();drPainelLateral();}
// Envio do shape de ajuste da montagem ({status:'fila'} até a lista de envios trazê-lo); null sem envio.
function drEnvioAjuste(){return DR.ajusteId?(DR.info.envios.find(e=>e.id===DR.ajusteId)||{status:'fila'}):null;}
// Fonte de todos os talhões da seleção (Sistema | Shape).
function drFonteTodos(f){DR.sel.forEach((_,n)=>{DR.sel.set(n,f);});drAtualizarSelecaoMapa();drPainelLateral();}
// Resolve os talhões que o shape não cobre (acao 'tirar' | 'manter').
function drResolverCobertura(acao){const r=drResolverNaoCobertos(DR.sel,DR.rem,drNaoCobertos(DR.sel,drEnvioAjuste()),drTalhaoProps(),acao);DR.sel=r.sel;DR.rem=r.rem;drAtualizarSelecaoMapa();drPainelLateral();
  document.querySelector?.('[data-foco="gerar-normal"]:not([disabled])')?.focus();} // o botão clicado some com o aviso; o foco vai para o passo seguinte
// Arrastar arquivos para a área do painel: o mesmo fluxo do botão.
function drSoltar(e,tipo){
  e.preventDefault();
  const todos=[...(e.dataTransfer?.files||[])],aceitos=new Set(drArquivosAceitos(todos.map(f=>f.name)));
  const arqs=todos.filter(f=>aceitos.has(f.name));
  if(!arqs.length){drErro('Use arquivos .shp, .shx, .dbf, .prj ou .zip.');return;}
  drEnviarArquivos(tipo,arqs,null,e.currentTarget);
}
function drLimparErro(){const el=document.getElementById('dr-err');if(el)el.textContent='';}
// Tempo decorrido da geração: atualiza o texto no lugar, sem redesenhar o cartão (o trilho não reinicia).
// Atualiza também a frase de tempo esperado (#dr-espera), que muda para "demorando" depois do dobro do típico.
function drTempoAtualizar(){
  const el=document.getElementById('dr-decorrido'),{sol,ger}=drAtual();
  if(!el||!ger){drTempoParar();return;}
  const est=drEstadoPainel({doc:DR.doc,sol,ger,edita:true,env:drEnvioCatacao()}),inicio=drInicioEspera(est,ger);
  if(!inicio){drTempoParar();return;}
  const agora=Date.now(),esp=document.getElementById('dr-espera');
  el.textContent=drDecorrido(inicio,agora);
  if(esp)esp.textContent=drTextoEspera((agora-Date.parse(inicio))/1000,drTipicoEspera(est));
}
// Tempo típico (segundos) da espera do estado: a mediana do documento ao gerar, a da publicação ao publicar.
function drTipicoEspera(est){
  const d=DR.duracao;if(!d)return null;
  return est==='publicando'?d.publicacao:d[DR.doc];
}
// Linha "Costuma levar cerca de N min." abaixo dos passos. Vazia (e escondida pelo CSS) sem histórico.
function drEsperaHtml(est,ger){
  const inicio=drInicioEspera(est,ger),seg=inicio?(Date.now()-Date.parse(inicio))/1000:0;
  return`<p class="dr-espera" id="dr-espera">${esc(drTextoEspera(seg,drTipicoEspera(est)))}</p>`;
}
function drTempoParar(){clearInterval(DR.tempo);DR.tempo=null;}


// ── cabeçalho, etapas, menu ⋯ e gaveta de revisões (S4.3) ──
function drEtapasEstado(){
  const {sol,ger}=drAtual(),est=drEstadoPainel({doc:DR.doc,sol,ger,edita:true,env:drEnvioCatacao()});
  return{sol,est,...drEtapas({doc:DR.doc,est,ger,edita:!!podeEditar('drone')})};
}
function drEtapasHtml(){
  const {sol,ativa,erro,ocupado,titulos}=drEtapasEstado();
  const passos=titulos.map((nome,k)=>{
    const falhou=erro&&k===ativa,gira=ocupado&&k===ativa;
    const marca=k<ativa?'<span aria-hidden="true" class="ico">check</span>':falhou?'<span aria-hidden="true" class="ico">close</span>':gira?'<span aria-hidden="true" class="ico dr-gira">progress_activity</span>':k+1;
    const cls=k<ativa?'feito':falhou?'erro':k===ativa?'agora':'';
    return(k?`<i class="dr-trilho-e${k<=ativa?' on':''}" aria-hidden="true"></i>`:'')
      +`<span class="dr-etapa ${cls}" data-etapa="${k}"${k===ativa?' aria-current="step"':''}><b>${marca}</b>${esc(nome)}</span>`;
  }).join('');
  const card=(DR.painel?.solicitacoes||[]).find(c=>sol&&c.id===sol.id);
  return`<div class="dr-etapas-l">${passos}</div><span class="dr-etapas-ctx">${esc(drContextoSol(card))}</span>`;
}
// Na troca de etapa entre ciclos, a moldura desliza (Mo.etapa); na primeira montagem, sem animação.
function drEtapasAtualizar(){
  const el=document.getElementById('dr-etapas');if(!el)return;
  const e=drEtapasEstado(),de=DR.etapaAtiva;
  DR.etapaAtiva=e.ativa;
  el.hidden=!e.mostra;
  el.innerHTML=e.mostra?drEtapasHtml():''; // esc-ok
  if(e.mostra&&de!=null&&de!==e.ativa)Mo.etapa(el,de,e.ativa);
}
// Menu ⋯: lista ancorada no botão. Esc ou clique fora fecha; escolher uma ação também fecha.
function drMenuAbrir(){
  if(document.getElementById('dr-menu')){drMenuFechar();return;}
  const btn=document.getElementById('dr-mais');if(!btn)return;
  const {sol,ger}=drAtual(),r=btn.getBoundingClientRect(),m=document.createElement('div');
  m.id='dr-menu';m.className='dr-menu';m.setAttribute('role','menu');
  m.style.top=r.bottom+6+'px';m.style.right=innerWidth-r.right+'px';
  m.innerHTML=`<button role="menuitem" onclick="drMenuFechar();drRevisoesAbrir()"><span aria-hidden="true" class="ico">history</span>Revisões</button>` // esc-ok
    +(sol&&drPodeCancelar(sol,ger,EU)?`<button role="menuitem" class="perigo" onclick="drCancelar(${Number(sol.id)});drMenuFechar()"><span aria-hidden="true" class="ico">cancel</span>Cancelar solicitação</button>`:'')
    +(drPodeEncerrar(DR.geo,podeEditar('drone'))?`<button role="menuitem" class="perigo" onclick="drMenuFechar();drEncerrar()"><span aria-hidden="true" class="ico">inventory_2</span>Encerrar projeto</button>`:'');
  document.body.appendChild(m);
  btn.setAttribute('aria-expanded','true');
  m.querySelector('button').focus();
  m._ouve=e=>{
    if(e.type==='keydown'&&e.key==='Escape'){e.preventDefault();drMenuFechar(true);}
    else if(e.type==='mousedown'&&!m.contains(e.target)&&!e.target.closest?.('#dr-mais'))drMenuFechar();
  };
  document.addEventListener('keydown',m._ouve);document.addEventListener('mousedown',m._ouve);
}
function drMenuFechar(voltarFoco){
  const m=document.getElementById('dr-menu');if(!m)return;
  document.removeEventListener('keydown',m._ouve);document.removeEventListener('mousedown',m._ouve);
  m.remove();
  const btn=document.getElementById('dr-mais');
  if(btn){btn.setAttribute('aria-expanded','false');if(voltarFoco)btn.focus();}
}
// Gaveta de revisões (mesmo modelo da gaveta da Atenção). Esc, × e clique no fundo fecham; o foco volta ao ⋯.
function drRevisoesAbrir(){
  if(document.getElementById('dr-rev-fundo'))return;
  const rev=(DR.info.revs||[]).filter(r=>r.documento===DR.doc),nome=DR.doc==='normal'?'Normal':'Catação';
  const fundo=document.createElement('div');fundo.id='dr-rev-fundo';fundo.className='dri-fundo';
  const linhas=rev.map(r=>`<div class="dr-rev-l"><span>Rev${r.numero} · ${esc(new Date(r.criado_em).toLocaleDateString('pt-BR'))} · ${esc(r.motivo||'sem motivo')}</span></div>`).join('');
  // esc-ok
  fundo.innerHTML=`<aside class="dri-gaveta" role="dialog" aria-modal="true" aria-labelledby="dr-rev-t">
    <header><h2 id="dr-rev-t">Revisões · ${nome}</h2><button class="dr-x" id="dr-rev-x" aria-label="Fechar"><span aria-hidden="true" class="ico">close</span></button></header>
    <div class="dri-gav-l">${linhas||'<p class="dri-vazio">Nenhuma revisão publicada ainda.</p>'}</div>
  </aside>`;
  document.body.appendChild(fundo);
  fundo.onclick=e=>{if(e.target===fundo)drRevisoesFechar();};
  fundo.querySelector('#dr-rev-x').onclick=drRevisoesFechar;
  fundo._esc=e=>{if(e.key==='Escape'){e.preventDefault();drRevisoesFechar();}};
  document.addEventListener('keydown',fundo._esc);
  fundo.querySelector('#dr-rev-x').focus();
}
function drRevisoesFechar(){
  const f=document.getElementById('dr-rev-fundo');if(!f)return;
  document.removeEventListener('keydown',f._esc);f.remove();
  const btn=document.getElementById('dr-mais');if(btn)btn.focus();
}

// ── ferramentas, dica, Camadas e legenda do mapa (S4.4) ──
function drFerramenta(qual){
  if(qual==='semprojeto')return drSelecionarSemProjeto();
  if(qual==='todos'){const r=drTodosTalhoes(DR.geo,DR.sel,DR.rem);DR.sel=r.sel;DR.rem=r.rem;DR.modoRemover=false;}   // a Base inteira, de volta ao modo Incluir
  else if(qual==='limpar'){DR.sel=new Map();DR.rem=new Set();}
  else DR.modoRemover=qual==='remover';
  drAtualizarSelecaoMapa();drPainelLateral();
}
function drFerramentasHtml(){
  return`<button aria-pressed="${!DR.modoRemover}" onclick="drFerramenta('incluir')"><span aria-hidden="true" class="ico">add_circle</span>Incluir</button>
    <button aria-pressed="${!!DR.modoRemover}" onclick="drFerramenta('remover')"><span aria-hidden="true" class="ico">remove_circle</span>Remover</button>
    <span class="dr-ferr-sep" aria-hidden="true"></span>
    <button onclick="drFerramenta('semprojeto')"><span aria-hidden="true" class="ico">select_all</span>Sem projeto</button>
    <button onclick="drFerramenta('todos')"><span aria-hidden="true" class="ico">done_all</span>Todos</button>
    <button onclick="drFerramenta('limpar')"><span aria-hidden="true" class="ico">deselect</span>Limpar</button>`;
}
function drDicaHtml(est){
  if(est==='montando')return DR.modoRemover?'Clique nos talhões para remover':'Clique nos talhões para incluir ou refazer';
  if(est==='gerando')return'<span aria-hidden="true" class="ico">lock</span>Mapa travado enquanto a prévia é gerada. Pode navegar e dar zoom.';
  return'';
}
function drLegendaHtml(est){
  const sw=(cor,borda,t)=>`<span><i style="background:${cor};border-color:${borda}"></i>${t}</span>`;
  const dot=c=>`<span><i class="dr-bola" style="background:${DR_OBS_COR[c]}"></i>${c} m</span>`;
  const novo=drMostraNovo(est,DR.doc)?`<span><i style="background:none;border:2.5px solid #2f7a3e;box-sizing:border-box"></i>novo nesta prévia</span>`:'';
  if(est==='previa'){
    const {ger}=drAtual(),x=DR.geo[DR.doc],pronta=DR.previa&&ger&&DR.previa.gerId===ger.id;
    const prev=pronta?sw(DR_COR[DR.doc],'#1f2a30',`prévia Rev${drRevProx(DR.doc)}`):'<span>carregando a prévia no mapa…</span>';
    const vig=x?`<span><i style="background:none;border:1.5px dashed #1f2a30;box-sizing:border-box"></i>vigente (Rev${x.revisao})</span>`:'';
    return prev+vig+novo+dot(15)+dot(25)+dot(50);
  }
  if(DR.doc==='catacao')return sw(DR_COR.catacao,'#1f2a30','Catação vigente'+(DR.geo.catacao?` (Rev${DR.geo.catacao.revisao})`:''));
  const vig=sw(DR_COR.normal,'#1f2a30','aplicação vigente');
  return vig+novo+sw(DR_COR.sem,'#1f2a30','sem projeto')+sw('#d9defc',DR_COR.sel,'na revisão')+sw('#fff',DR_COR.fora,'fora da Base');
}
// Barra de ferramentas, dica, Camadas e legenda dependem do estado do painel (drEstadoPainel).
function drMapaUi(){
  const {sol,ger}=drAtual(),est=drEstadoPainel({doc:DR.doc,sol,ger,edita:podeEditar('drone'),env:drEnvioCatacao()});
  const ferr=document.getElementById('dr-ferr');
  if(ferr){
    const bts=[...ferr.querySelectorAll('button')],foco=bts.indexOf(document.activeElement);
    ferr.hidden=est!=='montando';
    ferr.innerHTML=est==='montando'?drFerramentasHtml():''; // esc-ok
    if(foco>=0)ferr.querySelectorAll('button')[foco]?.focus();
  }
  drPreviaMapa(est,ger);
  const dica=document.getElementById('dr-dica');
  if(dica){const t=drDicaHtml(est);dica.hidden=!t;dica.innerHTML=t;} // esc-ok
  const cam=document.getElementById('dr-camadas');
  if(cam){
    if(est==='previa'&&ger&&DR.obstPrevia!==ger.id){DR.obstPrevia=ger.id;if(!DR.mostrarObst)drObstaculos(true);}   // uma vez por prévia
    const rot=DR.mostrarObst&&est==='previa'?'Camadas · obstáculos ligados':'Camadas';
    const foco=cam.contains(document.activeElement)&&document.activeElement.type==='checkbox';
    cam.innerHTML=`<button class="dr-cam-btn" aria-expanded="${!!DR.camadasAb}"${DR.camadasAb?' aria-controls="dr-cam-caixa"':''} onclick="drCamadasAlternar()"><span aria-hidden="true" class="ico">layers</span>${rot}</button>` // esc-ok
      +(DR.camadasAb?`<div class="dr-cam-caixa" id="dr-cam-caixa"><label><input type="checkbox" ${DR.mostrarObst?'checked':''} onchange="drObstaculos(this.checked);drMapaUi()"> Obstáculos</label></div>`:'');
    if(foco)cam.querySelector('#dr-cam-caixa input[type=checkbox]')?.focus();   // o redesenho troca o checkbox: devolve o foco
  }
  const leg=document.getElementById('dr-leg');if(leg)leg.innerHTML=drLegendaHtml(drEstadoPainel({doc:DR.doc,sol,ger,edita:true,env:drEnvioCatacao()})); // esc-ok
}
function drCamadasAlternar(){
  DR.camadasAb=!DR.camadasAb;drMapaUi();
  document.querySelector('.dr-cam-btn')?.focus();
}

// ── painel lateral: um estado por vez (S4.5) ──
// Cada drPainel_<estado> devolve {sobre, titulo, corpo, rodape}. drPainelLateral grava cabeçalho, corpo e rodapé;
// a linha de erro (#dr-err) vai no rodapé, ou no fim do corpo quando o estado não tem rodapé.
function drNomeDoc(doc){return doc==='normal'?'Normal':'Catação';}
function drRevProx(doc){const x=DR.geo[doc];return x?x.revisao+1:0;}
function drCartao(sol){return(DR.painel?.solicitacoes||[]).find(c=>sol&&c.id===sol.id)||null;}
function drQuando(iso){return new Date(iso).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});}
function drHora(iso){return iso?new Date(iso).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}):'—';}
function drPlural(n,um,varios){return`${n} ${n===1?um:varios}`;}
function drTalhaoProps(){return new Map(DR.geo.features.filter(f=>f.properties.camada==='talhao').map(f=>[f.properties.talhao,f.properties]));}
function drPasso(k,atual,titulo,corpo){
  const cls=k<atual?'feito':k===atual?'agora':'';
  return`<li><span class="dr-num ${cls}">${k<atual?'<span aria-hidden="true" class="ico">check</span>':k}</span><div class="dr-passo-c"><b>${titulo}</b>${corpo||''}</div></li>`;
}
function drLinhaResumo(a,b){return`<div class="dr-row"><span>${esc(a)}</span><span>${esc(b)}</span></div>`;}

function drPainel_montando(){
  const inc=[...DR.sel].sort((a,b)=>a[0]-b[0]),rem=[...DR.rem].sort((a,b)=>a-b),props=drTalhaoProps();
  const ha=n=>props.get(n)?.area_ha||0,soma=inc.reduce((s,[n])=>s+ha(n),0);
  const shape=inc.filter(([,f])=>f==='shape').map(([n])=>n);
  const ev=drEnvioAjuste();
  const nao=drNaoCobertos(DR.sel,ev);
  const linhas=inc.map(([n,f])=>`<div class="dr-linha"><span class="dr-chip">${esc(n)}</span>
      <span class="dr-linha-t">${esc(drSituacaoTalhao(props.get(n)||{}))} · ${fmtNum(ha(n))} ha</span>
      <span class="dr-seg" role="group" aria-label="Fonte do talhão ${esc(n)}">
        <button type="button" aria-pressed="${f==='sistema'}" class="${f==='sistema'?'on':''}" data-foco="f${Number(n)}s" onclick="drFonteTalhao(${Number(n)},'sistema')">Sistema</button>
        <button type="button" aria-pressed="${f==='shape'}" class="${f==='shape'?'on':''}" data-foco="f${Number(n)}h" onclick="drFonteTalhao(${Number(n)},'shape')">Shape</button></span></div>`).join('');
  const solta=shape.length?`<button type="button" class="dr-solta" data-foco="solta" onclick="drEnviar('ajuste')" ondragover="event.preventDefault()" ondrop="drSoltar(event,'ajuste')">
      <span aria-hidden="true" class="ico">upload_file</span><span>Arraste o shape de ajuste ${shape.length===1?'do talhão':'dos talhões'} ${esc(shape.join(', '))}</span>
      <small>.shp + .shx + .dbf + .prj, ou .zip</small><small>${esc(drRotuloShape(ev))}</small>${ev&&ev.status==='erro'?`<span class="dr-err">${esc(ev.erro)}</span>`:''}</button>`:'';
  const n=inc.length+rem.length,bloqueio=drBloqueioShape(shape,ev,nao);
  const ft=drFonteDeTodos(DR.sel),segTodos=(f,k,r)=>`<button type="button" aria-pressed="${ft===f}" class="${ft===f?'on':''}" data-foco="todos-${k}" onclick="drFonteTodos('${f}')">${r}</button>`;
  const fonteTodos=inc.length>=2?`<div class="dr-linha"><span class="dr-linha-t">Fonte de todos</span><span class="dr-seg" role="group" aria-label="Fonte de todos os talhões">${segTodos('sistema','s','Sistema')}${segTodos('shape','h','Shape')}</span></div>`:'';
  // Shape lido que não cobre talhões em Shape: com projeto, dá para tirar do projeto; sem, só tirar da seleção.
  const btCob=(acao,k,r)=>`<button type="button" class="dr-linkbtn" data-foco="cob-${k}" onclick="drResolverCobertura('${acao}')">${r}</button>`;
  const botoesCob=nao.some(t=>props.get(t)?.status==='com_projeto')?`${btCob('tirar','tirar','Tirar do projeto')} · ${btCob('manter','manter','Deixar como estão')}`:btCob('manter','manter','Tirar da seleção');
  const aviso=nao.length?`<div class="dr-nota aviso" role="status"><span aria-hidden="true" class="ico">error</span><span>O shape não cobre ${drPlural(nao.length,'talhão','talhões')}: ${esc(nao.join(', '))}. ${botoesCob}</span></div>`:'';
  return{sobre:'Nova revisão',titulo:`Normal · Rev${drRevProx('normal')}`,
    corpo:`${DR.notaCorrecao?`<div class="dr-nota" role="status"><span aria-hidden="true" class="ico">error</span><span>${esc(DR.notaCorrecao)}</span></div>`:''}
      ${drAvisoAgenteHtml()}
      <div class="dr-cab-ln"><h3>Incluir ou refazer <span>· ${drPlural(inc.length,'talhão','talhões')}</span></h3>${inc.length?`<span>${fmtNum(soma)} ha</span>`:''}</div>
      ${fonteTodos}
      ${linhas||'<p class="dr-msg-l">Nenhum talhão. Clique no mapa.</p>'}
      ${solta}
      ${aviso}
      <div class="dr-cab-ln"><h3>Remover <span>· ${rem.length?drPlural(rem.length,'talhão','talhões'):'nenhum'}</span></h3></div>
      ${rem.length?`<div class="dr-chips">${rem.map(t=>`<button type="button" class="dr-chip r dr-chip-bt" aria-label="Manter o talhão ${esc(t)} no projeto" onclick="drManterTalhao(${Number(t)})">${esc(t)}</button>`).join('')}</div>`:'<p class="dr-msg-l">Use a ferramenta Remover no mapa.</p>'}
      ${rem.some(t=>props.get(t)?.status==='fora_da_base')?'<div class="dr-nota"><span aria-hidden="true" class="ico">wrong_location</span><span>Talhões fora da Base já vêm marcados para sair. Clique no número para manter.</span></div>':''}
      <div class="dr-nota"><span aria-hidden="true" class="ico">info</span><span>A prévia mostra a fazenda inteira: os talhões de antes e os novos. Você confere antes de publicar.</span></div>`,
    rodape:`${bloqueio?`<p class="dr-msg-l" role="status">${esc(bloqueio)}</p>`:''}<button class="dr-btn" ${n&&!bloqueio?'':'disabled'} data-foco="gerar-normal" onclick="drGerarNormal()"><span aria-hidden="true" class="ico">play_arrow</span> Gerar prévia</button>`};
}

// Área de soltar da infestação: a mesma no painel da Catação e na prévia (rótulo e dica mudam).
function drSoltaInfestacao(rotulo,dica){
  return`<button type="button" class="dr-solta" data-foco="solta-inf" onclick="drEnviar('infestacao')" ondragover="event.preventDefault()" ondrop="drSoltar(event,'infestacao')">
      <span aria-hidden="true" class="ico">upload_file</span><span>${esc(rotulo)}</span><small>${esc(dica)}</small></button>`;
}
// Aviso quando o agente está calado há mais de 10 min (o pedido espera na fila).
function drAvisoAgenteHtml(){
  const h=drAgenteParado(DR.info.agente,new Date());
  return h?`<div class="dr-nota aviso"><span aria-hidden="true" class="ico">warning</span><span>O agente está parado desde ${esc(h)}. O pedido fica na fila até ele voltar.</span></div>`:'';
}
// Passos do andamento (lendo, gerando, publicando): atual = 1 é o primeiro passo em curso. Do 3º em diante tudo conta como feito.
function drPassosHtml(titulos,atual){
  return titulos.map((t,k)=>{
    const c=atual>=3||k+1<atual?'feito':k+1===atual?'agora':'',
      ic=c==='agora'?'<span aria-hidden="true" class="ico dr-gira">progress_activity</span>'
        :`<span aria-hidden="true" class="ico">${c==='feito'?'check_circle':'radio_button_unchecked'}</span>`;
    return`<li class="${c}">${ic}${esc(t)}</li>`;}).join('');
}

// Mensagens do último envio de infestação, as mesmas em todo painel da Catação.
// Erro: arquivos recusados. Aviso: arquivos lidos, mas a prévia não foi pedida (motivo gravado pelo agente).
function drErroEnvioHtml(env){return env&&env.status==='erro'?`<div class="dr-err">${esc(env.erro)}</div>`:'';}
function drAvisoEnvioHtml(env){return env&&env.status==='ok'&&env.erro?`<div class="dr-nota aviso"><span aria-hidden="true" class="ico">warning</span><span>${esc(env.erro)}</span></div>`:'';}
// Envio em fila/processando há mais de 2 h: o painel volta à área de soltar, mas diz o que aconteceu com o envio.
function drTravadoEnvioHtml(env){
  return drEnvioTravado(env,new Date())?`<div class="dr-err">O envio dos arquivos parou: enviados às ${esc(drHora(env.enviado_em))}, o agente não os leu em mais de ${DR_ENVIO_TRAVA_H} h. Envie de novo.</div>`:'';
}
// Prévia ou erro de geração na tela: só mostra a mensagem do envio quando ele é mais novo que a geração.
function drMensagemEnvioHtml(ger){
  if(DR.doc!=='catacao')return'';
  const env=drErroEnvioVisivel(drEnvioCatacao(),ger);
  return drErroEnvioHtml(env)+drAvisoEnvioHtml(env);
}
function drPainel_catacao(){
  const {sol}=drAtual(),env=drEnvioCatacao(),card=drCartao(sol),enviado=!!env&&env.status==='ok';
  const cam=drCamadasEnvio(env);
  const quem=sol?`<p class="dr-msg-l">Solicitação aberta${card?.solicitante?' por '+esc(card.solicitante):''} · ${esc(drQuando(sol.criado_em))}</p>`:'';
  const erroEnv=drErroEnvioHtml(env)+drTravadoEnvioHtml(env);
  // Leitura boa mas a prévia não saiu (motivo gravado pelo agente) ou ainda não foi pedida: mostra o que houve e deixa pedir à mão.
  const lido=enviado?`${drLinhaResumo('Arquivos lidos',`${drPlural(cam.length,'camada','camadas')} · ${drQuando(env.enviado_em)}`)}`
    +drAvisoEnvioHtml(env):'';
  const pode=drPodeGerarManual(sol,env);
  return{sobre:'Nova Catação',titulo:`Catação · Rev${drRevProx('catacao')}`,
    corpo:`<p class="dr-msg-l">Um levantamento novo substitui a Catação inteira.</p>${quem}${erroEnv}
      ${drSoltaInfestacao('Arraste as camadas de infestação','.shp + .shx + .dbf + .prj, ou .zip (várias camadas)')}${lido}
      <div class="dr-nota"><span aria-hidden="true" class="ico">info</span><span>Ao soltar os arquivos, o agente lê, agrupa as manchas, recorta pelos talhões, tira os obstáculos e gera a prévia sozinho.</span></div>`,
    rodape:enviado?`<button class="dr-btn" ${pode?'':'disabled'} onclick="drGerarCatacao()"><span aria-hidden="true" class="ico">play_arrow</span> Gerar prévia</button>`:''};
}

// Arquivos de infestação sendo lidos. A prévia anterior, se existir, continua valendo até a leitura terminar.
function drPainel_lendo(){
  const {ger}=drAtual(),env=drEnvioCatacao(),p=drPassosCatacao({env,ger});
  if(ger&&ger.status==='pronta')DRP.ger=ger;                 // drPrevAbrir abre a prévia atual
  const anterior=ger&&ger.status==='pronta'
    ?`<div class="dr-nota"><span aria-hidden="true" class="ico">history</span><span>A prévia atual (Rev${drRevProx('catacao')}) continua valendo até a leitura terminar. <button type="button" class="dr-linkbtn" onclick="drPrevAbrir()">Abrir a prévia atual</button></span></div>`:'';
  return{sobre:`Catação · Rev${drRevProx('catacao')}`,titulo:'Lendo os arquivos',
    corpo:`<div class="drp-gerando"><div class="drp-gerando-top"><b>O agente está lendo os arquivos</b>
        <span>enviado às ${esc(drHora(env&&env.enviado_em))}</span></div>
        <ol class="drp-gerando-passos">${drPassosHtml(p.titulos,p.atual)}</ol></div>
      ${drAvisoAgenteHtml()}${anterior}
      <div class="dr-nota"><span aria-hidden="true" class="ico">notifications</span><span>Pode sair desta tela. Quando a prévia ficar pronta, ela aparece em <b>A analisar</b> e no sininho.</span></div>`,
    rodape:''};
}

function drPainel_gerando(){
  const {ger}=drAtual(),cat=DR.doc==='catacao',fila=ger.status==='fila';
  DRP.gerando.add(ger.id);                                   // drMostrarPdf abre a prévia sozinha quando ela ficar pronta
  const inc=(ger.escopo?.incluir||[]).map(i=>i.talhao).sort((a,b)=>a-b),rem=[...(ger.escopo?.remover||[])].sort((a,b)=>a-b);
  const p=cat?drPassosCatacao({env:drEnvioCatacao(),ger}):{atual:fila?1:2,titulos:['Pedido recebido','Processando','Prévia pronta para conferir']};
  return{sobre:`${drNomeDoc(DR.doc)} · Rev${drRevProx(DR.doc)}`,titulo:'Gerando a prévia',
    corpo:`<div class="drp-gerando"><div class="drp-gerando-top"><b>${fila?'Esperando o agente pegar o pedido':'O agente está processando'}</b>
        <span id="dr-decorrido">${esc(drDecorrido(ger.pedido_em,Date.now()))}</span></div>
        <ol class="drp-gerando-passos">${drPassosHtml(p.titulos,p.atual)}</ol>${drEsperaHtml('gerando',ger)}</div>
      ${drAvisoAgenteHtml()}
      ${drLinhaResumo('Incluir ou refazer',cat?'Catação inteira':(inc.join(', ')||'nenhum'))}
      ${drLinhaResumo('Remover',rem.join(', ')||'nenhum')}
      ${drLinhaResumo('Pedido em',drHora(ger.pedido_em))}
      <div class="dr-nota"><span aria-hidden="true" class="ico">notifications</span><span>Pode sair desta tela. Quando a prévia ficar pronta, ela aparece em <b>A analisar</b> e no sininho.</span></div>`,
    rodape:''};
}

function drPainel_previa(){
  const {ger}=drAtual(),doc=DR.doc,x=DR.geo[doc],
    ind=drIndicadoresPrevia(ger.resumo,{area_ha:x?.area_ha,cobertura_pct:DR.geo.cobertura_pct},doc),
    dA=ind.deltaArea,al=ger.alertas||[];
  const cat=doc==='catacao',orig=DR.info.origem,obrig=drMotivoObrigatorio(doc,DR.info.revs),bloqueio=drBloqueioDaPrevia(ger.id);
  const origem=cat&&orig&&(orig.gerId==null||orig.gerId===ger.id)?drOrigemPrevia(orig.inf,orig.substituida).map(([a,b])=>drLinhaResumo(a,b)).join(''):'';
  const areaDelta=dA==null?(x?'':'<em>primeira revisão</em>')
    :`<em class="${dA>=0?'up':'dn'}">${dA>=0?'+ ':'− '}${fmtNum(Math.abs(dA))} ha</em>`;
  const indic=`<div class="drp-indic"><div><small>Área de aplicação</small><b>${ind.area==null?'—':fmtNum(ind.area)+' ha'}</b>${areaDelta}</div>`
    +(doc==='normal'?`<div><small>Cobertura da fazenda</small><b>${ind.cob==null?'—':Math.floor(ind.cob)+'%'}</b>${ind.cobAntes==null?'':`<em>antes ${Math.floor(ind.cobAntes)}%</em>`}</div>`:'')+'</div>';
  const alertas=al.length
    ?`<h3 class="dr-sec">${drPlural(al.length,'alerta','alertas')}</h3>`+al.map(a=>`<div class="drp-alerta"><span aria-hidden="true" class="ico">${/meses/i.test(a)?'history':/fora/i.test(a)?'wrong_location':'warning'}</span><span class="drp-alerta-txt">${esc(a)}</span>${drBotaoAlerta(drAcaoAlerta(a))}</div>`).join('')
      +'<div class="dr-nota"><span aria-hidden="true" class="ico">info</span><span>Os alertas não impedem publicar.</span></div>'
    :'<p class="dr-msg-l">Sem alertas.</p>';
  return{sobre:`Prévia · ${drNomeDoc(doc)} Rev${drRevProx(doc)}`,titulo:'Confira antes de publicar',
    corpo:drMensagemEnvioHtml(ger)+`<button type="button" class="drp-capa" id="dr-pdf" onclick="drPrevAbrir()" title="Abrir a prévia" aria-label="Abrir a prévia"></button>`
      +indic+(doc==='normal'&&ger.escopo?drLinhaResumo('Sai do projeto',(ger.escopo.remover||[]).join(', ')||'nenhum'):'')+origem+alertas
      +(ger.publicacao_erro?`<div class="dr-err">Falha ao publicar: ${esc(ger.publicacao_erro)}</div>`:'')
      +`<label class="dr-campo">Motivo da revisão${obrig?' (obrigatório)':''}<input class="dr-mot-painel" data-foco="motivo"${obrig?' aria-required="true"':''} value="${esc(DRP.motivo[ger.id]||'')}" oninput="DRP.motivo[${Number(ger.id)}]=this.value;drAtualizarPublicar()"></label>`
      +(cat?drSoltaInfestacao('Enviar novo levantamento','.shp + .shx + .dbf + .prj, ou .zip. Substitui a Catação inteira.'):''),
    rodape:`<div class="dr-rodape-l"><button class="dr-btn2 perigo" onclick="drDescartar(${Number(ger.id)})"><span aria-hidden="true" class="ico">undo</span> Descartar</button>
      <button class="dr-btn" id="dr-publicar" ${bloqueio?'disabled':''} onclick="drPublicar(${Number(ger.id)})">${bloqueio?esc(bloqueio):DR_ROTULO_PUBLICAR}</button></div>`};
}
const DR_ROTULO_PUBLICAR='<span aria-hidden="true" class="ico">publish</span> Publicar no portal';
// Por que o Publicar da prévia está travado (null = liberado). Lê o motivo digitado no painel, sem redesenhar nada.
function drBloqueioDaPrevia(gerId){
  return drBloqueioPublicar({motivoObrigatorio:drMotivoObrigatorio(DR.doc,DR.info&&DR.info.revs),motivo:DRP.motivo[gerId],
    envioPendente:DR.doc==='catacao'&&drEnvioPendente(drEnvioCatacao(),new Date())});
}
// Botão no fim do alerta: talhão vai para o mapa, obstáculo abre a janela de Obstáculos.
function drBotaoAlerta(acao){
  if(!acao)return'';
  const [rot,fn]=acao.tipo==='talhoes'?['Ver no mapa',`drDestacarTalhoes(${JSON.stringify(acao.talhoes)},{enquadrar:true})`]:['Atualizar obstáculos','droAbrir()'];
  return`<button type="button" class="drp-alerta-acao" onclick="${fn}">${rot}</button>`;
}
// Digitar o motivo só liga/desliga o Publicar: o painel não é redesenhado, então o foco fica no campo.
function drAtualizarPublicar(){
  const b=document.getElementById('dr-publicar'),{ger}=drAtual();if(!b||!ger)return;
  const bloqueio=drBloqueioDaPrevia(ger.id);
  b.disabled=!!bloqueio;
  if(bloqueio)b.textContent=bloqueio;
  else b.innerHTML=DR_ROTULO_PUBLICAR;   // esc-ok: texto fixo do app
}

function drPainel_publicando(){
  const {ger}=drAtual(),p=drPassosPublicacao(ger),subindo=p.atual===2;
  return{sobre:`${drNomeDoc(DR.doc)} · Rev${drRevProx(DR.doc)}`,titulo:'Publicando no portal',
    corpo:`<div class="drp-gerando"><div class="drp-gerando-top"><b>${subindo?'O agente está enviando ao portal':'Esperando o agente pegar o pedido'}</b>
        <span id="dr-decorrido">${esc(drDecorrido(ger.publicar_pedido_em,Date.now()))}</span></div>
        <ol class="drp-gerando-passos">${drPassosHtml(p.titulos,p.atual)}</ol>${drEsperaHtml('publicando',ger)}</div>
      ${drAvisoAgenteHtml()}
      ${drLinhaResumo('Revisão','Rev'+drRevProx(DR.doc))}
      ${ger.publicar_motivo?drLinhaResumo('Motivo',ger.publicar_motivo):''}
      ${drLinhaResumo('Pedido em',drHora(ger.publicar_pedido_em))}
      <div class="dr-nota"><span aria-hidden="true" class="ico">notifications</span><span>Pode sair desta tela. Quando a publicação terminar, a revisão aparece no portal de downloads.</span></div>`,rodape:''};
}

function drPainel_erro(){
  const {ger}=drAtual();
  return{sobre:`${drNomeDoc(DR.doc)} · Rev${drRevProx(DR.doc)}`,titulo:'Erro na geração',
    corpo:drMensagemEnvioHtml(ger)||`<div class="dr-erro-caixa">${esc(ger.erro)}</div>`,
    rodape:DR.doc==='normal'
      ?`<button class="dr-btn" onclick="drCorrigirErro()"><span aria-hidden="true" class="ico">edit</span> Corrigir e gerar de novo</button>`
      :`<button class="dr-btn" onclick="drEnviar('infestacao')"><span aria-hidden="true" class="ico">upload_file</span> Enviar outros arquivos</button>
        <button class="dr-btn2" onclick="drDescartar(${Number(ger.id)})"><span aria-hidden="true" class="ico">delete</span> Descartar</button>`};
}

function drPainel_consulta(){
  const {sol,ger}=drAtual(),doc=DR.doc,x=DR.geo[doc],est=drEstadoPainel({doc,sol,ger,edita:true,env:drEnvioCatacao()}),ctx=drContextoSol(drCartao(sol));
  const sit={montando:'Sem pedido em andamento',lendo:'Lendo os arquivos…',catacao:sol?'Solicitação aberta':'Sem pedido em andamento',gerando:'Gerando prévia…',
    previa:'Prévia pronta, aguardando conferência',publicando:'Publicando…',erro:'A última geração deu erro'}[est];
  return{sobre:'Consulta',titulo:x?`${drNomeDoc(doc)} · Rev${x.revisao} vigente`:`${drNomeDoc(doc)} · sem projeto`,
    corpo:`<p class="dr-sit-l">${esc(sit)}</p>${ctx?`<p class="dr-msg-l">${esc(ctx)}</p>`:''}
      <div class="dr-nota"><span aria-hidden="true" class="ico">visibility</span><span>Somente consulta. Peça acesso de editor ao administrador para alterar.</span></div>`,
    rodape:''};
}

// Região viva para leitor de tela: esvazia e preenche no quadro seguinte, senão a mesma frase repetida não é lida.
function drAnunciar(texto){
  let el=document.getElementById('dr-anuncio');
  if(!el){
    el=document.createElement('div');el.id='dr-anuncio';el.className='dr-sr';
    el.setAttribute('role','status');el.setAttribute('aria-live','polite');
    document.body.appendChild(el);
  }
  el.textContent='';
  const v=DR.anuncioVersao=(DR.anuncioVersao||0)+1;   // um anúncio mais novo (ou o vazio) cancela o quadro pendente do anterior
  if(texto)requestAnimationFrame(()=>{if(DR.anuncioVersao===v)el.textContent=texto;});
}

function drPainelLateral(){
  const side=document.getElementById('dr-side-corpo'),aside=document.getElementById('dr-side');if(!side)return;
  const {sol,ger}=drAtual(),doc=DR.doc,est=drEstadoPainel({doc,sol,ger,edita:podeEditar('drone'),env:drEnvioCatacao()});
  // Só anuncia quando o estado muda de verdade; trocar de fazenda ou de documento zera DR.estAnuncio e a primeira leitura é muda.
  // Quem só lê também ouve: o estado do anúncio é o do processo (edita:true), não o 'consulta' que desenha o painel.
  const estAnuncio=drEstadoPainel({doc,sol,ger,edita:true,env:drEnvioCatacao()});
  const fala=drTextoTransicao(DR.estAnuncio,estAnuncio,drUltimoEnvio(DR.info.envios,'infestacao',sol&&sol.id)?.status==='erro');
  DR.estAnuncio=estAnuncio;
  if(fala)drAnunciar(fala);
  // Foco (Passo 10): o redesenho põe de volta o elemento marcado com data-foco, com o cursor no mesmo lugar.
  const foco=document.activeElement,dentro=!!aside&&!!foco&&aside.contains(foco),marca=dentro?foco.dataset.foco:null,pos=dentro?foco.selectionStart:null;
  drMapaUi();
  const p=({montando:drPainel_montando,catacao:drPainel_catacao,lendo:drPainel_lendo,gerando:drPainel_gerando,previa:drPainel_previa,
    publicando:drPainel_publicando,erro:drPainel_erro,consulta:drPainel_consulta})[est]();
  document.getElementById('dr-side-cab').innerHTML=`<div class="dr-side-sobre">${esc(p.sobre)}</div><h2>${esc(p.titulo)}</h2>`; // esc-ok
  const rolagem=side.scrollTop;
  side.innerHTML=p.corpo; // esc-ok
  const rod=document.getElementById('dr-side-rodape'),erro='<div id="dr-err" class="dr-err"></div>';
  if(p.rodape)rod.innerHTML=erro+p.rodape; // esc-ok
  else{rod.innerHTML='';side.insertAdjacentHTML('beforeend',erro);} // esc-ok
  side.scrollTop=rolagem;
  if(marca){
    const el=aside.querySelector(`[data-foco="${marca}"]`);
    if(el){el.focus();if(pos!=null){try{el.setSelectionRange(pos,pos);}catch(_){}}}
  }
  if(est==='previa')drMostrarPdf(ger);
  if(drInicioEspera(est,ger)){if(!DR.tempo)DR.tempo=setInterval(drTempoAtualizar,1000);}
  else drTempoParar();
}

function drErro(e){const el=document.getElementById('dr-err');if(el)el.textContent=e.message||e;}

function drEnviar(tipo){
  const btn=drBotao();
  const inp=document.createElement('input');inp.type='file';inp.multiple=true;inp.accept='.shp,.shx,.dbf,.prj,.cpg,.zip';
  inp.onchange=()=>{const arqs=[...inp.files];if(arqs.length)drEnviarArquivos(tipo,arqs,null,btn);};
  inp.click();
}

// Sobe os arquivos e registra o envio. Vem do botão (drEnviar) ou de arrastar para a área do painel (drSoltar).
async function drEnviarArquivos(tipo,arqs,classe,btn){
  drLimparErro();
  // Fazenda e solicitação do início: se o usuário trocar de fazenda durante o envio, a resposta não mexe na tela nova.
  const cod=DR.cod;
  let solId=null;
  if(tipo==='infestacao'){
    // Levantamento novo: a prévia existente só sai de cena quando os arquivos novos forem lidos (e sem erro), então avisa antes.
    const {ger}=drAtual();
    if(drPublicando(ger)){drErro('Há uma publicação em andamento. Espere terminar para enviar um levantamento novo.');return;}
    const aviso=drConfirmacaoSubstituir(ger,drRevProx('catacao'));
    if(aviso&&!await confirmar(aviso,{titulo:'Novo levantamento',ok:'Enviar'}))return;
    if(DR.cod!==cod)return;                                  // trocou de fazenda enquanto a confirmação estava aberta
    solId=drAtual().sol?.id||null;                           // sem solicitação: é aberta logo antes do registro, depois dos arquivos subirem
  }
  const fim=Mo.ocupado(btn);
  // barra de progresso logo abaixo do botão (ou no topo do painel)
  const lugar=document.createElement('div');
  (btn&&btn.isConnected?btn:document.getElementById('dr-side-corpo')?.firstChild)?.after?.(lugar);
  const total=arqs.reduce((s,f)=>s+f.size,0),prog=Mo.progresso(lugar,{total});
  try{
    const pasta=`${cod}/${Date.now()}`,caminhos=[];let feitos=0;
    for(const [k,f] of arqs.entries()){
      const c=`${pasta}/${drNomeSeguro(f.name)}`,rot=`${f.name}${arqs.length>1?` (${k+1} de ${arqs.length})`:''}`;
      prog.atualizar(feitos,'Enviando '+rot);
      await drSubirComProgresso('drone-envios',c,f,b=>prog.atualizar(feitos+Math.min(b,f.size),'Enviando '+rot));
      feitos+=f.size;caminhos.push(c);
    }
    prog.processando('Registrando o envio…');
    if(tipo==='infestacao'&&!solId)solId=await drRpc('drone_solicitar',{p_cod_faz:cod,p_tipo:'catacao',p_data_desejada:null,p_observacao:null});
    const args={p_cod_faz:cod,p_tipo:tipo,p_classe_m:classe,p_solicitacao_id:tipo==='infestacao'?solId:null,p_arquivos:caminhos};
    if(tipo==='infestacao')args.p_gerar=true;                // o agente pede a prévia sozinho ao terminar de ler
    const id=await drRpc('drone_registrar_envio',args);
    prog.fim(true);await fim(true);
    if(DR.cod!==cod)return;   // o envio ficou na fazenda de origem; não mexe na tela da outra
    if(tipo==='ajuste')DR.ajusteId=id;
    await drCarregarFazenda();
    if(tipo==='infestacao')drCarregarPainel();
  }catch(e){prog.fim(false);fim(false);drErro(e);}
}

// sb.storage.upload não informa o progresso; a mesma chamada à API do Storage
// por XMLHttpRequest informa. Sem sobrescrever (igual ao upload padrão).
async function drSubirComProgresso(bucket,caminho,arq,aoProgredir){
  const token=(await sb.auth.getSession()).data.session?.access_token;
  return new Promise((res,rej)=>{
    const x=new XMLHttpRequest();
    x.open('POST',`${SB_URL}/storage/v1/object/${bucket}/${caminho.split('/').map(encodeURIComponent).join('/')}`);
    x.setRequestHeader('Authorization','Bearer '+token);x.setRequestHeader('apikey',SB_KEY);
    x.setRequestHeader('Content-Type',arq.type||'application/octet-stream');x.setRequestHeader('x-upsert','false');
    x.upload.onprogress=e=>{if(e.lengthComputable)aoProgredir(e.loaded);};
    x.onload=()=>{
      if(x.status>=200&&x.status<300)return res();
      let msg='erro '+x.status;try{const c=JSON.parse(x.responseText);msg=c.message||c.error||msg;}catch(_){}
      rej(new Error(`${arq.name}: ${msg}`));
    };
    x.onerror=()=>rej(new Error('Falha de conexão no envio. Confira a internet e tente de novo.'));
    x.send(arq);
  });
}

async function drGerarNormal(){
  drLimparErro();
  const fim=Mo.ocupado(drBotao());
  try{
    const escopo=drEscopo(DR.sel,DR.rem,DR.ajusteId);
    const sol=drAtual().sol?.id||await drRpc('drone_solicitar',{p_cod_faz:DR.cod,p_tipo:'normal',p_data_desejada:null,p_observacao:null});
    await drRpc('drone_pedir_geracao',{p_solicitacao_id:sol,p_escopo:escopo});
    DR.sel=new Map();DR.rem=new Set();DR.foraMarcado=false;DR.destaque=new Set();DR.notaCorrecao=null;
    fim(true);
    await drCarregarFazenda();drCarregarPainel();
  }catch(e){fim(false);drErro(e);}
}

async function drGerarCatacao(){
  drLimparErro();
  const fim=Mo.ocupado(drBotao());
  try{await drRpc('drone_pedir_geracao',{p_solicitacao_id:drAtual().sol.id,p_escopo:null});
    fim(true);await drCarregarFazenda();drCarregarPainel();}catch(e){fim(false);drErro(e);}
}

// Depois do pedido, drVooPublicacao (no redesenho) põe o drone para voar até o agente publicar.
async function drPublicar(id){
  drLimparErro();
  const bloqueio=drBloqueioDaPrevia(id);
  if(bloqueio){drErro(bloqueio);return;}   // defesa: o botão do painel já vem desabilitado; o da janela da prévia não
  const btn=drBotao(),cod=DR.cod,doc=DR.doc;
  let fim=()=>{};
  try{
    const mot=DRP.motivo[id]||'';
    if(!await confirmar('Publicar esta revisão no portal de downloads?',{titulo:'Publicar',ok:'Publicar'}))return;
    fim=Mo.ocupado(btn);
    await drRpc('drone_publicar_pedido',{p_geracao_id:id,p_motivo:mot});
    fim(true);
    drLimparDestaque(cod,doc);
    await drCarregarFazenda();drCarregarPainel();
  }catch(e){fim(false);drErro(e);}
}

async function drEncerrar(){
  drLimparErro();
  const cod=DR.cod,motivo=prompt('Motivo do encerramento:');
  if(motivo===null)return;
  if(!motivo.trim()){alert('Informe o motivo.');return;}
  try{
    if(!await confirmar('A fazenda não tem talhões na Base. O projeto sai do portal e da lista de Atenção, as solicitações abertas são canceladas e o histórico fica guardado.',
                        {titulo:'Encerrar projeto',ok:'Encerrar projeto',perigo:true}))return;
    await drRpc('drone_encerrar_projeto',{p_cod_faz:cod,p_motivo:motivo});
    await drCarregarFazenda();drCarregarPainel();
  }catch(e){drErro(e);}
}

async function drDescartar(id){
  drLimparErro();
  const btn=drBotao(),cod=DR.cod,doc=DR.doc;
  let fim=()=>{};
  try{
    if(!await confirmar('Descartar esta prévia?',{titulo:'Descartar',ok:'Descartar',perigo:true}))return;
    fim=Mo.ocupado(btn);
    await drRpc('drone_descartar',{p_geracao_id:id});
    fim(true);
    drLimparDestaque(cod,doc);
    await drCarregarFazenda();drCarregarPainel();
  }catch(e){fim(false);drErro(e);}
}
// Zera o contorno de "Ver no mapa" depois que a prévia sai de cena; se trocou de fazenda ou de documento durante a espera, não mexe no que é de lá.
function drLimparDestaque(cod,doc){
  if(DR.cod!==cod||DR.doc!==doc)return;
  DR.destaque=new Set();drAtualizarSelecaoMapa();
}
// Erro de geração na Normal: descarta a tentativa e volta para a montagem com a mesma seleção,
// marcando em vermelho os talhões que o erro cita. Sem confirmação: a seleção volta inteira.
async function drCorrigirErro(){
  drLimparErro();
  const {ger}=drAtual();if(!ger)return;
  const volta=drSelecaoDoEscopo(ger.escopo),alvo=drTalhoesDoErro(ger.erro),btn=drBotao(),cod=DR.cod,doc=DR.doc;
  const mudou=()=>DR.cod!==cod||DR.doc!==doc;   // trocou de fazenda ou de documento durante a espera: a tentativa antiga não vale mais
  const fim=Mo.ocupado(btn);
  try{
    await drRpc('drone_descartar',{p_geracao_id:ger.id});
    fim(true);
    if(mudou())return;
    await drCarregarFazenda();
    if(mudou())return;
    drCarregarPainel();
    DR.sel=volta.sel;DR.rem=volta.rem;DR.ajusteId=volta.ajusteId;DR.foraMarcado=true;   // a seleção voltou como estava: não remarca os fora da Base
    DR.notaCorrecao=drNotaCorrecao(alvo);
    drDestacarTalhoes(alvo,{enquadrar:true});drPainelLateral();
  }catch(e){fim(false);drErro(e);}
}
// Contorno vermelho nos talhões citados; com enquadrar, o mapa aproxima deles.
function drDestacarTalhoes(talhoes,{enquadrar}={}){
  DR.destaque=new Set(talhoes);drAtualizarSelecaoMapa();
  const lim=enquadrar&&DR.mapa?drLimitesTalhoes(DR.geo,talhoes):null;
  if(lim)DR.mapa.fitBounds(lim,{padding:60,maxZoom:16});
}
async function drObstaculos(ligar){
  DR.mostrarObst=ligar;
  const m=DR.mapa;if(!m||!m.getSource('tal'))return;         // mapa ainda carregando: o 'load' chama de novo
  const tirar=()=>{for(const id of ['obs-buf','obs-buf-l','obs-lin','obs-pt'])if(m.getLayer(id))m.removeLayer(id);
    if(m.getSource('obs'))m.removeSource('obs');};
  tirar();
  if(!ligar)return;
  try{if(!DR.obstGeo)DR.obstGeo=await drRpc('drone_obstaculos_mapa',{p_cod_faz:DR.cod});}
  catch(e){drErro(e);return;}
  if(DR.mapa!==m||!DR.mostrarObst)return;                    // fazenda mudou ou desligaram durante o await
  tirar();                                                   // outra chamada pode ter adicionado no meio
  const cor=['match',['get','classe'],15,DR_OBS_COR[15],25,DR_OBS_COR[25],DR_OBS_COR[50]];
  m.addSource('obs',{type:'geojson',data:DR.obstGeo});
  m.addLayer({id:'obs-buf',type:'fill',source:'obs',filter:['==',['get','camada'],'buffer'],paint:{'fill-color':cor,'fill-opacity':0}});
  m.addLayer({id:'obs-buf-l',type:'line',source:'obs',filter:['==',['get','camada'],'buffer'],paint:{'line-color':cor,'line-width':1,'line-dasharray':[2,2],'line-opacity':0}});
  m.addLayer({id:'obs-lin',type:'line',source:'obs',filter:['all',['==',['get','camada'],'obst'],['!=',['geometry-type'],'Point']],paint:{'line-color':cor,'line-width':2,'line-opacity':0}});
  m.addLayer({id:'obs-pt',type:'circle',source:'obs',filter:['all',['==',['get','camada'],'obst'],['==',['geometry-type'],'Point']],paint:{'circle-color':cor,'circle-radius':3,'circle-opacity':0}});
  drFadeCamada('obs-buf','fill-opacity',.15);drFadeCamada('obs-buf-l','line-opacity',1);
  drFadeCamada('obs-lin','line-opacity',1);drFadeCamada('obs-pt','circle-opacity',1);
}

// Tab preso na janela do Drone que estiver por cima (obstáculos, prévia, gavetas, nova solicitação). O "confirmar" do Hub por cima manda.
function drTabPreso(e){
  if(e.key!=='Tab')return;
  const c=document.getElementById('modal-confirma');if(c&&!c.classList.contains('off'))return;
  const ds=document.querySelectorAll('.dro-jan[aria-modal="true"],.drp-jan[aria-modal="true"],.dri-gaveta[aria-modal="true"],.dr-modal[aria-modal="true"]');
  const d=ds[ds.length-1];if(!d)return;
  const foc=[...d.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])')]
    .filter(x=>!x.disabled&&x.offsetParent!==null);
  const at=document.activeElement;
  if(!foc.length){e.preventDefault();d.focus();return;}
  const a=foc[0],z=foc[foc.length-1];
  if(!d.contains(at)){e.preventDefault();(e.shiftKey?z:a).focus();}
  else if(e.shiftKey&&(at===a||at===d)){e.preventDefault();z.focus();}
  else if(!e.shiftKey&&at===z){e.preventDefault();a.focus();}
}
if(typeof document!=='undefined'&&document.addEventListener)document.addEventListener('keydown',drTabPreso);

// A área de trabalho cabe na tela: mapa e painel rolam por dentro, o botão do rodapé fica à vista.
// --dr-topo = distância do topo da área até o topo do que rola (medida com a rolagem no início).
function drAjustarAltura(){
  const t=document.querySelector('.dr-trab');if(!t)return;
  let r=t.parentElement;while(r&&r!==document.body&&!/(auto|scroll)/.test(getComputedStyle(r).overflowY))r=r.parentElement;
  const topo=t.getBoundingClientRect().top+(r&&r!==document.body?r.scrollTop:window.scrollY);
  t.style.setProperty('--dr-topo',Math.round(topo)+'px');
  DR.mapa?.resize?.();
}
if(typeof window!=='undefined'&&window.addEventListener)window.addEventListener('resize',()=>{if(document.querySelector('.dr-trab'))drAjustarAltura();});
