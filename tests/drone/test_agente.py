from drone.agente import limpar_previas


class _BancoFalso:
    def __init__(self, linhas):
        self.linhas, self.apagados, self.limpos = linhas, [], []

    def previas_para_apagar(self):
        return self.linhas

    def apagar_previas(self, destinos):
        self.apagados.extend(destinos)

    def limpar_previa(self, geracao_id, descartar):
        self.limpos.append((geracao_id, descartar))


def test_apaga_previas_descartadas_e_vencidas():
    b = _BancoFalso([
        {'id': 1, 'status': 'descartada', 'previa_zip': 'geracao-1/1.zip', 'previa_pdf': 'geracao-1/1.pdf'},
        {'id': 2, 'status': 'pronta', 'previa_zip': 'geracao-2/2.zip', 'previa_pdf': 'geracao-2/2.pdf'},
    ])
    limpar_previas(b)
    assert b.apagados == ['geracao-1/1.zip', 'geracao-1/1.pdf', 'geracao-2/2.zip', 'geracao-2/2.pdf']
    # a pronta vencida (30 dias) não pode mais ser publicada: vira descartada
    assert b.limpos == [(1, False), (2, True)]


# ── encadeamento: o agente pede a prévia ao terminar de ler a infestação ──────
import pytest

from drone import agente
from drone.banco import DroneBanco
from drone.erros import ErroGeracao


class _BancoEnvio:
    def __init__(self, envio, falha_encadear=None):
        self.envio, self.falha_encadear, self.chamadas = envio, falha_encadear, []

    def pegar_envio(self):
        return self.envio

    def encadear_geracao(self, envio_id):
        self.chamadas.append(('encadear', envio_id))
        if self.falha_encadear:
            raise self.falha_encadear
        return 99

    def concluir_envio(self, id_, status, erro=None):
        self.chamadas.append(('concluir', id_, status, erro))


def _envio(tipo='infestacao', gerar=True):
    return {'id': 7, 'tipo': tipo, 'cod_faz': 3, 'gerar_ao_terminar': gerar}


def _lendo_ok(monkeypatch):
    monkeypatch.setattr('drone.agente.processar_envio', lambda e, b, p, base=None: 'lido')


def test_envio_com_marca_encadeia_antes_de_concluir(monkeypatch):
    _lendo_ok(monkeypatch)
    b = _BancoEnvio(_envio())
    assert agente.processar_um_envio(b) is True
    assert b.chamadas == [('encadear', 7), ('concluir', 7, 'ok', None)]


def test_envio_sem_marca_nao_encadeia(monkeypatch):
    _lendo_ok(monkeypatch)
    b = _BancoEnvio(_envio(gerar=False))
    agente.processar_um_envio(b)
    assert b.chamadas == [('concluir', 7, 'ok', None)]


def test_envio_de_obstaculos_nao_encadeia(monkeypatch):
    _lendo_ok(monkeypatch)
    b = _BancoEnvio(_envio(tipo='obstaculos', gerar=True))
    agente.processar_um_envio(b)
    assert b.chamadas == [('concluir', 7, 'ok', None)]


def test_encadeamento_falho_conclui_ok_com_motivo(monkeypatch):
    _lendo_ok(monkeypatch)
    b = _BancoEnvio(_envio(), falha_encadear=ErroGeracao('A prévia aberta está sendo publicada.'))
    agente.processar_um_envio(b)
    assert b.chamadas == [
        ('encadear', 7),
        ('concluir', 7, 'ok',
         'Arquivos lidos, mas a prévia não foi pedida: A prévia aberta está sendo publicada.')]


def test_envio_com_erro_nao_encadeia(monkeypatch):
    def lendo(e, b, p, base=None):
        raise ErroGeracao('x.shp não tem nenhuma feição.')
    monkeypatch.setattr('drone.agente.processar_envio', lendo)
    b = _BancoEnvio(_envio())
    agente.processar_um_envio(b)
    assert b.chamadas == [('concluir', 7, 'erro', 'x.shp não tem nenhuma feição.')]


class _BancoRpcFalha(DroneBanco):
    def __init__(self, erro):   # sem .env nem rede
        self.erro = erro

    def rpc(self, funcao, parametros=None):
        raise self.erro


