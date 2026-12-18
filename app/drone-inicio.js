// Drone: Início (três colunas da esteira, faixa Atenção, busca, nova solicitação). Carregado por index.html depois de drone-previa.js.

// Regras puras do Início: coluna, situação, tempos, cartão e reconciliação (testadas em tests/app/drone_puro.test.js).
function driColuna(sol){
  const g=sol&&sol.geracao;
  if(!g)return'solicitacoes';
  if(g.status==='erro')return'analisar';
  if(g.status==='fila'||g.status==='processando')return'desenvolvimento';
  if(g.status==='pronta')return g.publicar_pedido_em&&!g.publicacao_erro?'desenvolvimento':'analisar';
  return'solicitacoes';
}
// Frase para o leitor de tela quando um cartão chega em A analisar vindo de outra coluna (null: não anuncia).
function driTextoAnuncio(colAntes,colDepois,sol){
  if(colDepois!=='analisar'||!colAntes||colAntes===colDepois)return null;
  const g=sol&&sol.geracao,f=sol&&sol.fazenda,suf=f?`: ${f}.`:'.';
  if(g&&g.status==='erro')return'Erro na geração'+suf;
  if(g&&g.publicacao_erro)return'Erro ao publicar'+suf;
  return'Prévia pronta para conferir'+suf;
}
// Anuncia os cartões que chegaram em A analisar, numa chamada só. Com uma fazenda aberta o Início está oculto: não fala.
function driAnunciarMudancas(colAntes,novos){
  if(DR.cod)return;
  const falas=[];
  DRI_COLUNAS.forEach(c=>novos[c].forEach(n=>{const f=driTextoAnuncio(colAntes.get(n.id),c,n.sol);if(f)falas.push(f);}));
  if(falas.length)drAnunciar(falas.join(' '));
}
// Em curso = a máquina está trabalhando: geração na fila/processando ou publicação pedida e sem erro.
function driEmCurso(g){
  if(!g)return false;
  if(g.status==='fila'||g.status==='processando')return true;
  return g.status==='pronta'&&!!g.publicar_pedido_em&&!g.publicacao_erro;
}
// Ordem de A analisar: erros primeiro; em cada grupo, o mais recente no topo.
function driCompararAnalisar(a,b){
  const erro=x=>{const s=driSituacao(x);return s&&s.cls==='erro'?0:1;};
  const t=x=>Date.parse(x.geracao&&x.geracao.concluido_em)||0;
  return erro(a)-erro(b)||t(b)-t(a);
}
// Texto da ação que fecha o cartão de A analisar (o cartão inteiro abre a fazenda; isto só diz o que vai acontecer).
function driRotuloAcao(sol,editor){
  if(driColuna(sol)!=='analisar')return'';
  if(!editor)return'Ver detalhes →';
  const sit=driSituacao(sol);
  return sit&&sit.cls==='erro'?'Abrir para corrigir →':'Conferir →';
}
function driSituacao(sol){
  const g=sol.geracao;
  if(!g){
    if(sol.status==='aguardando_obstaculos')return{ico:'warning',txt:'Aguardando obstáculos',cls:'aviso'};
    if(sol.status==='aguardando_infestacao')return{ico:'pest_control',txt:'Aguardando infestação',cls:'aviso'};
    if(sol.status==='devolvido')return{ico:'undo',txt:'Devolvido',cls:'aviso'};
    return sol.observacao?{ico:'',txt:sol.observacao,cls:''}:null;
  }
  if(g.status==='fila')return{ico:'schedule',txt:'Na fila',cls:'vivo'};
  if(g.status==='processando')return{ico:'',txt:'Gerando prévia',cls:'vivo'};
  if(g.status==='erro')return{ico:'error',txt:'Erro na geração: '+g.erro,cls:'erro'};
  if(g.status==='pronta'){
    if(g.publicacao_erro&&g.publicar_pedido_em)return{ico:'error',txt:'Erro ao publicar: '+g.publicacao_erro,cls:'erro'};
    if(g.publicar_pedido_em)return{ico:'flight',txt:'Publicando no portal…',cls:'vivo'};
    if(g.alertas>0)return{ico:'report',txt:'Prévia · '+g.alertas+(g.alertas===1?' alerta':' alertas'),cls:'aviso'};
    return{ico:'check_circle',txt:'Prévia · sem alertas',cls:'ok'};
  }
  return sol.observacao?{ico:'',txt:sol.observacao,cls:''}:null;
}
function driDesde(iso,agora){
  if(!iso)return'';
  const s=Math.floor((((agora||new Date())-new Date(iso))/1000));
  if(s<60)return'agora';
  if(s<3600)return Math.floor(s/60)+' min';
  if(s<86400)return Math.floor(s/3600)+' h';
  return Math.floor(s/86400)+' dias';
}
function driQuando(iso,agora){
  if(!iso)return'';
  const a=agora||new Date(), d=new Date(iso);
  const dia=x=>Date.UTC(x.getFullYear(),x.getMonth(),x.getDate());
  const n=Math.round((dia(a)-dia(d))/86400000);
  if(n<=0)return'hoje';
  if(n===1)return'ontem';
  return'há '+n+' dias';
}
function driAndamento(painel){
  return!!(painel&&(painel.solicitacoes||[]).some(x=>{
    const g=x.geracao;
    if(!g)return false;
    return driEmCurso(g);
  }));
}
function driAtencaoItens(painel,chave){
  return(painel&&painel[chave]||[]).map(x=>typeof x==='object'
    ?{cod_faz:x.cod_faz,fazenda:x.fazenda||'',extra:x.pct!=null?x.pct+'%':''}
    :{cod_faz:x,fazenda:'',extra:''});
}
function driCartaoHtml(sol,opts){
  const o=opts||{}, agora=o.agora||new Date();
  const g=sol.geracao||null;
  const col=driColuna(sol), sit=driSituacao(sol);
  const tipo=sol.tipo==='catacao'?'catacao':'normal';
  const cod=Number(sol.cod_faz);
  const emCurso=driEmCurso(g), rotulo=driRotuloAcao(sol,!!o.editor);
  let pe='';
  if(col==='solicitacoes'){
    const dt=sol.data_desejada?'para '+new Date(sol.data_desejada+'T12:00').toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'}):'sem data';
    pe=`<div class="dri-pe"><span>${esc(sol.solicitante||'')} · <span data-quando="${esc(sol.criado_em)}">${esc(driQuando(sol.criado_em,agora))}</span></span><span>${esc(dt)}</span></div>`;
  }else if(col==='desenvolvimento'&&emCurso){
    const desde=g.publicar_pedido_em||g.pedido_em||sol.pedido_em||'';
    pe=`<div class="dri-pe"><span></span><span data-desde="${esc(desde)}">${esc(driDesde(desde,agora))}</span></div>`;
  }else if(col==='analisar'&&!(sit&&sit.cls==='erro')){
    pe=`<div class="dri-pe"><span>gerada há <span data-desde="${esc(g.concluido_em)}">${esc(driDesde(g.concluido_em,agora))}</span></span><span class="dri-acao">${esc(rotulo)}</span></div>`;
  }
  const situ=sit?`<div class="dri-sit${sit.cls?' dri-'+sit.cls:''}">${sit.ico?`<span aria-hidden="true" class="ico">${sit.ico}</span>`:''}<span>${esc(sit.txt)}</span></div>`:'';
  const trilho=emCurso?'<div class="dri-trilho"><i></i></div>':sit&&sit.cls==='erro'?`<div class="dri-acao">${esc(rotulo)}</div>`:'';
  return`<div class="dri-card${sit&&sit.cls==='erro'?' erro':''}" role="button" tabindex="0" data-id="${esc(sol.id)}" data-cod="${cod}" data-tipo="${tipo}" onclick="driAbrirFazenda(${cod},'${tipo}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click();}">
    <div class="dri-l1"><span class="dr-cod">${cod}</span><b>${esc(sol.fazenda)}</b><span class="dri-tipo dri-${tipo==='catacao'?'C':'N'}">${tipo==='catacao'?'Catação':'Normal'}</span></div>
    ${situ}${trilho}${pe}
  </div>`;
}
function driPlano(atuais,novos){
  const ids=l=>new Map(l.map(x=>[x.id,x.ass]));
  const A=ids(atuais), N=ids(novos);
  return{
    remover:atuais.filter(x=>!N.has(x.id)).map(x=>x.id),
    trocar:novos.filter(x=>A.has(x.id)&&A.get(x.id)!==x.ass).map(x=>x.id),
    inserir:novos.filter(x=>!A.has(x.id)).map(x=>x.id)
  };
}

