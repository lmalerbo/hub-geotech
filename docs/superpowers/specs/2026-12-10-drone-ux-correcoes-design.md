# Correções de UX do módulo Drone — desenho

**Data:** 10/12/2026 · **Status:** aguardando revisão do Leo
**Depende de:** `2026-12-10-catacao-um-passo-design.md`. Implementar depois dele, no mesmo branch (`feat/catacao-um-passo`).

## Por que

A conferência do módulo, em 10/12, olhou o fluxo por três ângulos:

- **estrutura:** o que fica onde;
- **fluidez:** quantos passos há e onde o usuário trava;
- **dinamismo:** como a tela mostra o que está acontecendo.

A catação em três passos manuais já tem plano próprio. Este desenho cobre o resto.

O problema mais caro é o erro na geração. Hoje o único caminho é descartar, e a montagem inteira se perde: talhões marcados, talhões removidos e shape de ajuste.

## O que muda

| # | Achado | Eixo | Correção | Tarefa |
|---|---|---|---|---|
| 1 | Erro na geração ou na publicação fica em "Em desenvolvimento", junto do que está andando | Estrutura | Vai para "A analisar", no topo | T1 |
| 2 | Cartão de "A analisar" tem dois jeitos de abrir: o cartão inteiro e o botão Conferir | Estrutura | Só o cartão abre; a ação vira o texto "Conferir →" | T1 |
| 3 | "Abrir para corrigir →" aparece para quem só lê | Estrutura | Quem só lê vê "Ver detalhes →" | T1 |
| 4 | Cartão publicando não mostra andamento | Dinamismo | Barra animada e tempo desde o pedido de publicação | T1 |
| 5 | A trilha some na Catação e não tem estado de erro | Estrutura | Trilha de 4 passos nos dois documentos, com ✕ em "Falhou ao gerar" ou "Falhou ao publicar" | T2 |
| 6 | Em consulta, a trilha aparece em "Montar revisão" sem nada em andamento | Estrutura | Quem só lê vê a trilha só com geração ou envio em andamento | T2 |
| 7 | 🔴 Erro descarta a montagem inteira | Fluidez | "Corrigir e gerar de novo" devolve a seleção da tentativa e destaca no mapa os talhões citados no erro | T3 |
| 8 | O erro fica parado: nada no mapa aponta o problema | Dinamismo | O mesmo destaque do item 7, com o mapa enquadrando os talhões | T3 |
| 9 | Motivo obrigatório só é cobrado depois da confirmação | Fluidez | Rótulo "(obrigatório)" e Publicar desabilitado dizendo o que falta | T4 |
| 10 | Alertas da prévia não levam a lugar nenhum | Fluidez | "Ver no mapa" nos alertas de talhão e "Atualizar obstáculos" nos de obstáculos | T4 |
| 11 | As esperas não dizem quanto costumam durar | Dinamismo | Tempo esperado, aviso quando passa do dobro e aviso de agente parado | T5, T6 |
| 12 | Painel publicando vazio | Dinamismo | Passos, tempo decorrido, tempo esperado, revisão e motivo | T6 |
| 13 | O rodapé de Obstáculos mostra só a primeira pendência | Fluidez | Resumo de todas as pendências | T7 |
| 14 | O botão Obstáculos usa sempre o ícone de alerta | Estrutura | Ícone neutro; alerta só quando está velho ou com erro | T7 |
| 15 | A legenda perde "novo nesta prévia" durante a publicação | Estrutura | Aparece em prévia e em publicando (Normal) | T7 |
| 16 | A gaveta "Atenção na base" não tem busca | Fluidez | Busca por código ou nome, sem acento | T7 |
| 17 | Nada é anunciado ao leitor de tela | Dinamismo | Anúncios curtos das mudanças de estado, no painel e no Início | T8 |

## Decisões (para o Leo vetar)

1. **Erros vão para "A analisar", sem renomear a coluna.**
   - É a coluna que o analista abre para trabalhar. O erro fica no topo, antes das prévias.
   - "Em desenvolvimento" passa a ter só o que está andando: fila, processando e publicando.
2. **Trilha de 4 passos nos dois documentos.**
   - Normal: Montar revisão → Gerar prévia → Conferir → Publicado.
   - Catação: Enviar infestação → Gerar prévia → Conferir → Publicado.
   - Na Catação, a leitura dos arquivos ocupa o passo 2 com o nome "Lendo arquivos". Os subpassos continuam no painel, como no plano de catação.
3. **"Corrigir e gerar de novo" descarta sem pedir confirmação.**
   - Nada se perde, porque a seleção volta igual. Se o descarte falhar, a tela não muda e mostra o erro.
   - O botão "Descartar e montar de novo" sai da Normal. Para recomeçar do zero já existe a ação de limpar a seleção.
   - Na Catação, o erro oferece "Enviar outros arquivos" e mantém "Descartar".
4. **Tempo esperado pela mediana.**
   - Geração: mediana das últimas 20 gerações do mesmo tipo (Normal ou Catação).
   - Publicação: mediana das últimas 20 publicações.
   - Com menos de 3 amostras, a frase não aparece.
   - Passando do dobro da mediana, a frase vira "demorando mais que o normal". No dobro exato, ainda não.
