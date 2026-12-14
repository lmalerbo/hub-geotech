-- Esperas do Drone, banco: o app diz "costuma levar cerca de N min" na geração e na publicação. Para isso
-- a geração guarda quando ficou pronta (`pronta_em`, que a publicação não sobrescreve em `concluido_em`)
-- e hub.drone_duracao_tipica() devolve a mediana por tipo (spec docs/superpowers/specs/
-- 2026-12-10-drone-ux-correcoes-design.md, seção Esperas). Menos de 3 amostras -> null (o app não mostra a frase).

begin;

alter table hub.drone_geracoes add column if not exists pronta_em timestamptz;

-- gerações que já ficaram prontas: concluido_em ainda é o momento da prévia (a publicação só vem depois)
update hub.drone_geracoes
   set pronta_em = concluido_em
 where pronta_em is null
   and status in ('pronta', 'descartada')
   and erro is null
   and previa_pdf is not null
   and concluido_em is not null;

create or replace function hub.drone_marcar_pronta_em()
returns trigger language plpgsql set search_path = hub as $$
begin
  if new.status = 'pronta' and old.status is distinct from 'pronta' then
    new.pronta_em := coalesce(new.concluido_em, now());
  end if;
  return new;
end $$;

drop trigger if exists drone_geracoes_pronta_em on hub.drone_geracoes;
create trigger drone_geracoes_pronta_em
  before update of status on hub.drone_geracoes
  for each row execute function hub.drone_marcar_pronta_em();

-- Mediana (em segundos) das 20 últimas por tipo; publicação = pedido de publicar até concluir.
create or replace function hub.drone_duracao_tipica()
returns jsonb language sql stable security definer set search_path = hub as $$
  with gerar as (
    select s.tipo, extract(epoch from g.pronta_em - g.pedido_em) as seg,
           row_number() over (partition by s.tipo order by g.pronta_em desc) as n
      from hub.drone_geracoes g
      join hub.drone_solicitacoes s on s.id = g.solicitacao_id
     where g.pronta_em is not null and g.pronta_em > g.pedido_em
  ), publicar as (
    select extract(epoch from g.concluido_em - g.publicar_pedido_em) as seg,
           row_number() over (order by g.concluido_em desc) as n
      from hub.drone_geracoes g
     where g.status = 'publicada' and g.publicar_pedido_em is not null
       and g.concluido_em > g.publicar_pedido_em
  ), por_tipo as (
    select tipo, count(*) as amostras, percentile_cont(0.5) within group (order by seg) as mediana
      from gerar where n <= 20 group by tipo
  ), pub as (
    select count(*) as amostras, percentile_cont(0.5) within group (order by seg) as mediana
      from publicar where n <= 20
  )
  select jsonb_build_object(
    'normal',     (select case when amostras >= 3 then round(mediana)::int end from por_tipo where tipo = 'normal'),
    'catacao',    (select case when amostras >= 3 then round(mediana)::int end from por_tipo where tipo = 'catacao'),
    'publicacao', (select case when amostras >= 3 then round(mediana)::int end from pub));
$$;
revoke all on function hub.drone_duracao_tipica() from public, anon;
grant execute on function hub.drone_duracao_tipica() to authenticated;

notify pgrst, 'reload schema';
commit;