const DRI_COLUNAS=['solicitacoes','desenvolvimento','analisar'];
const DRI_VAZIO={solicitacoes:'Nenhuma solicitação aberta.',desenvolvimento:'Nada sendo gerado agora.',analisar:'Nenhuma prévia esperando conferência.'};
const DRI_ATENCAO=[['incompletas','Normais incompletas','incomplete_circle'],
  ['obstaculos_antigos','com obstáculos de mais de 24 meses','history'],
  ['fora_da_base','com talhões fora da Base','wrong_location']];

// Cria o cartão a partir do HTML das funções puras e guarda a assinatura (para não redesenhar cartão igual).
function driElemento(html,ass){
  const t=document.createElement('div');t.innerHTML=html; // esc-ok
  const el=t.firstElementChild;
  el.dataset.ass=ass;
  return el;
}
function driPodeNova(){return !!(podeEditar('drone')||(EU&&EU.niveis&&EU.niveis.drone==='solicitante'));}

// Reconcilia as três colunas com o painel. Tudo num só Mo.mover: cartão que muda de coluna sai de uma e entra na outra.
function driDesenhar(painel){
  const sec=document.querySelector('#dri .dri-cols');
  if(!sec)return;
  const agora=new Date(), editor=!!podeEditar('drone');
  const t=x=>Date.parse(x)||0;
  const g={solicitacoes:[],desenvolvimento:[],analisar:[]};
  (painel.solicitacoes||[]).forEach(s=>g[driColuna(s)].push(s));
  g.solicitacoes.sort((a,b)=>t(a.criado_em)-t(b.criado_em));
  const pedido=s=>(s.geracao&&s.geracao.pedido_em)||s.pedido_em;
  g.desenvolvimento.sort((a,b)=>t(pedido(a))-t(pedido(b)));
  g.analisar.sort(driCompararAnalisar);
  const porId=new Map(), novos={};
  DRI_COLUNAS.forEach(c=>{
    novos[c]=g[c].map(s=>{const n={id:String(s.id),ass:JSON.stringify(s)+'|'+editor,sol:s};porId.set(n.id,n);return n;});
  });
  const cartao=(lista,id)=>[...lista.children].find(el=>el.dataset.id===id);
  // Coluna de cada cartão antes do redesenho, para anunciar quem chegou em A analisar.
  const colAntes=new Map();
  sec.querySelectorAll('.dri-card').forEach(el=>{const c=el.closest('.dri-col');if(c)colAntes.set(el.dataset.id,c.dataset.col);});
  Mo.mover(sec,()=>{
    DRI_COLUNAS.forEach(c=>{
      const lista=sec.querySelector(`.dri-col[data-col="${c}"] .dri-lista`);
      const alvo=novos[c];
      const atuais=[...lista.children].filter(el=>el.classList.contains('dri-card')).map(el=>({id:el.dataset.id,ass:el.dataset.ass}));
      const p=driPlano(atuais,alvo.map(n=>({id:n.id,ass:n.ass})));
      p.remover.forEach(id=>cartao(lista,id).remove());
      p.trocar.forEach(id=>{const n=porId.get(id);cartao(lista,id).replaceWith(driElemento(driCartaoHtml(n.sol,{editor,agora}),n.ass));});
      p.inserir.forEach(id=>{const n=porId.get(id);lista.appendChild(driElemento(driCartaoHtml(n.sol,{editor,agora}),n.ass));});
      if(alvo.length)lista.querySelectorAll(':scope > .dri-vazio').forEach(e=>e.remove());
      else if(!lista.querySelector(':scope > .dri-vazio'))lista.insertAdjacentHTML('beforeend',`<p class="dri-vazio">${DRI_VAZIO[c]}</p>`); // esc-ok
      let antes=null;
      alvo.forEach(n=>{
        const el=cartao(lista,n.id), quer=antes?antes.nextElementSibling:lista.firstElementChild;
        if(el!==quer)lista.insertBefore(el,quer);
        antes=el;
      });
    });
  });
  DRI_COLUNAS.forEach(c=>{const n=sec.querySelector(`.dri-col[data-col="${c}"] .dri-n`);if(n)n.textContent=novos[c].length;});
  driAnunciarMudancas(colAntes,novos);
  const pub=document.getElementById('dri-pub7');
  if(pub)pub.textContent='Publicadas nos últimos 7 dias: '+(painel.publicadas_7d||0);
  driFaixa(painel);
  const nova=document.getElementById('dri-nova');
  if(nova)nova.hidden=!driPodeNova();
  driTempos();
}

