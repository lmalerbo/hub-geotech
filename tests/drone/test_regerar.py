"""Regerar uma Catação a partir de uma infestação já gravada (correção do corte de 1000 manchas)."""
import pytest

from drone.regerar import regerar_catacao


class Banco:
    def __init__(self, sols=(), gers=(), infs=()):
        self.sols, self.gers, self.infs = list(sols), list(gers), list(infs)
        self.gravadas, self.pedidas, self.criadas = [], [], []

    def selecionar(self, tabela, colunas, filtro=None, pagina=1000):
        f = filtro or {}
        if tabela == 'drone_solicitacoes':
            return [s for s in self.sols if f"eq.{s['cod_faz']}" == f.get('cod_faz')
                    and s['status'] not in ('ok', 'cancelado')]
        if tabela == 'drone_geracoes':
            return [g for g in self.gers if f"eq.{g['solicitacao_id']}" == f.get('solicitacao_id')
                    and g['status'] in ('fila', 'processando', 'pronta')]
        if tabela == 'drone_infestacoes':
            if 'id' in f:
                return [i for i in self.infs if f"eq.{i['id']}" == f['id']]
            return sorted([i for i in self.infs if f"eq.{i['solicitacao_id']}" == f.get('solicitacao_id')],
                          key=lambda i: -i['id'])[:1]
        raise AssertionError(tabela)

    def infestacao(self, id_):
        return ['geom'] * next(i['n_feicoes'] for i in self.infs if i['id'] == id_)

    def criar_solicitacao(self, cod_faz, tipo, origem, status=None, data_desejada=None):
        s = {'id': 900 + len(self.criadas), 'cod_faz': cod_faz, 'tipo': tipo, 'status': 'aguardando_infestacao'}
        self.criadas.append(s)
        self.sols.append(s)
        return s

    def gravar_infestacao(self, solicitacao_id, empresa, arquivo, geoms, usuario=None, envio_id=None):
        self.gravadas.append((solicitacao_id, arquivo, len(geoms)))
        return 77

    def pedir_geracao(self, solicitacao_id, infestacao_id=None):
        self.pedidas.append((solicitacao_id, infestacao_id))
        return {'id': 500}


INF = {'id': 36, 'cod_faz': 10779, 'solicitacao_id': 865, 'n_feicoes': 3690,
       'arquivo_origem': '10779_bela_vista_9_4567.shp'}


def test_sem_solicitacao_aberta_cria_copia_e_pede():
    b = Banco(infs=[INF])
    r = regerar_catacao(b, 10779, 36)
    assert b.criadas and b.gravadas == [(900, '10779_bela_vista_9_4567.shp', 3690)]
    assert b.pedidas == [(900, 77)] and r == {'solicitacao': 900, 'infestacao': 77, 'geracao': 500}


def test_solicitacao_aberta_ja_com_a_infestacao_so_pede():
    inf = {**INF, 'id': 32, 'cod_faz': 10146, 'solicitacao_id': 861, 'n_feicoes': 2409}
    b = Banco(sols=[{'id': 861, 'cod_faz': 10146, 'tipo': 'catacao', 'status': 'em_elaboracao'}], infs=[inf])
    regerar_catacao(b, 10146, 32)
    assert not b.criadas and not b.gravadas and b.pedidas == [(861, 32)]


def test_previa_aberta_bloqueia():
    b = Banco(sols=[{'id': 861, 'cod_faz': 10146, 'tipo': 'catacao', 'status': 'em_elaboracao'}],
              gers=[{'id': 110, 'solicitacao_id': 861, 'status': 'pronta'}], infs=[{**INF, 'id': 32, 'cod_faz': 10146}])
    with pytest.raises(SystemExit, match='110'):
        regerar_catacao(b, 10146, 32)
    assert not b.pedidas


def test_infestacao_de_outra_fazenda_e_recusada():
    b = Banco(infs=[INF])
    with pytest.raises(SystemExit, match='não é da fazenda'):
        regerar_catacao(b, 10146, 36)
