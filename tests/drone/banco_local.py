"""Ajudantes dos testes de SQL do Drone contra o Postgres local (fixtures em conftest.py)."""
import itertools
import uuid

import psycopg

_cod = itertools.count(41001)


def _executar(con, papel, uid, sql, params):
    with con.transaction():
        if uid:
            con.execute("select set_config('request.jwt.claim.sub', %s, true)", (str(uid),))
        con.execute("select set_config('request.jwt.claim.role', %s, true)", (papel,))
        con.execute(f'set local role {papel}')
        try:
            with con.transaction():
                cur = con.execute(sql, params)
                return cur.fetchall() if cur.description else None
        except psycopg.Error as e:
            return ('ERRO', e.diag.message_primary)


def como_editor(con, uid, sql, params=()):
    """Executa como 'authenticated' com auth.uid() = uid; devolve linhas ou ('ERRO', mensagem)."""
    return _executar(con, 'authenticated', uid, sql, params)


def como_servico(con, sql, params=()):
    """Executa como 'service_role' (o agente); devolve linhas ou ('ERRO', mensagem)."""
    return _executar(con, 'service_role', None, sql, params)


def cenario(con):
    """Fazenda, um editor do Drone e uma solicitação de catação aberta -> (cod, uid, sol_id)."""
    cod, uid = next(_cod), uuid.uuid4()
    con.execute('insert into hub.fazendas (cod_faz, nome) values (%s, %s)', (cod, 'FAZENDA CATACAO'))
    con.execute('insert into auth.users (id, email) values (%s, %s)', (uid, f'{uid}@t.local'))
    con.execute('insert into hub.usuarios (id, nome, papel) values (%s, %s, %s)', (uid, 'Editor Drone', 'editor'))
    con.execute("insert into hub.usuario_modulos (usuario_id, modulo_id, nivel) values (%s, 'drone', 'editor')", (uid,))
    sol = con.execute("insert into hub.drone_solicitacoes (cod_faz, tipo, origem, solicitante_id) "
                      "values (%s, 'catacao', 'formulario', %s) returning id", (cod, uid)).fetchone()[0]
    return cod, uid, sol


def envio_lido(con, cod, sol, uid, gerar=True):
    """Envio de infestação já lido (processando) com a infestação gravada -> (envio_id, infestacao_id)."""
    env = con.execute("insert into hub.drone_envios (cod_faz, tipo, solicitacao_id, arquivos, status, enviado_por, "
                      "gerar_ao_terminar) values (%s, 'infestacao', %s, %s, 'processando', %s, %s) returning id",
                      (cod, sol, [f'{cod}/inf.shp'], uid, gerar)).fetchone()[0]
    inf = con.execute("insert into hub.drone_infestacoes (cod_faz, solicitacao_id, arquivo_origem, n_feicoes, "
                      "enviado_por, envio_id) values (%s, %s, 'inf.shp', 3, %s, %s) returning id",
                      (cod, sol, uid, env)).fetchone()[0]
    return env, inf
