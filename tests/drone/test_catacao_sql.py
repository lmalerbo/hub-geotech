"""Catação em um passo, parte do banco (spec 2026-12-10-catacao-um-passo-design.md, seção Banco):
marca `gerar_ao_terminar` no envio e `hub.drone_encadear_geracao`, que o agente chama depois de ler a
infestação. Roda num Postgres temporário com a cadeia inteira de migrações (stub de PostGIS)."""
import json
from pathlib import Path

import pytest

from tests.drone.banco_local import cenario, como_editor, como_servico, envio_lido
from tests.fluxo.hublocal import aplicar

RAIZ = Path(__file__).resolve().parents[2]


def geracao(con, sol, status, **extra):
    """Geração antiga já no banco (ex.: prévia pronta de um levantamento anterior) -> id."""
    cols = ['solicitacao_id', 'status'] + list(extra)
    return con.execute(f"insert into hub.drone_geracoes ({', '.join(cols)}) values ({', '.join(['%s'] * len(cols))}) "
                       'returning id', [sol, status, *extra.values()]).fetchone()[0]


def status_de(con, gid):
    return con.execute('select status from hub.drone_geracoes where id = %s', (gid,)).fetchone()[0]


def encadear(con, envio):
    return como_servico(con, 'select hub.drone_encadear_geracao(%s)', (envio,))


def abertas(con, sol):
    return con.execute("select count(*) from hub.drone_geracoes where solicitacao_id = %s "
                       "and status in ('fila', 'processando', 'pronta')", (sol,)).fetchone()[0]


# ── drone_registrar_envio ─────────────────────────────────────────────────────

