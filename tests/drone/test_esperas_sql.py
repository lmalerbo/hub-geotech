"""Tempo de espera da geração e da publicação (spec 2026-12-10-drone-ux-correcoes): `pronta_em` marcado por
gatilho e `hub.drone_duracao_tipica()`, a mediana que o app mostra como "costuma levar cerca de...".
Roda num Postgres temporário com a cadeia inteira de migrações."""
from datetime import datetime, timedelta, timezone

import psycopg
import pytest

from tests.drone.banco_local import cenario, como_editor

T0 = datetime(2026, 12, 1, 8, 0, tzinfo=timezone.utc)


def solicitacao(con, cod, uid, tipo):
    return con.execute("insert into hub.drone_solicitacoes (cod_faz, tipo, origem, solicitante_id) "
                       "values (%s, %s, 'formulario', %s) returning id", (cod, tipo, uid)).fetchone()[0]


def geracao_pronta(con, sol, seg, i):
    """Geração pedida em T0 + i horas que fica pronta `seg` segundos depois (o gatilho marca pronta_em)."""
    pedido = T0 + timedelta(hours=i)
    gid = con.execute("insert into hub.drone_geracoes (solicitacao_id, status, pedido_em) "
                      "values (%s, 'processando', %s) returning id", (sol, pedido)).fetchone()[0]
    con.execute("update hub.drone_geracoes set status = 'pronta', concluido_em = pedido_em + %s * interval '1 second' "
                "where id = %s", (seg, gid))
    return gid


def publicada(con, sol, seg, i):
    """Geração publicada: publicação pedida em T0 + i horas e concluída `seg` segundos depois."""
    pedido = T0 + timedelta(hours=i)
    return con.execute("insert into hub.drone_geracoes (solicitacao_id, status, publicar_pedido_em, concluido_em) "
                       "values (%s, 'publicada', %s, %s) returning id",
                       (sol, pedido, pedido + timedelta(seconds=seg))).fetchone()[0]


def tipicas(con, uid):
    r = como_editor(con, uid, 'select hub.drone_duracao_tipica()')
    assert r[0] != 'ERRO', r
    return r[0][0]


def test_pronta_em_marcada_ao_ficar_pronta(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    gid = geracao_pronta(con, sol, 120, 0)
    assert con.execute('select pronta_em from hub.drone_geracoes where id = %s', (gid,)).fetchone() == (
        T0 + timedelta(seconds=120),)


def test_pronta_em_nao_muda_na_publicacao(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    gid = geracao_pronta(con, sol, 120, 0)
    con.execute("update hub.drone_geracoes set status = 'publicada', concluido_em = %s where id = %s",
                (T0 + timedelta(days=1), gid))
    assert con.execute('select pronta_em from hub.drone_geracoes where id = %s', (gid,)).fetchone() == (
        T0 + timedelta(seconds=120),)


def test_duracao_tipica_mediana_por_tipo(banco_drone_descartavel):
    con = banco_drone_descartavel
    cod, uid, sol_cat = cenario(con)
    sol_normal = solicitacao(con, cod, uid, 'normal')
    for i, seg in enumerate([60, 120, 600]):
        geracao_pronta(con, sol_normal, seg, i)
    for i, seg in enumerate([30, 90]):
        geracao_pronta(con, sol_cat, seg, i)
    assert tipicas(con, uid) == {'normal': 120, 'catacao': None, 'publicacao': None}


def test_duracao_tipica_usa_as_20_mais_recentes(banco_drone_descartavel):
    con = banco_drone_descartavel
    cod, uid, _ = cenario(con)
    sol = solicitacao(con, cod, uid, 'normal')
    # 25 gerações antigas e lentas, depois 20 recentes e rápidas, dias de distância: sem o limite de 20
    # a mediana dos 45 valores seria 10000
    for d in range(25):
        geracao_pronta(con, sol, 10000, 24 * d)
    for d in range(100, 120):
        geracao_pronta(con, sol, 100, 24 * d)
    assert tipicas(con, uid)['normal'] == 100


def test_duracao_ignora_geracao_com_pronta_em_nao_posterior_ao_pedido(banco_drone_descartavel):
    con = banco_drone_descartavel
    cod, uid, _ = cenario(con)
    sol = solicitacao(con, cod, uid, 'normal')
    for i, seg in enumerate([60, 120, 180]):
        geracao_pronta(con, sol, seg, i)
    for i, seg in enumerate([0, 0, -50, -50]):
        geracao_pronta(con, sol, seg, 10 + i)
    assert tipicas(con, uid)['normal'] == 120


def test_duracao_publicacao(banco_drone_descartavel):
    con = banco_drone_descartavel
    cod, uid, sol = cenario(con)
    for i, seg in enumerate([30, 60, 90]):
        publicada(con, sol, seg, i)
    assert tipicas(con, uid)['publicacao'] == 60


def test_duracao_tipica_fechada_para_anon(banco_drone_descartavel):
    con = banco_drone_descartavel
    assert con.execute("select has_function_privilege('anon', 'hub.drone_duracao_tipica()', 'execute'), "
                       "has_function_privilege('authenticated', 'hub.drone_duracao_tipica()', 'execute')"
                       ).fetchone() == (False, True)
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with con.transaction():
            con.execute('set local role anon')
            con.execute('select hub.drone_duracao_tipica()')


def test_duracao_publicacao_com_menos_de_3_amostras(banco_drone_descartavel):
    con = banco_drone_descartavel
    cod, uid, sol = cenario(con)
    for i, seg in enumerate([30, 60]):
        publicada(con, sol, seg, i)
    assert tipicas(con, uid)['publicacao'] is None
