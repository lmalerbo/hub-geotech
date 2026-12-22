-- Desfaz 20261210120000_drone_esperas.sql. Rode antes da volta de 20261210110000_drone_catacao_um_passo.sql
-- (a ordem inversa das migrations) e depois de voltar o app/, que chama hub.drone_duracao_tipica().
begin;

drop function if exists hub.drone_duracao_tipica();
drop trigger if exists drone_geracoes_pronta_em on hub.drone_geracoes;
drop function if exists hub.drone_marcar_pronta_em();
alter table hub.drone_geracoes drop column if exists pronta_em;

notify pgrst, 'reload schema';
commit;
