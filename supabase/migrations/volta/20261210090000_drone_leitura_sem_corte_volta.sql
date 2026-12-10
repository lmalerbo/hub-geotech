-- Desfaz 20261210090000_drone_leitura_sem_corte.sql. Reverta antes o agente (drone/banco.py),
-- senão ele passa a falhar ao gerar: as funções antigas continuam no banco.
begin;
drop function if exists hub.drone_infestacao_wkts(bigint), hub.drone_ajuste_wkts(bigint),
  hub.drone_obstaculos_vigentes_lista(int), hub.drone_talhoes_vigentes_lista(int, text);
notify pgrst, 'reload schema';
commit;
