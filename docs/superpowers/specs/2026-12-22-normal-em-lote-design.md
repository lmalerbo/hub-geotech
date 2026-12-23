# Normal em lote (Drone)

Data: 2026-12-22. Aprovado pelo Leo na conversa ("pode seguir assim, decidir na hora pelo painel").

## Intenção

Na montagem do projeto Normal, hoje tudo é feito talhão a talhão: o botão "Sem projeto" marca só os talhões
que não têm projeto, e a fonte (Sistema ou Shape) se escolhe linha a linha. O caso que motivou o pedido é o do
Igor na fazenda 10003: apagar o projeto atual e subir um feito fora do Hub. Hoje isso exige clicar em cada
talhão e trocar a fonte de cada um.

O objetivo é marcar todos os talhões e escolher a fonte de todos de uma vez. Com Shape, o painel avisa antes
de gerar quais talhões o shape não cobre, e a pessoa decide na hora o que fazer com eles.

## Objetivos

- Botão "Todos" nas ferramentas do mapa, ao lado de "Sem projeto".
- "Fonte de todos: Sistema | Shape" no painel, acima da lista "Incluir ou refazer".
- Aviso de cobertura antes de gerar, com a decisão no painel.

## Fora do escopo

- Aviso de cobertura parcial. Uma lasca de 1 m² ou mais conta como coberta, igual ao agente.
- Descontar obstáculos de talhão em Shape. O shape entra como veio, só recortado pelo talhão, como hoje.
- Mudanças na regra da geração (`montar_normal` em `drone/montagem.py`). Ela só passa a usar a mesma função
  de recorte que a conta de cobertura.
- Frentes B, C e D da passagem de 22/12.

## Restrições

- O erro de hoje depois da geração ("O shape enviado não cobre os talhões…", com o "Corrigir") continua
  existindo como rede de segurança.
- A regra de cobertura é a da geração: interseção do shape com o talhão de pelo menos 1 m², em SIRGAS 2000 /
  UTM 23S (31983). Ver `MINIMO_M2` e `montar_normal` em `drone/montagem.py`.
- O push no `main` publica o front na hora, então a migration vai para o banco antes do merge.

## Abordagens

1. **O agente calcula ao ler o shape** (escolhida). Ao ler o envio de ajuste, o agente cruza o shape com os
   talhões da fazenda na Base do dia, com a mesma função que a geração usa, e grava a lista dos talhões
   cobertos numa coluna nova de `drone_envios`. O front só lê essa coluna junto com o envio. A conta é exata
   (mesma geometria e mesma regra da geração) e é testada localmente com shapely, como o resto do agente.
   Custo: na publicação, é preciso `git pull` e reiniciar o agente no servidor Geo. Envios antigos e envios
   lidos por um agente ainda não atualizado ficam sem a lista, e para eles o painel não avisa, como hoje.
2. **Função no banco, chamada pelo front.** Não mexeria no agente, mas o banco de teste local não tem
   PostGIS de verdade (`tests/fluxo/stub_postgis.sql` trata geometria como texto), então a conta não
   poderia ser testada antes de ir para produção. Além disso, `talhao_geom` é a Base simplificada em
   0,5 m, e num talhão com lasca perto de 1 m² o aviso poderia divergir da geração. Descartada depois
   de conferir os testes (era a proposta inicial na conversa).
3. **O front calcula** (turf). Teria de baixar o shape inteiro para o navegador. Descartada.

## Desenho

### Botão "Todos"

- Fica nas ferramentas do mapa, ao lado de "Sem projeto".
- Marca para incluir todos os talhões da Base, com e sem projeto.
- Talhão que já estava marcado mantém a fonte. Os novos entram como Sistema.
- Volta ao modo Incluir.
- Talhão com projeto que estava em Remover passa para Incluir (decisão minha: "todos" quer dizer todos).
- Os talhões fora da Base continuam em Remover, como hoje.

### Fonte de todos

Aparece acima da lista "Incluir ou refazer" quando há 2 ou mais talhões marcados:

```
Incluir ou refazer · 24 talhões            312,4 ha
Fonte de todos:  [ Sistema ] [ Shape ]
```

- Um clique aplica a fonte a todos os marcados.
- O botão fica pressionado quando todos estão com a mesma fonte. Com fontes misturadas, nenhum fica.
- O seletor de cada linha continua funcionando.

### Aviso de cobertura

Quando o envio do shape de ajuste fica `ok`, ele já traz a lista dos talhões da fazenda que o shape cobre
(gravada pelo agente na leitura). Os não cobertos são os talhões em Shape que não estão nessa lista.

Se houver não cobertos, o painel mostra, logo abaixo da área do shape:

```
O shape não cobre 3 talhões: 12, 15, 20.
[ Tirar do projeto ]  [ Deixar como estão ]
```

- **Tirar do projeto:** talhão com projeto vai para Remover; talhão sem projeto sai da seleção.
- **Deixar como estão:** todos saem da seleção. Os com projeto ficam com o projeto atual, e os sem projeto
  continuam sem.
- Se nenhum dos não cobertos tem projeto, os dois botões dariam no mesmo. Nesse caso aparece um botão só,
  "Tirar da seleção".
- Enquanto o aviso estiver aberto, os não cobertos ficam com o contorno vermelho que o erro já usa
  (`DR.destaque`).
- "Gerar prévia" fica travado com o motivo "Resolva os talhões que o shape não cobre.". Trocar a linha desses
  talhões para Sistema também resolve.
- Envio sem a lista (antigo, ou o agente não conseguiu ler a Base): o painel não avisa nem trava, e a
  geração checa como hoje (decisão minha). O envio continua `ok`: a cobertura é só aviso.

## Fica para quem constrói

- Coluna `hub.drone_envios.talhoes_cobertos int[]` (nula até o agente gravar) e uma função só para o agente
  (`service_role`) que grava a lista, mais o script de volta em `supabase/migrations/volta/`.
- No agente: a função de cobertura fica em `drone/montagem.py`, com o mesmo recorte de `montar_normal`
  (`make_valid`, `so_poligonos` e `MINIMO_M2`). A leitura do envio de ajuste recebe o caminho da Base do dia.
- Testes:
  - Python: cobertura (coberto, não coberto, lasca abaixo de 1 m², shape em várias feições) e leitura do
    envio com Base boa e com Base ilegível;
  - banco local: coluna, permissão da função e a volta;
  - regras puras do front em `tests/app/drone_puro.test.js`: "Todos", "Fonte de todos", não cobertos e as
    duas saídas do aviso.
- Textos finais dos botões e do aviso, no tom dos que já existem no painel.

## Publicação

Só com autorização do Leo:

1. Migration no banco via psql. **Ela vem antes do front**: o front novo pede a coluna `talhoes_cobertos` ao
   ler os envios, e sem a coluna a leitura da fazenda falha (o PostgREST recusa coluna que não existe).
2. `git pull` e reinício do agente (`drone_agente.cmd`) no servidor Geo.
3. Merge no `main`, que publica o front.

Os passos 2 e 3 podem vir em qualquer ordem, desde que depois do 1. O agente novo rodando antes da migration
também não quebra nada: a gravação da cobertura falha, vai só para o log e o envio fica `ok`, sem a lista. Até o
agente novo ler um shape, os envios ficam sem a lista e o painel não avisa.