// Contadores da faixa Atenção (zero deixa o botão apagado, mas clicável).
function driFaixa(painel){
  DRI_ATENCAO.forEach(([chave])=>{
    const b=document.querySelector(`.dri-at[data-chave="${chave}"]`);if(!b)return;
    const n=(painel[chave]||[]).length;
    b.querySelector('b').textContent=n;
    b.classList.toggle('dri-zero',n===0);
  });
}

// Tempos decorridos são reescritos no lugar a cada ciclo, sem redesenhar o cartão (o trilho não reinicia).
function driTempos(){
  const agora=new Date();
  document.querySelectorAll('#dri [data-desde]').forEach(el=>{el.textContent=driDesde(el.dataset.desde,agora);});
  document.querySelectorAll('#dri [data-quando]').forEach(el=>{el.textContent=driQuando(el.dataset.quando,agora);});
}

// Atalho "/" (foca a busca) e Esc (limpa a busca). Só com a tela do Drone visível e sem gaveta ou modal aberto.
function driTecla(e){
  const v=document.getElementById('v-drone'), dri=document.getElementById('dri');
  if(!v||!v.classList.contains('on')||!dri||dri.hidden)return;
  if(document.getElementById('dri-fundo')||document.querySelector('.dr-modal-fundo'))return;
  const busca=document.getElementById('dr-busca'), ativo=document.activeElement;
  if(!busca||!ativo)return;
  if(e.key==='/'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!/^(INPUT|TEXTAREA|SELECT)$/.test(ativo.tagName)&&!ativo.isContentEditable){
    e.preventDefault();busca.focus();busca.select();
  }else if(e.key==='Escape'&&ativo===busca){
    busca.value='';document.getElementById('dr-busca-res').innerHTML='';busca.blur();
  }
}