def test_encadear_geracao_extrai_mensagem_do_banco():
    b = _BancoRpcFalha(RuntimeError(
        'drone_encadear_geracao: HTTP 400 {"code":"P0001","message":"Uma prévia está sendo gerada agora."}'))
    with pytest.raises(ErroGeracao, match='Uma prévia está sendo gerada agora.'):
        b.encadear_geracao(7)


def test_encadear_geracao_usa_texto_bruto_se_nao_for_json():
    b = _BancoRpcFalha(RuntimeError('drone_encadear_geracao: timeout'))
    with pytest.raises(ErroGeracao, match='timeout'):
        b.encadear_geracao(7)


def test_ajuste_recebe_a_base_do_dia(monkeypatch):
    from pathlib import Path
    base_chamada = {}

    def fake_arquivo_mais_recente(pasta, padrao):
        return (None, Path('B.shp'))

    def fake_processar_envio(e, b, p, base=None):
        base_chamada['base'] = base
        return 'lido'

    monkeypatch.setattr('drone.agente.arquivo_mais_recente', fake_arquivo_mais_recente)
    monkeypatch.setattr('drone.agente.processar_envio', fake_processar_envio)

    b = _BancoEnvio(_envio(tipo='ajuste', gerar=False))
    assert agente.processar_um_envio(b, {'base_talhoes_pasta': 'x', 'base_talhoes_padrao': '*.shp'}) is True
    assert base_chamada['base'] == Path('B.shp')
    assert b.chamadas == [('concluir', 7, 'ok', None)]


def test_base_ausente_nao_impede_ler_o_ajuste(monkeypatch):
    from drone.erros import ErroGeracao

    def fake_arquivo_mais_recente(pasta, padrao):
        raise ErroGeracao('Nenhum arquivo da Base')

    def fake_processar_envio(e, b, p, base=None):
        assert base is None
        return 'lido'

    monkeypatch.setattr('drone.agente.arquivo_mais_recente', fake_arquivo_mais_recente)
    monkeypatch.setattr('drone.agente.processar_envio', fake_processar_envio)

    b = _BancoEnvio(_envio(tipo='ajuste', gerar=False))
    agente.processar_um_envio(b, {'base_talhoes_pasta': 'x', 'base_talhoes_padrao': '*.shp'})
    assert b.chamadas == [('concluir', 7, 'ok', None)]


def test_envio_que_nao_e_ajuste_nao_procura_a_base(monkeypatch):
    def fake_arquivo_mais_recente(pasta, padrao):
        raise AssertionError('arquivo_mais_recente não deve ser chamado para obstáculos')

    def fake_processar_envio(e, b, p, base=None):
        return 'lido'

    monkeypatch.setattr('drone.agente.arquivo_mais_recente', fake_arquivo_mais_recente)
    monkeypatch.setattr('drone.agente.processar_envio', fake_processar_envio)

    b = _BancoEnvio(_envio(tipo='obstaculos', gerar=False))
    agente.processar_um_envio(b, {'base_talhoes_pasta': 'x', 'base_talhoes_padrao': '*.shp'})
    assert b.chamadas == [('concluir', 7, 'ok', None)]


class _BancoCiclo:
    def batimento(self):
        pass

    def rpc(self, nome, args=None):
        pass


def test_ciclo_repassa_a_configuracao_a_leitura_de_envios(monkeypatch):
    # Sem a configuração, a leitura do ajuste não acha a Base e a cobertura some em silêncio.
    recebido = []

    def fake_processar_um_envio(banco, c=None):
        recebido.append(c)
        return False

    monkeypatch.setattr('drone.agente.limpar_previas', lambda banco: None)
    monkeypatch.setattr('drone.agente.processar_um_envio', fake_processar_um_envio)
    monkeypatch.setattr('drone.agente.gerar_uma', lambda banco, c: False)
    monkeypatch.setattr('drone.agente.publicar_uma', lambda banco, gh: False)
    c = {'base_talhoes_pasta': 'pasta', 'base_talhoes_padrao': '*.shp'}
    assert agente.ciclo(_BancoCiclo(), None, c) is False
    assert recebido == [c]
