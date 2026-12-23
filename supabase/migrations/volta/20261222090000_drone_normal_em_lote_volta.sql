-- Desfaz 20261222090000_drone_normal_em_lote.sql. Rode só depois de voltar o app e o agente:
-- o app pede a coluna talhoes_cobertos ao ler a fazenda e, sem ela, o PostgREST recusa a leitura.
-- Apaga as listas de cobertura já gravadas; o agente as recalcula quando o shape for enviado de novo.

begin;

drop function if exists hub.drone_gravar_cobertura_ajuste(bigint, int[]);
alter table hub.drone_envios drop column if exists talhoes_cobertos;

notify pgrst, 'reload schema';
commit;
