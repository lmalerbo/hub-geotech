-- Drone: leituras do agente sem o corte de 1000 linhas da API.
-- As funções antigas (drone_infestacao_wkt, drone_obstaculos_vigentes, drone_ajuste_wkt,
-- drone_talhoes_vigentes) devolvem uma linha por feição, e a API do Supabase entrega no máximo 1000
-- linhas por resposta: uma infestação de 3.690 manchas chegava ao agente com 1.000, sem aviso.
-- As funções novas devolvem tudo numa resposta só (uma lista). As antigas ficam até o agente do
-- servidor Geo rodar o código novo; depois podem ser apagadas.
begin;

create or replace function hub.drone_infestacao_wkts(p_infestacao_id bigint)
returns text[] language sql stable security definer set search_path = hub, extensions as $$
  select coalesce(array_agg(ST_AsText(geom)), '{}') from hub.drone_infestacao_feicoes
   where infestacao_id = p_infestacao_id;
$$;

create or replace function hub.drone_ajuste_wkts(p_envio_id bigint)
returns text[] language sql stable security definer set search_path = hub, extensions as $$
  select coalesce(array_agg(ST_AsText(geom)), '{}') from hub.drone_ajuste_feicoes where envio_id = p_envio_id;
$$;

create or replace function hub.drone_obstaculos_vigentes_lista(p_cod_faz int)
returns jsonb language sql stable security definer set search_path = hub, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object('classe_m', v.classe_m, 'versao_id', v.id,
                                               'enviado_em', v.enviado_em, 'wkt', ST_AsText(f.geom))), '[]')
    from hub.drone_obstaculo_versoes v join hub.drone_obstaculo_feicoes f on f.versao_id = v.id
   where v.cod_faz = p_cod_faz and v.vigente;
$$;

create or replace function hub.drone_talhoes_vigentes_lista(p_cod_faz int, p_documento text)
returns jsonb language sql stable security definer set search_path = hub, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object('talhao_num', t.talhao_num, 'wkt', ST_AsText(t.geom),
                                               'area_ha', t.area_ha, 'origem', t.origem,
                                               'desde_rev', t.desde_rev, 'revisao_em', r.criado_em)), '[]')
    from hub.projetos p
    join hub.projeto_revisoes r on r.projeto_id = p.id and r.vigente and r.documento = p_documento
    join hub.drone_revisao_talhoes t on t.revisao_id = r.id
   where p.modulo_id = 'drone' and p.tipo = 'individual' and p.cod_faz = p_cod_faz;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'hub.drone_infestacao_wkts(bigint)', 'hub.drone_ajuste_wkts(bigint)',
    'hub.drone_obstaculos_vigentes_lista(int)', 'hub.drone_talhoes_vigentes_lista(int, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
