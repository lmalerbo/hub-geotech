"""Normal em lote, parte do banco (spec docs/superpowers/specs/2026-12-22-normal-em-lote-design.md):
coluna `talhoes_cobertos` em `drone_envios` e `hub.drone_gravar_cobertura_ajuste`, que o agente chama
depois de ler o shape de ajuste. Roda num Postgres temporário com a cadeia inteira de migrações."""
from pathlib import Path

import pytest

from tests.drone.banco_local import cenario, como_editor, como_servico
from tests.fluxo.hublocal import aplicar

RAIZ = Path(__file__).resolve().parents[2]


def envio(con, cod, uid, tipo, classe=None):
    """Insere envio e devolve o id."""
    sql = """insert into hub.drone_envios (cod_faz, tipo, classe_m, arquivos, status, enviado_por)
             values (%s, %s, %s, %s, 'ok', %s) returning id"""
    params = (cod, tipo, classe, [f'{cod}/a.shp'], uid)
    return con.execute(sql, params).fetchone()[0]


def test_servico_grava_cobertura_do_ajuste(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    eid = envio(con, cod, uid, 'ajuste')
    r = como_servico(con, 'select hub.drone_gravar_cobertura_ajuste(%s, %s)', (eid, [10, 3]))
    assert r[0] != 'ERRO', r
    r = como_editor(con, uid, 'select talhoes_cobertos from hub.drone_envios where id = %s', (eid,))
    assert r == [([10, 3],)]


def test_lista_nula_vira_vazia(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    eid = envio(con, cod, uid, 'ajuste')
    r = como_servico(con, 'select hub.drone_gravar_cobertura_ajuste(%s, %s)', (eid, None))
    assert r[0] != 'ERRO', r
    r = como_editor(con, uid, 'select talhoes_cobertos from hub.drone_envios where id = %s', (eid,))
    assert r == [([],)]


def test_so_vale_para_envio_de_ajuste(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    eid = envio(con, cod, uid, 'obstaculos', classe=15)
    r = como_servico(con, 'select hub.drone_gravar_cobertura_ajuste(%s, %s)', (eid, [5, 6]))
    assert r[0] != 'ERRO', r
    r = como_editor(con, uid, 'select talhoes_cobertos from hub.drone_envios where id = %s', (eid,))
    assert r == [(None,)]


def test_editor_nao_grava(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    eid = envio(con, cod, uid, 'ajuste')
    r = como_editor(con, uid, 'select hub.drone_gravar_cobertura_ajuste(%s, %s)', (eid, [1]))
    assert r[0] == 'ERRO', r
    assert 'permiss' in r[1].lower()


def test_volta_desfaz_tudo(banco_drone_descartavel):
    con = banco_drone_descartavel
    volta = RAIZ / 'supabase/migrations/volta/20261222090000_drone_normal_em_lote_volta.sql'
    aplicar(con, volta)
    assert con.execute(
        "select count(*) from information_schema.columns where table_schema = 'hub' "
        "and table_name = 'drone_envios' and column_name = 'talhoes_cobertos'"
    ).fetchone() == (0,)
    assert con.execute(
        "select count(*) from pg_proc where pronamespace = 'hub'::regnamespace "
        "and proname = 'drone_gravar_cobertura_ajuste'"
    ).fetchone() == (0,)