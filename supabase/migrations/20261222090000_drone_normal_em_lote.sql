-- Normal em lote, banco: coluna para o agente gravar a cobertura do shape de ajuste e a função
-- que ele chama (spec docs/superpowers/specs/2026-12-22-normal-em-lote-design.md, seção Banco).

begin;

alter table hub.drone_envios add column if not exists talhoes_cobertos int[];
comment on column hub.drone_envios.talhoes_cobertos is
    'Lista de talhões cobertos pelo shape de ajuste, gravada pelo agente ao ler o arquivo. Nulo = ainda não calculado.';

create or replace function hub.drone_gravar_cobertura_ajuste(p_envio_id bigint, p_talhoes int[])
returns void language sql security definer set search_path = hub as $$
    update hub.drone_envios
       set talhoes_cobertos = coalesce(p_talhoes, '{}')
     where id = p_envio_id
       and tipo = 'ajuste';
$$;

revoke all on function hub.drone_gravar_cobertura_ajuste(bigint, int[]) from public, anon, authenticated;
grant execute on function hub.drone_gravar_cobertura_ajuste(bigint, int[]) to service_role;

notify pgrst, 'reload schema';
commit;
