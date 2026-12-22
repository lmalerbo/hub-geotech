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
- Mudanças no agente (`drone/`) e na geração (`drone/montagem.py`).
- Frentes B, C e D da passagem de 22/12.

## Restrições

- O erro de hoje depois da geração ("O shape enviado não cobre os talhões…", com o "Corrigir") continua
  existindo como rede de segurança.
- A regra de cobertura é a do agente: interseção do shape com o talhão de pelo menos 1 m², em SIRGAS 2000 /
  UTM 23S (31983). Ver `MINIMO_M2` e `montar_normal` em `drone/montagem.py`.
- O push no `main` publica o front na hora, então a migration vai para o banco antes do merge.

## Abordagens

1. **Função no banco, chamada pelo front** (escolhida). A função cruza `hub.drone_ajuste_feicoes` com
   `hub.talhao_geom` da fazenda do envio. Não mexe no agente e não exige reinício no servidor Geo.
   `talhao_geom` vem do mesmo .shp do dia que o agente lê, mas simplificado em 0,5 m. Por isso, num talhão
   com lasca perto de 1 m², o aviso pode divergir da geração. Se divergir, a geração falha como hoje e o
   "Corrigir" resolve.
2. **O agente calcula ao ler o shape** e grava a lista numa coluna nova de `drone_envios`. A conta é exata,
   com a mesma geometria da geração, mas exige mudar o agente e reiniciá-lo no servidor Geo, e os envios
   antigos ficariam sem a lista.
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

Quando o envio do shape de ajuste fica `ok`, o front chama a função nova uma vez por envio e guarda o resultado.
A função devolve os talhões da fazenda que o shape cobre. Os não cobertos são os talhões em Shape que não
estão nessa lista.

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
- Se a função falhar (sem rede, por exemplo), o painel não trava. A geração checa como hoje (decisão minha).

## Fica para quem constrói

- Nome e forma exata da função SQL (por exemplo, `hub.drone_talhoes_cobertos(p_envio_id bigint) returns int[]`):
  só leitura, para `authenticated`, com filtro por caixa (`&&`) antes da interseção, `ST_MakeValid` e só a
  parte de polígonos da interseção, como `so_poligonos` no agente. Envio que não é de ajuste ou que não está
  `ok` devolve lista vazia.
- Script de volta em `supabase/migrations/volta/`.
- Testes:
  - a função num Postgres temporário (`tests/drone/banco_local`): coberto, não coberto, lasca abaixo de 1 m² e
    envio de outra fazenda;
  - as regras puras do front em `tests/app/drone_puro.test.js`: "Todos", "Fonte de todos", não cobertos e as
    duas saídas do aviso.
- Textos finais dos botões e do aviso, no tom dos que já existem no painel.

## Publicação

Só com autorização do Leo:

1. Migration no banco via psql.
2. Merge no `main`, que publica o front.

O agente não muda, então não é preciso `git pull` nem reiniciar nada no servidor Geo.