async function droneIniciar(){
  const root=document.getElementById('drone-root');
  if(!root.dataset.pronto){
    // esc-ok
    root.innerHTML=`<div id="dri">
      <header class="dri-cab">
        <div><h1>Drone</h1><p>Projetos de voo por talhão</p></div>
        <div class="dri-busca-wrap">
          <label class="dri-busca"><span aria-hidden="true" class="ico">search</span>
            <input id="dr-busca" placeholder="Buscar fazenda ou código" autocomplete="off" oninput="drBuscar(this.value)">
            <kbd>/</kbd></label>
          <div id="dr-busca-res"></div>
        </div>
        <button class="dri-nova" id="dri-nova" hidden onclick="drNovaSolicitacao()"><span aria-hidden="true" class="ico">add</span>Nova solicitação</button>
      </header>
      <div id="dri-erro" class="dr-err" hidden></div>
      <section class="dri-cols">
        <div class="dri-col" data-col="solicitacoes"><header class="dri-ch"><span aria-hidden="true" class="ico">inbox</span><h2>Solicitações</h2><span class="dri-n">0</span></header><div class="dri-lista"></div></div>
        <div class="dri-col" data-col="desenvolvimento"><header class="dri-ch"><span class="dri-ponto" aria-hidden="true"></span><h2>Em desenvolvimento</h2><span class="dri-n">0</span></header><div class="dri-lista"></div></div>
        <div class="dri-col" data-col="analisar"><header class="dri-ch"><span aria-hidden="true" class="ico">fact_check</span><h2>A analisar</h2><span class="dri-n">0</span></header><div class="dri-lista"></div><p class="dri-pub7" id="dri-pub7"></p></div>
      </section>
      <div class="dri-atencao"><span class="dri-atl">Atenção na base</span>${DRI_ATENCAO.map(([k,txt,ico])=>`<button class="dri-at" data-chave="${k}" onclick="driAtencaoAbrir('${k}')"><span aria-hidden="true" class="ico">${ico}</span><b>0</b> ${txt}</button>`).join('')}
        <a class="dri-ajuda" href="https://github.com/lmalerbo/hub-geotech/blob/main/docs/drone-manual.md" target="_blank" rel="noreferrer"><span aria-hidden="true" class="ico">help</span> Ajuda</a></div>
    </div>
    <div id="dr-trab" hidden>
      <div class="dr-pnl" id="dr-faz"><div class="dr-vazio">Escolha um projeto ou busque uma fazenda</div></div></div>`;
    root.dataset.pronto='1';
    drAnunciar('');   // a região de anúncios existe antes do primeiro aviso
    if(document.addEventListener)document.addEventListener('keydown',driTecla);
    const sec=root.querySelector('.dri-cols');
    Mo.carregando(sec);await drCarregarPainel();Mo.pronto(sec);
    return;
  }
  await drCarregarPainel();
}

