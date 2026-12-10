-- Prévia no mapa: na etapa Conferir o mapa pinta a área da prévia (drone_geracao_talhoes),
-- não a revisão vigente. Antes o analista só via a prévia abrindo o PDF e dando zoom.
-- Volta: supabase/migrations/volta/20261210100000_drone_previa_no_mapa_volta.sql

begin;

-- Área de aplicação da geração (todos os talhões unidos), em GeoJSON WGS84, para o MapLibre.
-- null quando a geração não tem talhões gravados. Só quem edita o Drone vê prévias
-- (mesma regra do PDF da prévia no Storage).
create or replace function hub.drone_previa_geom(p_geracao_id bigint)
returns jsonb language plpgsql stable security definer set search_path = hub, extensions as $$
declare v jsonb;
begin
  if not hub.pode_editar('drone') then
    raise exception 'Sem permissão';
  end if;
  select jsonb_build_object('type', 'Feature', 'properties', jsonb_build_object('camada', 'previa'),
           'geometry', ST_AsGeoJSON(ST_Transform(ST_Union(geom), 4326), 6)::jsonb)
    into v
    from hub.drone_geracao_talhoes
   where geracao_id = p_geracao_id
  having count(*) > 0;
  return v;
end $$;

revoke all on function hub.drone_previa_geom(bigint) from public, anon;
grant execute on function hub.drone_previa_geom(bigint) to authenticated, service_role;

notify pgrst, 'reload schema';

commit;
