"""Leitura de geometrias pelo agente: nada pode ser cortado.
A API do Supabase devolve no máximo 1000 linhas por resposta; uma função que devolve uma linha por
feição perdia, sem aviso, tudo depois da milésima (infestação de 3.690 manchas virava 1.000).
As leituras agora usam funções que devolvem tudo numa resposta só (uma lista), e a infestação
confere a contagem com a gravada no envio."""
import pytest

from drone.banco import DroneBanco
from drone.erros import ErroGeracao


def quadrado(i):
    x = i * 10
    return f'POLYGON(({x} 0,{x + 5} 0,{x + 5} 5,{x} 5,{x} 0))'


class BancoTeste(DroneBanco):
    """DroneBanco sem conexão: rpc e selecionar respondem do dicionário `respostas`."""

    def __init__(self, respostas, n_feicoes=None):   # não chama o __init__ real (sem .env, sem rede)
        self.respostas, self.n_feicoes, self.chamadas = respostas, n_feicoes, []

    def rpc(self, funcao, parametros=None):
        self.chamadas.append(funcao)
        return self.respostas[funcao]

    def selecionar(self, tabela, colunas, filtro=None, pagina=1000):
        assert tabela == 'drone_infestacoes'
        return [{'n_feicoes': self.n_feicoes}]


def test_infestacao_com_mais_de_1000_manchas_vem_inteira():
    wkts = [quadrado(i) for i in range(3690)]
    b = BancoTeste({'drone_infestacao_wkts': wkts}, n_feicoes=3690)
    assert len(b.infestacao(36)) == 3690
    assert b.chamadas == ['drone_infestacao_wkts']


def test_infestacao_cortada_e_recusada():
    b = BancoTeste({'drone_infestacao_wkts': [quadrado(i) for i in range(1000)]}, n_feicoes=3690)
    with pytest.raises(ErroGeracao, match='1000 de 3690'):
        b.infestacao(36)


def test_infestacao_vazia_devolve_lista_vazia():
    b = BancoTeste({'drone_infestacao_wkts': None}, n_feicoes=0)
    assert b.infestacao(1) == []


def test_obstaculos_com_mais_de_1000_feicoes_vem_inteiros():
    linhas = [{'classe_m': 15, 'versao_id': 7, 'enviado_em': '2026-01-01T00:00:00+00:00', 'wkt': quadrado(i)}
              for i in range(1500)]
    linhas.append({'classe_m': 50, 'versao_id': 8, 'enviado_em': '2026-02-01T00:00:00+00:00', 'wkt': quadrado(0)})
    b = BancoTeste({'drone_obstaculos_vigentes_lista': linhas})
    geoms, versoes = b.obstaculos_vigentes(10779)
    assert len(geoms[15]) == 1500 and len(geoms[50]) == 1
    assert sorted(v['versao_id'] for v in versoes) == [7, 8]


def test_ajuste_com_mais_de_1000_feicoes_vem_inteiro():
    b = BancoTeste({'drone_ajuste_wkts': [quadrado(i) for i in range(1200)]})
    assert len(b.ajuste(5)) == 1200


def test_talhoes_vigentes_vem_da_lista():
    linhas = [{'talhao_num': n, 'wkt': quadrado(n), 'area_ha': '1.5', 'origem': 'sistema', 'desde_rev': 2,
               'revisao_em': '2026-12-01T00:00:00+00:00'} for n in range(1, 1201)]
    b = BancoTeste({'drone_talhoes_vigentes_lista': linhas})
    itens, revisao_em = b.talhoes_vigentes(10779, 'normal')
    assert len(itens) == 1200 and itens[3]['area_ha'] == 1.5
    assert revisao_em == '2026-12-01T00:00:00+00:00'