// Cada chamada ganha um número: resposta de uma chamada mais antiga que chega depois é descartada.
let driCiclo=0;
async function drCarregarPainel(){
  const erro=document.getElementById('dri-erro'), meu=++driCiclo;
  let painel;
  try{painel=await drRpc('drone_painel');}
  catch(e){
    if(meu!==driCiclo)return;
    if(erro){erro.textContent=e.message;erro.hidden=false;}
    if(!DR.cod&&driAndamento(DR.painel))drPollIniciar(drCarregarPainel,10000);   // erro de rede não mata o polling
    return;
  }
  if(meu!==driCiclo)return;
  DR.painel=painel;
  if(erro)erro.hidden=true;
  driDesenhar(DR.painel);
  if(DR.cod)return;   // com fazenda aberta, o polling é o da fazenda
  if(driAndamento(DR.painel)){if(DR_POLL.fn!==drCarregarPainel)drPollIniciar(drCarregarPainel,10000);}
  else drPollParar();
}

// Abre a área da fazenda no lugar do Início (o Início não é remontado; ao voltar, só recarrega).
// op.obstaculos marca DR.abrirObst: ao desenhar, drAbrirFazenda abre a janela de obstáculos.
function driAbrirFazenda(cod,tipo,op){
  DR.abrirObst=!!(op&&op.obstaculos);
  document.getElementById('dri').hidden=true;
  document.getElementById('dr-trab').hidden=false;
  document.getElementById('dr-busca').value='';
  document.getElementById('dr-busca-res').innerHTML='';
  drPollParar();
  drAbrirFazenda(Number(cod),tipo);
  window.scrollTo(0,0);
}
function driVoltar(){
  droFechar(true);drPollParar();drMapaDescartar();
  DR.cod=null;
  document.getElementById('dri').hidden=false;
  document.getElementById('dr-trab').hidden=true;
  drAnunciar('');
  drCarregarPainel();
}

