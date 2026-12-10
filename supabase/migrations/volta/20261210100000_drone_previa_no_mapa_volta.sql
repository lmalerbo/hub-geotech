-- Desfaz 20261210100000_drone_previa_no_mapa.sql. Volte antes o app/drone-fazenda.js
-- (sem a função, a tela cai no mapa da vigente e mostra o erro no painel).
begin;
drop function if exists hub.drone_previa_geom(bigint);
notify pgrst, 'reload schema';
commit;
