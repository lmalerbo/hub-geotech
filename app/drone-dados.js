// Drone: estado (DR), chamadas ao banco e regras puras. Carregado por index.html antes de drone-previa/inicio/fazenda.
// Tela do Drone (spec Parte 2, §5): fila de trabalho + fazenda com mapa por talhão.
const DR={painel:null,cod:null,geo:null,mapa:null,sel:new Map(),rem:new Set(),modoRemover:false,
  doc:'normal',ajusteId:null,info:null,destaque:new Set(),notaCorrecao:null};
const DR_ST={aguardando_obstaculos:'aguardando obstáculos',aguardando_infestacao:'aguardando infestação',
  solicitado:'solicitado',em_elaboracao:'em elaboração',devolvido:'devolvido'};
const DR_COR={normal:'#a0694b',catacao:'#5b8c5a',sel:'#5b6ee8',rem:'#c23b3b',sem:'#e9ebef',fora:'#d4890a',destaque:'#b02a2a'};

// Movimento (app/motion.js). Os botões do Drone chamam as funções sem passar o
// botão; ele é pego do evento do clique — antes de qualquer await/prompt, que
// apagam window.event.
function drBotao(){const e=window.event;return e&&e.target&&e.target.closest?e.target.closest('button'):null;}

async function drRpc(nome,args){
  const {data,error}=await sb.rpc(nome,args||{});
  if(error)throw new Error(error.message);
  return data;
}