5. **Coluna nova `drone_geracoes.pronta_em`.**
   - `concluido_em` não serve para medir a geração, porque a publicação o sobrescreve (`status = 'publicada', concluido_em = now()`).
   - Um gatilho grava `pronta_em` quando a geração fica pronta.
   - A migration preenche o que dá para recuperar: gerações prontas ou descartadas, sem erro e com prévia.
6. **Ícone neutro de Obstáculos: `layers`.**
7. **Busca na gaveta só com mais de 5 fazendas.**
8. **Anúncios para leitor de tela só nas mudanças que o usuário não acabou de causar ou que demoram:** prévia pronta, erro, leitura terminada, falha nos arquivos, publicado e falha ao publicar. Abrir a fazenda não anuncia nada.
   - Arquivo novo quebrado com prévia pronta (previsto no plano de catação) leva a tela de "lendo" direto para a prévia antiga. Por isso, saindo da leitura com o envio em erro, o anúncio é a falha, nunca "prévia pronta".

## Textos fixos

Copiar exatamente.

- **Ação do cartão no Início:** `Abrir para corrigir →`, `Conferir →`, `Ver detalhes →`.
- **Trilha:** `Montar revisão`, `Enviar infestação`, `Gerar prévia`, `Lendo arquivos`, `Gerando prévia`, `Conferir`, `Publicado`, `Publicando`, `Falhou ao gerar`, `Falhou ao publicar`.
- **Painel de erro:**
  - botões `Corrigir e gerar de novo` (Normal), `Enviar outros arquivos` e `Descartar` (Catação);
  - nota depois de voltar: `Corrija os talhões marcados em vermelho e gere de novo: 3, 10.` ou, sem talhões citados, `A seleção da tentativa anterior voltou. Confira e gere de novo.`
- **Publicar:**
  - rótulo `Motivo da revisão (obrigatório)` quando o motivo é exigido;
  - botão desabilitado: `Escreva o motivo para publicar` ou `Espere a leitura dos arquivos`.
- **Alertas:** botões `Ver no mapa` e `Atualizar obstáculos`; linha `Os alertas não impedem publicar.`
- **Esperas:**
  - `Costuma levar cerca de N min.`;
  - `Está demorando mais que o normal (costuma levar cerca de N min).`;
  - N é a mediana em minutos, arredondada, no mínimo 1.
- **Publicação:**
  - passos `Pedido recebido`, `Subindo para o portal`, `Publicado`;
  - topo `Esperando o agente pegar o pedido` ou `O agente está enviando ao portal`;
  - nota `Pode sair desta tela. Quando a publicação terminar, a revisão aparece no portal de downloads.`
- **Rodapé de Obstáculos:**
  - uma pendência de cada tipo: o texto de hoje (`<camada>: falta .shx`, `<camada>: mesmo nome em a.zip e b.zip — renomeie um deles`);
  - várias: `Faltam arquivos em N camadas`, `N camadas com nome repetido`;
  - classes: `Escolha a classe de N camadas` (`1 camada` no singular);
  - as partes separadas por ` · `.
- **Gaveta:** placeholder `Buscar por código ou nome`; contagem `N de M fazendas` enquanto filtra.
- **Anúncios do painel da fazenda:** `Lendo os arquivos.`, `Gerando a prévia.`, `Arquivos lidos. Gerando a prévia.`, `Prévia pronta para conferir.`, `A geração falhou.`, `Falha ao processar os arquivos.`, `Publicando no portal.`, `Falha ao publicar.`, `Revisão publicada no portal.`
- **Anúncios do Início:** `Prévia pronta para conferir: <fazenda>.`, `Erro na geração: <fazenda>.`, `Erro ao publicar: <fazenda>.`

## Correções da própria conferência

- A gaveta "Normais incompletas" já vem ordenada por cobertura, menor primeiro, pelo `drone_painel`. A ordem por código vista na demo era do dado de exemplo. Falta só a busca.
- "Na revisão" no modo consulta era artefato da demo, que marca talhões mesmo com `editar=0`. Corrige-se a demo, não a tela.
- O aviso "Publicando no portal…" sobre o mapa é o rótulo do próprio `Mo.voo`, não um aviso separado.
- As mensagens reais de erro citam os talhões. É isso que permite destacá-los. Exemplos de `drone/montagem.py`:
  - `O shape enviado não cobre os talhões 3, 10.`
  - `Talhões que não existem na Base de hoje: 7.`

## Fora do escopo

- A catação em um passo e a espera da leitura dos arquivos: têm plano próprio.
- Tempo esperado da leitura de arquivos, porque não há histórico confiável da duração dos envios.
- Ação para o alerta "Parte da infestação está fora dos talhões da fazenda e foi descartada.": fica só o texto.
- Mudar o `drone_painel`, os nomes das colunas do Início ou o agente.

## Riscos

- **Duas abas corrigindo o mesmo erro:** "Corrigir e gerar de novo" chama `drone_descartar`, que só aceita geração pronta ou com erro. Se a outra aba já corrigiu, a chamada falha e a tela mostra o erro, como no Descartar de hoje. A seleção não muda e nada se perde.
- **Destaque que não some:** o destaque é limpo ao pedir nova geração, publicar, descartar, trocar de documento e abrir outra fazenda.
- **Gatilho na tabela que o agente atualiza:** o gatilho só preenche `pronta_em`. Não muda outro campo nem bloqueia a atualização.