// Faixa Atenção: gaveta à direita com as fazendas da categoria. X, Esc ou fundo fecham; o foco volta ao botão da faixa.
const DRI_ATENCAO_TIT={incompletas:'Normais incompletas',obstaculos_antigos:'Obstáculos com mais de 24 meses',fora_da_base:'Talhões fora da Base'};
let driFocoAtencao=null;
// Filtra a lista da gaveta por código ou nome (sem acento, sem diferenciar maiúsculas). Texto vazio devolve tudo.
function driFiltrarAtencao(itens,texto){
  const t=String(texto==null?'':texto).trim();
  if(!t)return itens;
  const q=drSemAcento(t);
  return itens.filter(it=>String(it.cod_faz).includes(t)||drSemAcento(it.fazenda).includes(q));
}
function driAtencaoAbrir(chave){
  if(document.getElementById('dri-fundo'))return;
  const itens=driAtencaoItens(DR.painel,chave);
  driFocoAtencao=document.querySelector(`.dri-at[data-chave="${chave}"]`);
  const fundo=document.createElement('div');
  fundo.id='dri-fundo';fundo.className='dri-fundo';
  const busca=itens.length>5?'<div class="dri-gav-b"><input type="search" id="dri-gav-q" class="dri-gav-q" placeholder="Buscar por código ou nome" aria-label="Buscar por código ou nome" autocomplete="off"></div>':'';
  // esc-ok
  fundo.innerHTML=`<aside class="dri-gaveta" id="dri-gaveta" role="dialog" aria-modal="true" aria-labelledby="dri-gav-t">
    <header><h2 id="dri-gav-t">${esc(DRI_ATENCAO_TIT[chave])}</h2><button class="dr-x" id="dri-gav-x" aria-label="Fechar"><span aria-hidden="true" class="ico">close</span></button></header>
    ${busca}<p class="dri-gav-n" id="dri-gav-n" aria-live="polite"></p>
    <div class="dri-gav-l" id="dri-gav-l"></div>
  </aside>`;
  document.body.appendChild(fundo);
  let atual=itens;
  const desenhar=()=>{
    const q=fundo.querySelector('#dri-gav-q'),f=q?q.value:'';
    atual=driFiltrarAtencao(itens,f);
    const filtrando=!!f.trim();
    fundo.querySelector('#dri-gav-n').textContent=filtrando?`${atual.length} de ${itens.length} fazendas`:`${itens.length} ${itens.length===1?'fazenda':'fazendas'}`;
    fundo.querySelector('#dri-gav-l').innerHTML=atual.map((it,i)=>`<button class="dri-linha" data-i="${i}"><span class="dr-cod">${esc(it.cod_faz)}</span><span class="dri-linha-n">${esc(it.fazenda)}</span><span class="dri-linha-x">${esc(it.extra)}</span><span aria-hidden="true" class="ico">chevron_right</span></button>`).join('') // esc-ok
      ||`<p class="dri-vazio">${filtrando?'Nenhuma fazenda com esse código ou nome.':'Nenhuma fazenda nesta lista.'}</p>`;
  };
  desenhar();
  const q=fundo.querySelector('#dri-gav-q');
  if(q)q.oninput=desenhar;
  fundo.onclick=e=>{if(e.target===fundo)driAtencaoFechar();};
  fundo.querySelector('#dri-gav-x').onclick=driAtencaoFechar;
  fundo.querySelector('#dri-gav-l').onclick=e=>{
    const b=e.target.closest('.dri-linha');if(!b)return;
    const it=atual[Number(b.dataset.i)];if(!it)return;
    driAtencaoFechar();
    driAbrirFazenda(it.cod_faz,null,{obstaculos:chave==='obstaculos_antigos'});
  };
  fundo._esc=e=>{if(e.key==='Escape'){e.preventDefault();driAtencaoFechar();}};
  document.addEventListener('keydown',fundo._esc);
  (q||fundo.querySelector('#dri-gav-x')).focus();
}
function driAtencaoFechar(){
  const fundo=document.getElementById('dri-fundo');
  if(!fundo)return;
  document.removeEventListener('keydown',fundo._esc);
  fundo.remove();
  if(driFocoAtencao&&driFocoAtencao.focus)driFocoAtencao.focus();
  driFocoAtencao=null;
}

async function drBuscar(txt){
  const alvo=document.getElementById('dr-busca-res');
  txt=(txt||'').trim();
  if(txt.length<2){alvo.innerHTML='';return;}
  const q=/^\d+$/.test(txt)?sb.from('fazendas').select('cod_faz,nome').eq('cod_faz',Number(txt))
    :sb.from('fazendas').select('cod_faz,nome').ilike('nome',`%${txt}%`).limit(12);
  const {data}=await q;
  alvo.innerHTML=`<div class="dr-grp">${(data||[]).map(f=>`<div class="dr-it" onclick="driAbrirFazenda(${Number(f.cod_faz)})"><span class="dr-cod">${esc(f.cod_faz)}</span><div>${esc(f.nome)}</div></div>`).join('')||'<div class="dr-msg">nenhuma fazenda</div>'}</div>`; // esc-ok
}