def test_registrar_com_p_gerar_marca_o_envio(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    r = como_editor(con, uid, "select hub.drone_registrar_envio(%s, 'infestacao', null, %s, %s, p_gerar => true)",
                    (cod, sol, [f'{cod}/a.shp']))
    assert r[0] != 'ERRO', r
    assert con.execute('select gerar_ao_terminar from hub.drone_envios where id = %s', (r[0][0],)).fetchone() == (True,)


def test_registrar_sem_p_gerar_continua_valendo(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    r = como_editor(con, uid, "select hub.drone_registrar_envio(p_cod_faz => %s, p_tipo => 'infestacao', "
                              "p_classe_m => null, p_solicitacao_id => %s, p_arquivos => %s)",
                    (cod, sol, [f'{cod}/a.shp']))
    assert r[0] != 'ERRO', r
    assert con.execute('select gerar_ao_terminar from hub.drone_envios where id = %s', (r[0][0],)).fetchone() == (False,)


# ── drone_encadear_geracao ────────────────────────────────────────────────────

def test_encadear_cria_geracao_presa_ao_envio(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    env, inf = envio_lido(con, cod, sol, uid)
    r = encadear(con, env)
    assert r[0] != 'ERRO', r
    g = con.execute('select infestacao_id, pedido_por, status, substitui_geracao_id from hub.drone_geracoes '
                    'where id = %s', (r[0][0],)).fetchone()
    assert g == (inf, uid, 'fila', None)
    assert con.execute('select status, responsavel_id from hub.drone_solicitacoes where id = %s',
                       (sol,)).fetchone() == ('em_elaboracao', uid)


def test_encadear_descarta_previa_pronta_e_aponta_substituida(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    antiga = geracao(con, sol, 'pronta')
    env, _ = envio_lido(con, cod, sol, uid)
    r = encadear(con, env)
    assert r[0] != 'ERRO', r
    assert status_de(con, antiga) == 'descartada'
    assert con.execute('select substitui_geracao_id from hub.drone_geracoes where id = %s',
                       (r[0][0],)).fetchone() == (antiga,)


def test_encadear_descarta_previa_em_fila_sem_apontar(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    antiga = geracao(con, sol, 'fila')
    env, _ = envio_lido(con, cod, sol, uid)
    r = encadear(con, env)
    assert r[0] != 'ERRO', r
    assert status_de(con, antiga) == 'descartada'
    assert con.execute('select substitui_geracao_id from hub.drone_geracoes where id = %s',
                       (r[0][0],)).fetchone() == (None,)


def test_publicacao_em_andamento_bloqueia(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    antiga = geracao(con, sol, 'pronta')
    con.execute('update hub.drone_geracoes set publicar_pedido_em = now() where id = %s', (antiga,))
    env, _ = envio_lido(con, cod, sol, uid)
    r = encadear(con, env)
    assert r[0] == 'ERRO' and 'publica' in r[1].lower(), r
    assert status_de(con, antiga) == 'pronta'
    assert abertas(con, sol) == 1


def test_publicacao_com_erro_nao_bloqueia(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    antiga = geracao(con, sol, 'pronta', publicacao_erro='falhou')
    con.execute('update hub.drone_geracoes set publicar_pedido_em = now() where id = %s', (antiga,))
    env, _ = envio_lido(con, cod, sol, uid)
    r = encadear(con, env)
    assert r[0] != 'ERRO', r
    assert status_de(con, antiga) == 'descartada'
    assert status_de(con, r[0][0]) == 'fila'


def test_geracao_processando_bloqueia(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    antiga = geracao(con, sol, 'processando')
    env, _ = envio_lido(con, cod, sol, uid)
    r = encadear(con, env)
    assert r[0] == 'ERRO', r
    assert status_de(con, antiga) == 'processando'
    assert abertas(con, sol) == 1


def test_encadear_e_idempotente(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    env, inf = envio_lido(con, cod, sol, uid)
    a, b = encadear(con, env), encadear(con, env)
    assert a[0] != 'ERRO' and a == b, (a, b)
    assert con.execute('select count(*) from hub.drone_geracoes where infestacao_id = %s', (inf,)).fetchone() == (1,)


def test_dois_envios_seguidos_deixam_uma_previa(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    env_a, _ = envio_lido(con, cod, sol, uid)
    a = encadear(con, env_a)[0][0]
    con.execute("update hub.drone_geracoes set status = 'pronta' where id = %s", (a,))
    env_b, inf_b = envio_lido(con, cod, sol, uid)
    b = encadear(con, env_b)[0][0]
    assert status_de(con, a) == 'descartada'
    assert con.execute("select id, infestacao_id from hub.drone_geracoes where solicitacao_id = %s "
                       "and status in ('fila', 'processando', 'pronta')", (sol,)).fetchall() == [(b, inf_b)]


def test_encadear_recusa_envio_sem_marca_ou_sem_infestacao(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    sem_marca, _ = envio_lido(con, cod, sol, uid, gerar=False)
    assert encadear(con, sem_marca)[0] == 'ERRO'
    sem_inf = con.execute("insert into hub.drone_envios (cod_faz, tipo, solicitacao_id, arquivos, status, enviado_por, "
                          "gerar_ao_terminar) values (%s, 'infestacao', %s, %s, 'processando', %s, true) returning id",
                          (cod, sol, [f'{cod}/x.shp'], uid)).fetchone()[0]
    assert encadear(con, sem_inf)[0] == 'ERRO'
    obst = con.execute("insert into hub.drone_envios (cod_faz, tipo, classe_m, arquivos, status, enviado_por, "
                       "gerar_ao_terminar) values (%s, 'obstaculos', 15, %s, 'processando', %s, true) returning id",
                       (cod, [f'{cod}/o.shp'], uid)).fetchone()[0]
    assert encadear(con, obst)[0] == 'ERRO'
    assert abertas(con, sol) == 0


@pytest.mark.parametrize('encerrada', ['ok', 'cancelado'])
def test_encadear_recusa_solicitacao_encerrada(banco_drone, encerrada):
    con = banco_drone
    cod, uid, sol = cenario(con)
    env, _ = envio_lido(con, cod, sol, uid)
    con.execute('update hub.drone_solicitacoes set status = %s where id = %s', (encerrada, sol))
    assert encadear(con, env)[0] == 'ERRO'
    assert abertas(con, sol) == 0


def test_encadear_so_para_service_role(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    env, _ = envio_lido(con, cod, sol, uid)
    r = como_editor(con, uid, 'select hub.drone_encadear_geracao(%s)', (env,))
    assert r[0] == 'ERRO', r                       # a mensagem depende do idioma do servidor
    assert abertas(con, sol) == 0
    assert con.execute("select has_function_privilege('authenticated', 'hub.drone_encadear_geracao(bigint)', 'execute'), "
                       "has_function_privilege('service_role', 'hub.drone_encadear_geracao(bigint)', 'execute')"
                       ).fetchone() == (False, True)


# ── travas: gerar e publicar com a infestação sendo lida ──────────────────────

def envio_pendente(con, cod, sol, uid, status='fila', ha='5 minutes'):
    """Envio de infestação ainda não lido (arquivos na fila do agente), enviado há `ha`."""
    return con.execute("insert into hub.drone_envios (cod_faz, tipo, solicitacao_id, arquivos, status, enviado_por, "
                       "enviado_em) values (%s, 'infestacao', %s, %s, %s, %s, now() - %s::interval) returning id",
                       (cod, sol, [f'{cod}/pend.shp'], status, uid, ha)).fetchone()[0]


def infestacao_gravada(con, cod, sol, uid):
    """Infestação já lida (sem envio pendente), para o botão manual poder gerar."""
    return con.execute("insert into hub.drone_infestacoes (cod_faz, solicitacao_id, arquivo_origem, n_feicoes, "
                       "enviado_por) values (%s, %s, 'inf.shp', 3, %s) returning id", (cod, sol, uid)).fetchone()[0]


def pedir(con, uid, sol):
    return como_editor(con, uid, 'select hub.drone_pedir_geracao(%s)', (sol,))


def publicar(con, uid, gid):
    return como_editor(con, uid, "select hub.drone_publicar_pedido(%s, 'motivo')", (gid,))


@pytest.mark.parametrize('status', ['fila', 'processando'])
def test_pedir_geracao_recusa_com_envio_pendente(banco_drone, status):
    con = banco_drone
    cod, uid, sol = cenario(con)
    infestacao_gravada(con, cod, sol, uid)
    envio_pendente(con, cod, sol, uid, status=status)
    r = pedir(con, uid, sol)
    assert r[0] == 'ERRO' and 'lidos' in r[1], r
    assert r[1] == 'Os arquivos de infestação ainda estão sendo lidos. Espere a leitura terminar.'
    assert abertas(con, sol) == 0


def test_pedir_geracao_ignora_envio_travado_ha_mais_de_2h(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    infestacao_gravada(con, cod, sol, uid)
    envio_pendente(con, cod, sol, uid, ha='3 hours')
    r = pedir(con, uid, sol)
    assert r[0] != 'ERRO', r
    assert abertas(con, sol) == 1


def test_pedir_geracao_ignora_envio_ja_lido_ou_com_erro(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    infestacao_gravada(con, cod, sol, uid)
    envio_pendente(con, cod, sol, uid, status='ok')
    envio_pendente(con, cod, sol, uid, status='erro')
    r = pedir(con, uid, sol)
    assert r[0] != 'ERRO', r


def test_pedir_geracao_ignora_envio_de_outra_solicitacao(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    infestacao_gravada(con, cod, sol, uid)
    outra = con.execute("insert into hub.drone_solicitacoes (cod_faz, tipo, origem, solicitante_id) "
                        "values (%s, 'catacao', 'formulario', %s) returning id", (cod, uid)).fetchone()[0]
    envio_pendente(con, cod, outra, uid)
    r = pedir(con, uid, sol)
    assert r[0] != 'ERRO', r


def test_publicar_recusa_com_envio_pendente(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    g = geracao(con, sol, 'pronta')
    envio_pendente(con, cod, sol, uid)
    r = publicar(con, uid, g)
    assert r[0] == 'ERRO' and 'lidos' in r[1], r
    assert con.execute('select publicar_pedido_em from hub.drone_geracoes where id = %s', (g,)).fetchone() == (None,)


def test_publicar_ignora_envio_travado(banco_drone):
    con = banco_drone
    cod, uid, sol = cenario(con)
    g = geracao(con, sol, 'pronta')
    envio_pendente(con, cod, sol, uid, status='processando', ha='3 hours')
    r = publicar(con, uid, g)
    assert r[0] != 'ERRO', r
    assert con.execute('select publicar_pedido_em is not null from hub.drone_geracoes where id = %s',
                       (g,)).fetchone() == (True,)


def test_encadear_nao_descarta_publicacao_recem_pedida(banco_drone):
    """O descarte em si exclui geração com publicação em andamento (guarda no where), mesmo que o pedido
    chegue entre a checagem `exists` e o `update` (corrida que um teste sequencial não reproduz)."""
    corpo = banco_drone.execute("select pg_get_functiondef('hub.drone_encadear_geracao(bigint)'::regprocedure)").fetchone()[0]
    assert 'not (g.publicar_pedido_em is not null and g.publicacao_erro is null)' in corpo


# ── Normal: o shape de ajuste tem mensagem própria para cada situação ────────

def solicitacao_normal(con, cod, uid):
    """Solicitação Normal aberta, com o talhão 3 na Base de hoje -> sol_id."""
    con.execute("insert into hub.talhao_geom (cod_faz, talhao_num, geom, area_ha) values (%s, 3, 'x', 10) "
                "on conflict do nothing", (cod,))
    return con.execute("insert into hub.drone_solicitacoes (cod_faz, tipo, origem, solicitante_id) "
                       "values (%s, 'normal', 'formulario', %s) returning id", (cod, uid)).fetchone()[0]


def envio_ajuste(con, cod, uid, status='ok', erro=None, tipo='ajuste'):
    return con.execute("insert into hub.drone_envios (cod_faz, tipo, arquivos, status, erro, enviado_por) "
                       "values (%s, %s, %s, %s, %s, %s) returning id",
                       (cod, tipo, [f'{cod}/aj.shp'], status, erro, uid)).fetchone()[0]


def pedir_com_shape(con, uid, sol, envio):
    item = {'talhao': 3, 'fonte': 'shape'}
    if envio is not None:
        item['envio_id'] = envio
    return como_editor(con, uid, 'select hub.drone_pedir_geracao(%s, %s::jsonb)',
                       (sol, json.dumps({'incluir': [item], 'remover': []})))


def test_shape_sem_envio_pede_para_enviar(banco_drone):
    con = banco_drone
    cod, uid, _ = cenario(con)
    r = pedir_com_shape(con, uid, solicitacao_normal(con, cod, uid), None)
    assert r == ('ERRO', 'Envie o shape de ajuste antes de gerar.'), r


def test_shape_de_outra_fazenda_diz_qual_fazenda(banco_drone):
    con = banco_drone
    cod, uid, _ = cenario(con)
    outra, _, _ = cenario(con)
    env = envio_ajuste(con, outra, uid)
    r = pedir_com_shape(con, uid, solicitacao_normal(con, cod, uid), env)
    assert r == ('ERRO', f'O shape de ajuste não é desta fazenda. Envie o shape da fazenda {cod}.'), r


def test_shape_de_envio_inexistente_ou_de_outro_tipo_nao_e_desta_fazenda(banco_drone):
    con = banco_drone
    cod, uid, _ = cenario(con)
    sol = solicitacao_normal(con, cod, uid)
    esperado = ('ERRO', f'O shape de ajuste não é desta fazenda. Envie o shape da fazenda {cod}.')
    assert pedir_com_shape(con, uid, sol, 999999999) == esperado
    assert pedir_com_shape(con, uid, sol, envio_ajuste(con, cod, uid, tipo='infestacao')) == esperado


@pytest.mark.parametrize('status', ['fila', 'processando'])
def test_shape_ainda_sendo_lido_pede_para_esperar(banco_drone, status):
    con = banco_drone
    cod, uid, _ = cenario(con)
    env = envio_ajuste(con, cod, uid, status=status)
    r = pedir_com_shape(con, uid, solicitacao_normal(con, cod, uid), env)
    assert r == ('ERRO', 'O shape de ajuste ainda está sendo lido. Espere a leitura terminar.'), r


def test_shape_com_erro_mostra_o_erro_do_envio(banco_drone):
    con = banco_drone
    cod, uid, _ = cenario(con)
    sol = solicitacao_normal(con, cod, uid)
    r = pedir_com_shape(con, uid, sol, envio_ajuste(con, cod, uid, status='erro', erro='Arquivo sem .prj'))
    assert r == ('ERRO', 'O shape de ajuste deu erro: Arquivo sem .prj. Envie outro.'), r
    r = pedir_com_shape(con, uid, sol, envio_ajuste(con, cod, uid, status='erro'))
    assert r == ('ERRO', 'O shape de ajuste deu erro. Envie outro.'), r


def test_shape_ok_da_mesma_fazenda_gera(banco_drone):
    con = banco_drone
    cod, uid, _ = cenario(con)
    sol = solicitacao_normal(con, cod, uid)
    r = pedir_com_shape(con, uid, sol, envio_ajuste(con, cod, uid))
    assert r[0] != 'ERRO', r
    assert abertas(con, sol) == 1


# ── a volta ───────────────────────────────────────────────────────────────────

def test_volta_desfaz_tudo(banco_drone_descartavel):
    con = banco_drone_descartavel
    volta = RAIZ / 'supabase/migrations/volta/20261210110000_drone_catacao_um_passo_volta.sql'
    aplicar(con, volta)
    assert con.execute("select count(*) from information_schema.columns where table_schema = 'hub' and "
                       "((table_name = 'drone_envios' and column_name = 'gerar_ao_terminar') or "
                       "(table_name = 'drone_geracoes' and column_name = 'substitui_geracao_id'))").fetchone() == (0,)
    assert con.execute("select count(*) from pg_proc where pronamespace = 'hub'::regnamespace "
                       "and proname = 'drone_encadear_geracao'").fetchone() == (0,)
    assert con.execute("select array_agg(pronargs) from pg_proc where pronamespace = 'hub'::regnamespace "
                       "and proname = 'drone_registrar_envio'").fetchone() == ([5],)
    assert con.execute("select has_function_privilege('authenticated', "
                       "'hub.drone_registrar_envio(int, text, int, bigint, text[])', 'execute'), "
                       "has_function_privilege('anon', "
                       "'hub.drone_registrar_envio(int, text, int, bigint, text[])', 'execute')").fetchone() == (True, False)
    cod, uid, sol = cenario(con)
    r = como_editor(con, uid, "select hub.drone_registrar_envio(%s, 'infestacao', null, %s, %s)",
                    (cod, sol, [f'{cod}/a.shp']))
    assert r[0] != 'ERRO', r
    # as travas somem: com envio pendente, gerar e publicar voltam ao comportamento antigo
    infestacao_gravada(con, cod, sol, uid)
    envio_pendente(con, cod, sol, uid)
    assert pedir(con, uid, sol)[0] != 'ERRO'