function drPodeGerarCatacao(sol){return !!sol&&['solicitado','em_elaboracao'].includes(sol.status);}
function drNomeSeguro(nome){
  return String(nome).normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^A-Za-z0-9._-]/g,'_').replace(/\.\./g,'__');
}
// Nome sem pasta (aceita / e \) e sem a última extensão; ext em minúscula, sem ponto.
function drPartesNome(nome){
  const f=String(nome).split(/[\\/]/).pop();const i=f.lastIndexOf('.');
  return i>0?{base:f.slice(0,i),ext:f.slice(i+1).toLowerCase()}:{base:f,ext:''};
}
// Mesma regra de drone/insumos.py::classe_pelo_nome.
function drClassePeloNome(nome){
  const s=drSemAcento(drPartesNome(nome).base);
  const m=s.match(/(\d+)\s*m(?![a-z])/)||s.match(/(\d+)$/);
  const n=m?Number(m[1]):null;
  return [15,25,50].includes(n)?n:null;
}
function drNomeComClasse(classe,nome){
  const p=drPartesNome(nome);
  return `${classe}m_${drNomeSeguro(p.base)}${p.ext?'.'+p.ext:''}`;
}
const DR_EXT_SHAPE=['shp','shx','dbf','prj','cpg'];
const DR_EXT_OBRIG=['shp','shx','dbf','prj'];
// Agrupa os arquivos por nome-base (sem diferenciar maiúsculas). Ignora o que não é de shape e o repetido.
function drAgruparArquivos(arquivos){
  const vistos=new Set(),mapa=new Map();
  (arquivos||[]).forEach((a,indice)=>{
    const {base,ext}=drPartesNome(a.nome);
    if(!DR_EXT_SHAPE.includes(ext))return;
    const dup=`${a.origem}|${a.nome}|${a.tamanho}`;
    if(vistos.has(dup))return;vistos.add(dup);
    const chave=drNomeSeguro(base).toLowerCase();
    let g=mapa.get(chave);
    if(!g){g={chave,base,origens:[],partes:{},nomes:{},repetida:false,itens:[]};mapa.set(chave,g);}
    if(!g.origens.includes(a.origem))g.origens.push(a.origem);
    if(ext in g.partes)g.repetida=true;else{g.partes[ext]=indice;g.nomes[ext]=a.nome;}
    g.itens.push(a);
  });
  return [...mapa.values()].map(g=>{
    const shp=g.itens.find(a=>drPartesNome(a.nome).ext==='shp')||g.itens[0];
    return{chave:g.chave,base:g.base,origens:g.origens,partes:g.partes,nomes:g.nomes,
      falta:DR_EXT_OBRIG.filter(e=>!(e in g.partes)),
      classe:drClassePeloNome(shp.nome),
      conflito:g.origens.length>1||g.repetida};
  });
}
// Minúsculas, sem acento: base das comparações de nome e da busca.
function drSemAcento(s){return String(s==null?'':s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();}
// Texto de conflito de uma camada (mesmo nome em mais de uma origem).
function drMotivoConflito(g){
  const orig=[...new Set(g.origens.map(o=>o||'arquivo solto'))].join(' e ');
  return `${g.base}: mesmo nome em ${orig} — renomeie um deles`;
}
// Tudo que ainda impede o envio de Obstáculos, numa linha só.
function drResumoPendencias(grupos,escolhas){
  const partes=[];
  const faltam=grupos.filter(g=>g.falta.length);
  if(faltam.length===1)partes.push(`${faltam[0].base}: falta ${faltam[0].falta.map(e=>'.'+e).join(', ')}`);
  else if(faltam.length>1)partes.push(`Faltam arquivos em ${faltam.length} camadas`);
  const conflitos=grupos.filter(g=>g.conflito);
  if(conflitos.length===1)partes.push(drMotivoConflito(conflitos[0]));
  else if(conflitos.length>1)partes.push(`${conflitos.length} camadas com nome repetido`);
  const semClasse=grupos.filter(g=>![15,25,50].includes((escolhas||{})[g.chave])).length;
  if(semClasse)partes.push(`Escolha a classe de ${semClasse} ${semClasse===1?'camada':'camadas'}`);
  return partes.join(' · ');
}
function drIconeObstaculos(tom){return tom==='proc'?'progress_activity':(tom==='velho'||tom==='erro')?'warning':'layers';}
// "Novo nesta prévia" na legenda: só na Normal, com prévia pronta ou publicando. est nunca é 'consulta'.
function drMostraNovo(est,doc){return doc==='normal'&&(est==='previa'||est==='publicando');}
// Escolhas: {[chave]: 15|25|50}. Não sobe nada; só diz o que enviar e o que falta.
function drPlanoEnvio(grupos,escolhas){
  const falhar=motivo=>({pronto:false,motivo,arquivos:[],resumo:motivo});
  if(!grupos.length)return falhar('Nenhuma camada para enviar.');
  for(const g of grupos)if(g.falta.length)return falhar(`${g.base}: falta ${g.falta.map(e=>'.'+e).join(', ')}`);
  for(const g of grupos)if(g.conflito)return falhar(drMotivoConflito(g));
  if(grupos.some(g=>![15,25,50].includes((escolhas||{})[g.chave])))return falhar('Escolha a classe de todas as camadas.');
  const arquivos=[],contagem={};
  for(const g of grupos){
    const cl=escolhas[g.chave];contagem[cl]=(contagem[cl]||0)+1;
    for(const e of ['shp','shx','dbf','prj','cpg'])if(e in g.partes)
      arquivos.push({indice:g.partes[e],nome:drNomeComClasse(cl,g.nomes[e])});
  }
  const txt=Object.keys(contagem).map(Number).sort((a,b)=>a-b)
    .map(c=>`${c} m${contagem[c]>1?` (${contagem[c]} camadas juntas)`:''}`).join(', ');
  const resumo=`Vai criar uma versão nova de ${txt}. Classes que não aparecem aqui continuam como estão.`;
  return{pronto:true,motivo:null,arquivos,resumo};
}
function drDicaClasse(sugerida,escolhida){
  if(escolhida==null)return{texto:'escolha a classe',tom:'aviso'};
  return escolhida===sugerida?{texto:'pelo nome do arquivo',tom:''}:{texto:'trocada por você',tom:''};
}
// Cartões das três classes (15, 25, 50), sempre nessa ordem.
function drCartoesObst(obst,hoje,meses=24){
  const limite=new Date(hoje);limite.setMonth(limite.getMonth()-meses);
  return [15,25,50].map(c=>{
    const o=(obst||[]).find(v=>v.classe_m===c);
    if(!o)return{classe:c,desc:DR_OBS_DESC[c],texto:'sem cadastro',velho:false};
    const enviado=new Date(o.enviado_em);
    const data=enviado.toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit',year:'numeric'});
    const velho=enviado<limite;
    return{classe:c,desc:DR_OBS_DESC[c],velho,
      texto:`v${o.versao} · ${data} · ${velho?`mais de ${meses} meses`:`${o.n_feicoes} feições`}`};
  });
}

function drPodeCancelar(sol,ger,eu){
  if(!sol||!eu)return false;
  const ocupado=ger&&(ger.status==='processando'||drPublicando(ger));
  if(ocupado)return false;
  if(podeEditar('drone'))return true;
  return sol.solicitante_id===eu.id&&!ger;            // solicitante: só a própria e antes da prévia
}

function drSolGer(info,doc){
  const sol=(info.sols||[]).find(s=>s.tipo===doc)||null;
  const ger=sol?(info.ger||[]).find(g=>g.solicitacao_id===sol.id)||null:null;
  return{sol,ger};
}
function drAtual(){return drSolGer(DR.info,DR.doc);}
// Último envio de infestação da solicitação aberta (null sem solicitação: envio de outra solicitação não vale).
function drEnvioCatacao(){const {sol}=drAtual();return sol?drUltimoEnvio(DR.info.envios,'infestacao',sol.id):null;}

function drValidarSolicitacao(v){
  if(!v.cod)return'Escolha a fazenda.';
  if(v.data){const hoje=new Date();hoje.setHours(0,0,0,0);if(new Date(v.data+'T12:00')<hoje)return'A data desejada já passou.';}
  return null;
}

// ── obstáculos no mapa (objeto + buffer da classe) ──────────────────────
const DR_OBS_COR={15:'#2e7d32',25:'#e0a100',50:'#c62828'};
const DR_OBS_DESC={15:'árvore isolada',25:'rede de energia padrão',50:'alta tensão, sede, APP, rodovia…'};

function drRotuloShape(envio){
  if(!envio)return'Enviar shape de ajuste';
  if(envio.status==='erro')return'Erro no shape — enviar outro';
  if(envio.status==='ok')return'Shape enviado ✓ (trocar)';
  return'Shape em processamento…';
}

// Por que "Gerar prévia" (Normal) ainda não pode ser usado por causa do shape de ajuste; null = pode.
// talhoesShape: talhões marcados com fonte shape; ev: o envio de ajuste (null se não há).
function drBloqueioShape(talhoesShape,ev,naoCobertos=[]){
  if(!talhoesShape||!talhoesShape.length)return null;
  if(!ev)return'Envie o shape de ajuste para gerar a prévia.';
  if(ev.status==='erro')return'O shape de ajuste deu erro. Envie outro para gerar a prévia.';
  if(ev.status==='ok'){
    if(naoCobertos.length)return'Resolva os talhões que o shape não cobre.';
    return null;
  }
  return'Aguardando a leitura do shape de ajuste…';
}

// Todos os talhões da Base (sem_projeto + com_projeto) entram na seleção.
// Quem já estava mantém a fonte; novos entram como 'sistema'.
// rem perde os talhões que entraram em sel.
function drTodosTalhoes(geo,sel,rem){
  const talhoes=(geo.features||[]).filter(f=>f.properties.camada==='talhao'&&['sem_projeto','com_projeto'].includes(f.properties.status));
  const novaSel=new Map(sel);
  for(const f of talhoes){
    const n=f.properties.talhao;
    if(!novaSel.has(n))novaSel.set(n,'sistema');
  }
  const novaRem=new Set(rem);
  for(const n of novaSel.keys())novaRem.delete(n);
  return{sel:novaSel,rem:novaRem};
}

// Devolve 'sistema' se todos são sistema, 'shape' se todos são shape, null se vazio ou misturado.
function drFonteDeTodos(sel){
  if(!sel.size)return null;
  let fonte=null;
  for(const f of sel.values()){
    if(fonte===null)fonte=f;
    else if(fonte!==f)return null;
  }
  return fonte;
}

// Talhões de sel com fonte 'shape' que não estão em ev.talhoes_cobertos.
// Só vale se ev.status==='ok' e talhoes_cobertos for array; senão [].
function drNaoCobertos(sel,ev){
  if(!ev||ev.status!=='ok'||!Array.isArray(ev.talhoes_cobertos))return[];
  const cobertos=new Set(ev.talhoes_cobertos);
  const nao=[];
  for(const [n,f] of sel)if(f==='shape'&&!cobertos.has(n))nao.push(n);
  return nao.sort((a,b)=>a-b);
}

// Remove 'nao' de sel; com 'tirar', os de status 'com_projeto' vão para rem.
function drResolverNaoCobertos(sel,rem,nao,props,acao){
  const novaSel=new Map(sel);
  const novaRem=new Set(rem);
  for(const n of nao)novaSel.delete(n);
  if(acao==='tirar'){
    for(const n of nao){
      const p=props.get(n);
      if(p?.status==='com_projeto')novaRem.add(n);
    }
  }
  return{sel:novaSel,rem:novaRem};
}

// Envios vêm do mais novo para o mais antigo: o primeiro do tipo é o que vale.
// O cliente do Supabase devolve {data:null,error} em vez de lançar: sem isto, uma queda vira "lista vazia".
function drSemErro(r){if(r&&r.error)throw new Error(r.error.message||'Falha ao ler o banco.');return r;}
// solId (opcional): só envios daquela solicitação; null = sem solicitação aberta, então nenhum envio vale.
function drUltimoEnvio(envios,tipo,solId){return (envios||[]).find(e=>e.tipo===tipo&&(solId===undefined||e.solicitacao_id===solId))||null;}
// Envio em fila/processando há mais de 2 h: o agente provavelmente está fora. Não segura mais a janela.
const DR_ENVIO_TRAVA_H=2;
function drEnvioTravado(e,agora=new Date()){
  if(!e||!['fila','processando'].includes(e.status)||!e.enviado_em)return false;
  return new Date(agora)-new Date(e.enviado_em)>DR_ENVIO_TRAVA_H*36e5;
}

// Envio ainda andando (fila/processando) e não travado: é o que mostra "lendo os arquivos" e segura a geração manual.
function drEnvioPendente(e,agora=new Date()){return !!e&&['fila','processando'].includes(e.status)&&!drEnvioTravado(e,agora);}
// Envio de infestação que falhou, ou foi lido mas trouxe aviso (envio ok com erro), e é mais novo que a geração
// mostrada: é o que o analista precisa ver, senão a prévia/erro antigo parece ser do arquivo novo. Senão null.
function drErroEnvioVisivel(env,ger){
  if(!env||!env.erro||!['erro','ok'].includes(env.status))return null;
  if(ger&&ger.pedido_em&&env.enviado_em&&new Date(env.enviado_em)<=new Date(ger.pedido_em))return null;
  return env;
}

// Muda quando alguma classe ganha versão nova: aí o desenho guardado (DR.obstGeo) não vale mais.
function drAssinaturaObst(obst){return (obst||[]).map(o=>o.classe_m+':'+o.versao).sort().join('|');}

// ── motor de atualização (spec §4) ───────────────────────────────────────
// JSON das partes que alimentam cada pedaço da tela. Parte com a mesma
// assinatura do ciclo anterior não é redesenhada (fim do pisca-pisca).
function drAssinaturas(info,geo,doc){
  const tal=(geo.features||[]).filter(f=>f.properties.camada==='talhao');
  const envios=(info.envios||[]).map(({enviado_em,...e})=>e);
  const {sol,ger}=drSolGer(info,doc),card=(DR.painel?.solicitacoes||[]).find(c=>sol&&c.id===sol.id);
  const envInf=sol?drUltimoEnvio(info.envios,'infestacao',sol.id):null,agora=new Date();   // o que muda com o relógio entra na assinatura pelo resultado
  return{
    cab:JSON.stringify([info.faz,doc,geo.normal,geo.catacao,geo.cobertura_pct,
      tal.map(f=>[f.properties.talhao,f.properties.status,f.properties.area_ha]),drChipObstaculos(info.obst,info.envios,new Date())]),
    painel:JSON.stringify([doc,geo.normal&&geo.normal.revisao,info.sols,info.ger,envios,info.obst,info.revs,DR.ajusteId,DR.modoRemover,
      drEnvioPendente(envInf,agora),drAgenteParado(info.agente,agora),info.origem||null]),
    etapas:JSON.stringify([doc,sol&&sol.id,ger&&[ger.status,ger.publicar_pedido_em,ger.publicacao_erro],drContextoSol(card),drEstadoPainel({doc,sol,ger,edita:true,env:envInf,agora})]),
    obst:drAssinaturaObst(info.obst),
    mapa:JSON.stringify([doc,geo.features])};
}
// O que o mapa pinta: na conferência (est 'previa'), o preenchimento é a prévia da geração atual e a
// aplicação vigente vira só contorno, para comparar; fora dela, a vigente como sempre.
// previa = {gerId, feature} carregado de hub.drone_previa_geom (feature null = prévia sem área).
function drCamadasAplicacao(geo,doc,est,previa,gerId){
  const vigente=(geo.features||[]).filter(f=>f.properties.camada===doc),fc=fs=>({type:'FeatureCollection',features:fs});
  if(est!=='previa'||!previa||previa.gerId!==gerId)return{apl:fc(vigente),vig:fc([])};
  return{apl:fc(previa.feature?[previa.feature]:[]),vig:fc(vigente)};
}
function drPartesMudadas(antes,agora){return Object.keys(agora).filter(k=>!antes||antes[k]!==agora[k]);}
function drRespostaValida(codPedido,codAtual){return codPedido===codAtual;}
function drOcupado(info,ger){
  return !!((ger&&(['fila','processando'].includes(ger.status)||drPublicando(ger)))
    ||(info.envios||[]).some(e=>e.status==='fila'||e.status==='processando'));
}
// Talhões que pulsam no mapa enquanto a prévia é gerada (Catação não tem escopo: só a varredura).
function drTalhoesGerando(ger){
  if(!ger||!['fila','processando'].includes(ger.status))return[];
  return((ger.escopo&&ger.escopo.incluir)||[]).map(i=>i.talhao);
}

// ── área da fazenda (S4) ──
const drPublicando=ger=>!!(ger&&ger.publicar_pedido_em&&!ger.publicacao_erro);
// Trilha de 4 passos, igual nos dois documentos. est = estado do processo (drEstadoPainel com edita:true);
// edita diz só se quem olha pode editar (quem só lê vê a trilha apenas com algo em andamento).
function drEtapas({doc,est,ger,edita}){
  const titulos=[doc==='catacao'?'Enviar infestação':'Montar revisão','Gerar prévia','Conferir','Publicado'];
  const falhaPub=est==='previa'&&!!(ger&&ger.publicacao_erro);
  const erro=est==='erro'||falhaPub;
  let ativa=0;
  if(['lendo','gerando','erro'].includes(est))ativa=1;
  else if(est==='publicando'||falhaPub)ativa=3;
  else if(est==='previa')ativa=2;
  if(est==='erro')titulos[1]='Falhou ao gerar';
  else if(est==='lendo')titulos[1]='Lendo arquivos';
  else if(est==='gerando')titulos[1]='Gerando prévia';
  else if(est==='publicando')titulos[3]='Publicando';
  if(falhaPub)titulos[3]='Falhou ao publicar';
  return{mostra:!!edita||!['montando','catacao'].includes(est),ativa,erro,ocupado:['lendo','gerando','publicando'].includes(est),titulos};
}
// env = último envio de infestação da solicitação (catação em um passo): enquanto é lido, o painel fica em 'lendo'.
function drEstadoPainel({doc,sol,ger,edita,env,agora}){
  if(!edita)return'consulta';
  if(drPublicando(ger))return'publicando';
  if(doc==='catacao'&&drEnvioPendente(env,agora||new Date()))return'lendo';
  if(ger){
    if(ger.status==='fila'||ger.status==='processando')return'gerando';
    if(ger.status==='erro')return'erro';
    if(ger.status==='pronta')return'previa';
  }
  return doc==='catacao'?'catacao':'montando';
}
// ── catação em um passo: regras da tela ──
const DR_AGENTE_PARADO_MIN=10;
// 1 lendo os arquivos, 2 gerando, 3 pronta (a leitura em andamento vale primeiro: a prévia velha ainda aparece enquanto isso).
function drPassosCatacao({env,ger,agora}){
  const titulos=['Lendo os arquivos','Gerando a prévia','Pronta para conferir'];
  if(drEnvioPendente(env,agora||new Date()))return{atual:1,titulos};
  if(ger&&ger.status==='pronta')return{atual:3,titulos};
  if(ger&&['fila','processando'].includes(ger.status))return{atual:2,titulos};
  return{atual:1,titulos};
}
function drPodeGerarManual(sol,env,agora){return drPodeGerarCatacao(sol)&&!drEnvioPendente(env,agora||new Date());}
// Hora (HH:MM) do último sinal do agente se ele está calado há mais de 10 min; senão null.
function drAgenteParado(ultimoCicloIso,agora){
  if(!ultimoCicloIso)return null;
  const t=new Date(ultimoCicloIso).getTime();
  if(isNaN(t))return null;
  if(new Date(agora||new Date())-t<DR_AGENTE_PARADO_MIN*6e4)return null;
  return drHora(ultimoCicloIso);
}
// Texto do aviso antes de enviar arquivos novos por cima de uma prévia (null: não há o que avisar).
function drConfirmacaoSubstituir(ger,rev){
  if(!ger||drPublicando(ger))return null;
  const fim=' Ela será descartada quando os arquivos novos forem lidos. Se os arquivos derem erro, ela continua.';
  if(ger.status==='pronta')return`Existe uma prévia esperando conferência (Rev${rev}).`+fim;
  if(ger.status==='fila'||ger.status==='processando')return`Existe uma prévia sendo gerada (Rev${rev}).`+fim;
  return null;
}
function drOrigemPrevia(inf,substituida){
  const l=[['Arquivos',inf.arquivo_origem||'—'],['Enviado em',drQuando(inf.enviado_em)],['Manchas',String(inf.n_feicoes??'—')]];
  if(substituida&&substituida.concluido_em)l.push(['Substituiu','a prévia de '+drQuando(substituida.concluido_em)]);
  return l;
}
function drDataCurta(iso){return new Date(iso).toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit',year:'2-digit'});}
function drChipObstaculos(obst,envios,hoje,meses=24){
  const ult=drUltimoEnvio(envios,'obstaculos');
  if(drEnvioTravado(ult,hoje))return{texto:'envio parado',tom:'velho'};
  if(ult&&['fila','processando'].includes(ult.status))return{texto:'processando envio…',tom:'proc'};
  if(ult&&ult.status==='erro')return{texto:'erro no último envio',tom:'erro'};
  const o=obst||[];if(!o.length)return{texto:'sem cadastro',tom:'velho'};
  const limite=new Date(hoje);limite.setMonth(limite.getMonth()-meses);
  const datas=o.map(v=>new Date(v.enviado_em)),recente=new Date(Math.max(...datas));
  return{texto:`${o.length} classe${o.length>1?'s':''} · ${drDataCurta(recente)}`,tom:datas.some(d=>d<limite)?'velho':'ok'};
}
function drForaDaBase(geo){
  return((geo&&geo.features)||[]).filter(f=>f.properties.camada==='talhao'&&f.properties.status==='fora_da_base').map(f=>f.properties.talhao);
}
// Marca os talhões fora da Base para sair, uma vez por montagem: o que o analista desmarcar não volta no ciclo seguinte.
function drMarcarForaDaBase(geo,est,rem,marcado){
  if(marcado||est!=='montando')return !!marcado;
  drForaDaBase(geo).forEach(n=>rem.add(n));
  return true;
}
// Área sobreposta (talhão antigo sobre os novos): cada ferramenta pula o talhão que ela não aceita.
function drTalhaoDoClique(feats,remover){
  const ignora=remover?'sem_projeto':'fora_da_base';
  return(feats.find(f=>f.properties.status!==ignora)||feats[0]).properties;
}
// Fazenda que saiu inteira da Base: não há revisão possível, só encerrar o projeto.
function drPodeEncerrar(geo,edita){
  const tal=(geo.features||[]).filter(f=>f.properties.camada==='talhao');
  return !!(edita&&(geo.normal||geo.catacao)&&tal.every(f=>f.properties.status==='fora_da_base'));
}
function drEscopo(sel,rem,ajusteId){
  const inc=[...sel].sort((a,b)=>a[0]-b[0]);
  if(inc.some(([,f])=>f==='shape')&&!ajusteId)throw new Error('Envie o shape de ajuste antes de gerar.');
  return{incluir:inc.map(([t,f])=>f==='shape'?{talhao:t,fonte:'shape',envio_id:ajusteId}:{talhao:t,fonte:'sistema'}),
    remover:[...rem].sort((a,b)=>a-b)};
}
// Erro de geração: de volta à montagem sem perder o que foi escolhido.
// Números dos talhões que a mensagem de erro cita; [] para qualquer outra mensagem.
function drTalhoesDoErro(msg){
  const m=/(?:não cobre os talhões |Talhões que não existem na Base de hoje: )(\d+(?:, \d+)*)/.exec(msg||'');
  return m?m[1].split(', ').map(Number):[];
}
// Inverso de drEscopo: a seleção da montagem a partir do escopo de uma geração (nulo vira tudo vazio).
function drSelecaoDoEscopo(escopo){
  const inc=(escopo&&escopo.incluir)||[],shape=inc.find(i=>i.fonte==='shape');
  return{sel:new Map(inc.map(i=>[i.talhao,i.fonte])),rem:new Set((escopo&&escopo.remover)||[]),ajusteId:shape?shape.envio_id:null};
}
// Caixa [[x0,y0],[x1,y1]] dos talhões pedidos (Polygon e MultiPolygon); null se nenhum está no mapa.
function drLimitesTalhoes(geo,talhoes){
  const alvo=new Set(talhoes);let b=null;
  const ponto=([x,y])=>{b=b?[[Math.min(b[0][0],x),Math.min(b[0][1],y)],[Math.max(b[1][0],x),Math.max(b[1][1],y)]]:[[x,y],[x,y]];};
  const anda=c=>typeof c[0]==='number'?ponto(c):c.forEach(anda);
  ((geo&&geo.features)||[]).filter(f=>f.properties.camada==='talhao'&&alvo.has(f.properties.talhao)).forEach(f=>anda(f.geometry.coordinates));
  return b;
}
function drNotaCorrecao(talhoes){
  return talhoes.length?'Corrija os talhões marcados em vermelho e gere de novo: '+talhoes.join(', ')+'.'
    :'A seleção da tentativa anterior voltou. Confira e gere de novo.';
}
// Mesma regra de drone_publicar_pedido: só cobra motivo quando a Normal já tem revisão Normal.
function drMotivoObrigatorio(doc,revs){return doc==='normal'&&(revs||[]).some(r=>r.documento==='normal');}
// Por que o Publicar está travado (texto do próprio botão); null quando pode publicar.
function drBloqueioPublicar({motivoObrigatorio,motivo,envioPendente}){
  if(envioPendente)return'Espere a leitura dos arquivos';
  if(motivoObrigatorio&&!String(motivo||'').trim())return'Escreva o motivo para publicar';
  return null;
}
// O que um alerta da prévia pede: ver talhão no mapa (testado antes) ou atualizar obstáculos; resto fica só como aviso.
function drAcaoAlerta(texto){
  const t=String(texto||''),m=/^Talhão (\d+)/.exec(t);
  if(m)return{tipo:'talhoes',talhoes:[Number(m[1])]};
  if(/obstáculo/i.test(t))return{tipo:'obstaculos'};
  return null;
}
function drIndicadoresPrevia(resumo,vigente,doc){
  const n=x=>typeof x==='number'?x:null,r=resumo||{},v=vigente||{},normal=doc==='normal';
  const area=n(r.aplicacao_ha),antes=n(v.area_ha);
  return{area,deltaArea:area!=null&&antes!=null?area-antes:null,cob:normal?n(r.cobertura_pct):null,cobAntes:normal?n(v.cobertura_pct):null};
}
function drSituacaoTalhao(p){return p.status==='sem_projeto'?'sem projeto':'refazer Rev'+p.desde_rev;}
function drDecorrido(desde,agora){
  if(!desde)return'';
  const s=Math.max(0,Math.floor((agora-Date.parse(desde))/1000));
  if(s<60)return s+' s';
  if(s<3600)return`${Math.floor(s/60)} min ${s%60} s`;
  return`${Math.floor(s/3600)} h ${String(Math.floor(s%3600/60)).padStart(2,'0')} min`;
}
// Tempo esperado da espera, a partir da mediana das últimas (segundos). Sem histórico: sem frase.
function drTextoEspera(decorridoSeg,tipicoSeg){
  if(!(tipicoSeg>0))return'';
  const n=Math.max(1,Math.round(tipicoSeg/60));
  return decorridoSeg>2*tipicoSeg?`Está demorando mais que o normal (costuma levar cerca de ${n} min).`:`Costuma levar cerca de ${n} min.`;
}
// Frase que o leitor de tela ouve quando o estado do processo muda (null: não anuncia).
// envioErro: o último envio de infestação da solicitação tem erro (a prévia antiga pode continuar na tela).
function drTextoTransicao(de,para,envioErro){
  if(!de||de===para)return null;
  if(de==='lendo'&&envioErro)return'Falha ao processar os arquivos.';
  if(para==='lendo')return'Lendo os arquivos.';
  if(para==='gerando')return de==='lendo'?'Arquivos lidos. Gerando a prévia.':'Gerando a prévia.';
  if(para==='previa')return de==='publicando'?'Falha ao publicar.':'Prévia pronta para conferir.';
  if(para==='erro')return'A geração falhou.';
  if(para==='publicando')return'Publicando no portal.';
  if((para==='montando'||para==='catacao')&&de==='publicando')return'Revisão publicada no portal.';
  return null;
}
// Passos da publicação (1 = pedido recebido, 2 = o agente já está subindo para o portal).
function drPassosPublicacao(ger){
  return{atual:ger&&ger.publicacao_iniciada_em?2:1,titulos:['Pedido recebido','Subindo para o portal','Publicado']};
}
// Desde quando a tela espera o agente: o pedido de gerar ou o de publicar (null: não é uma espera).
function drInicioEspera(est,ger){
  if(!ger)return null;
  if(est==='gerando')return ger.pedido_em||null;
  if(est==='publicando')return ger.publicar_pedido_em||null;
  return null;
}
function drContextoSol(c){
  if(!c)return'';
  const p=['Solicitação'+(c.solicitante?' de '+c.solicitante:'')];
  if(c.observacao)p.push(`“${c.observacao}”`);
  if(c.data_desejada)p.push('para '+new Date(c.data_desejada+'T12:00').toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'}));
  return p.join(' · ');
}
function drCamadasEnvio(env){
  return[...new Set(((env&&env.arquivos)||[]).map(a=>a.split('/').pop().replace(/\.[^.]+$/,'')))];
}

// Extensões aceitas ao arrastar arquivos para o painel do Drone (sem diferenciar maiúscula).
const DR_EXT_ACEITAS=['.shp','.shx','.dbf','.prj','.cpg','.zip'];
function drArquivosAceitos(nomes){return nomes.filter(n=>DR_EXT_ACEITAS.some(x=>n.toLowerCase().endsWith(x)));}
// Polling único (spec §4): um timer só. Pausa com a aba oculta ou fora da view
// do Drone e retoma ao voltar. O callback roda uma vez; quem quer continuar chama drPollIniciar de novo.
const DR_POLL={t:null,fn:null,ms:0,fora:false};
function drPollAgendar(){
  clearTimeout(DR_POLL.t);DR_POLL.t=null;
  if(!DR_POLL.fn||DR_POLL.fora||document.visibilityState==='hidden')return;
  DR_POLL.t=setTimeout(()=>{DR_POLL.t=null;const f=DR_POLL.fn;DR_POLL.fn=null;f();},DR_POLL.ms);
}
function drPollIniciar(fn,ms){DR_POLL.fn=fn;DR_POLL.ms=ms;drPollAgendar();}
function drPollParar(){clearTimeout(DR_POLL.t);DR_POLL.t=null;DR_POLL.fn=null;}
function drPollVisivel(naTela){DR_POLL.fora=!naTela;drPollAgendar();}
if(document.addEventListener)document.addEventListener('visibilitychange',drPollAgendar);