async function drCancelar(id){
  const btn=drBotao();
  const motivo=prompt('Motivo do cancelamento:');
  if(motivo===null)return;
  if(!motivo.trim()){alert('Informe o motivo.');return;}
  if(!await confirmar('Cancelar esta solicitação? A prévia aberta, se houver, será descartada.',
                      {titulo:'Cancelar solicitação',ok:'Cancelar solicitação',perigo:true}))return;
  const fim=Mo.ocupado(btn);
  try{
    await drRpc('drone_cancelar',{p_solicitacao_id:id,p_motivo:motivo});
    fim(true);
    await drCarregarPainel();if(DR.cod)await drCarregarFazenda();
  }catch(e){fim(false);drErro(e);alert(e.message);}
}

function drNovaSolicitacao(){
  const fundo=document.createElement('div');fundo.className='dr-modal-fundo';
  // esc-ok
  fundo.innerHTML=`<div class="dr-modal" role="dialog" aria-modal="true" aria-labelledby="drs-t"><h3 id="drs-t">Nova solicitação · projeto Normal</h3>
    <label>Fazenda<input id="drs-busca" placeholder="Nome ou código" autocomplete="off"></label>
    <div id="drs-res"></div><input type="hidden" id="drs-cod">
    <label>Data desejada (opcional)<input type="date" id="drs-data"></label>
    <label>Observação<textarea id="drs-obs" rows="3" placeholder="ex.: completar talhões do bloco norte"></textarea></label>
    <div class="dr-err" id="drs-err"></div>
    <div style="display:flex;gap:8px;margin-top:10px"><button class="dr-btn" id="drs-ok">Enviar solicitação</button>
    <button class="dr-btn2" id="drs-cancela">Cancelar</button></div></div>`;
  document.body.appendChild(fundo);
  const volta=document.activeElement;
  const esc_=e=>{if(e.key==='Escape'){e.preventDefault();fechar();}};
  const fechar=()=>{document.removeEventListener('keydown',esc_);fundo.remove();if(volta&&volta.isConnected)volta.focus();};
  document.addEventListener('keydown',esc_);
  fundo.querySelector('#drs-cancela').onclick=fechar;
  fundo.onclick=e=>{if(e.target===fundo)fechar();};
  fundo.querySelector('#drs-busca').oninput=async e=>{
    const txt=e.target.value.trim();fundo.querySelector('#drs-cod').value='';
    const res=fundo.querySelector('#drs-res');
    if(txt.length<2){res.innerHTML='';return;}
    const q=/^\d+$/.test(txt)?sb.from('fazendas').select('cod_faz,nome').eq('cod_faz',Number(txt))
      :sb.from('fazendas').select('cod_faz,nome').ilike('nome',`%${txt}%`).limit(8);
    const {data}=await q;
    res.innerHTML=(data||[]).map(f=>`<div class="dr-it" data-cod="${f.cod_faz}" data-nome="${esc(f.nome)}"><span class="dr-cod">${f.cod_faz}</span><div>${esc(f.nome)}</div></div>`).join('') // esc-ok
      ||'<div class="dr-msg">nenhuma fazenda</div>';
    res.querySelectorAll('.dr-it').forEach(el=>el.onclick=()=>{
      fundo.querySelector('#drs-cod').value=el.dataset.cod;
      fundo.querySelector('#drs-busca').value=`${el.dataset.cod} · ${el.dataset.nome}`;res.innerHTML='';});
  };
  fundo.querySelector('#drs-ok').onclick=async()=>{
    const v={cod:fundo.querySelector('#drs-cod').value,data:fundo.querySelector('#drs-data').value,
             obs:fundo.querySelector('#drs-obs').value};
    const erro=drValidarSolicitacao(v);
    if(erro){fundo.querySelector('#drs-err').textContent=erro;return;}
    const fim=Mo.ocupado(fundo.querySelector('#drs-ok'));
    try{
      await drRpc('drone_solicitar',{p_cod_faz:Number(v.cod),p_tipo:'normal',p_data_desejada:v.data||null,p_observacao:v.obs||null});
      await fim(true);
      fechar();await drCarregarPainel();driAbrirFazenda(Number(v.cod),'normal');
    }catch(e){fim(false);fundo.querySelector('#drs-err').textContent=e.message;}
  };
  fundo.querySelector('#drs-busca').focus();
}

function drIrFazenda(cod){
  trocar('drone',document.querySelector(`.ni[onclick*="'drone'"]`));
  driAbrirFazenda(Number(cod));
}
