-- Desfaz 20261222090000_drone_normal_em_lote.sql. Rode depois de voltar o agente e o app
-- (a migration adiciona coluna e função só para o agente; sem dependência de código do front).

begin;

drop function if exists hub.drone_gravar_cobertura_ajuste(bigint, int[]);
alter table hub.drone_envios drop column if exists talhoes_cobertos;

notify pgrst, 'reload schema';
commit;