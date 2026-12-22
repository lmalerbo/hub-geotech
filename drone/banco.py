"""Chamadas do módulo Drone ao schema hub (service_role) e ao Supabase Storage."""
import datetime
import json
import sys
from pathlib import Path

import requests
from shapely import wkt as shapely_wkt

from drone.config import RAIZ
from drone.erros import ErroGeracao

sys.path.insert(0, str(RAIZ / 'ingestao'))
from comum import Hub, agora_iso, carregar_env  # noqa: E402,F401  (carregar_env é reexportado para o agente)

BUCKET = 'drone-previas'


def _mensagem_do_banco(texto: str) -> str:
    """'<rpc>: HTTP 400 {"message": "..."}' -> o campo message; sem JSON, o texto bruto."""
    i = texto.find('{')
    if i >= 0:
        try:
            msg = json.loads(texto[i:]).get('message')
            if msg:
                return str(msg)
        except (ValueError, AttributeError):
            pass
    return texto


class DroneBanco(Hub):
    def __init__(self):
        super().__init__()
        self.storage = self.url.replace('/rest/v1', '/storage/v1')

    # ── parâmetros e sinal de vida ──────────────────────────────────
    def parametros(self) -> dict:
        return {p['chave']: p['valor'] for p in self.selecionar('drone_parametros', 'chave,valor')}

    def distancias(self) -> dict:
        return {c['classe_m']: float(c['distancia_m'])
                for c in self.selecionar('drone_classes_restricao', 'classe_m,distancia_m')}

    def batimento(self):
        self.atualizar('drone_parametros', {'chave': 'eq.agente_ultimo_ciclo'},
                       {'valor': agora_iso(), 'atualizado_em': agora_iso()})

    # ── leitura ─────────────────────────────────────────────────────
    def fazenda(self, cod_faz) -> dict:
        r = self.selecionar('fazendas', 'cod_faz,nome', {'cod_faz': f'eq.{cod_faz}'})
        if not r:
            raise RuntimeError(f'Fazenda {cod_faz} não existe em hub.fazendas')
        return r[0]

    # As leituras de geometria usam funções que devolvem tudo numa resposta só (uma lista): a API
    # do Supabase corta em 1000 linhas, e uma função com uma linha por feição perdia o resto sem aviso.
    def obstaculos_vigentes(self, cod_faz):
        linhas = self.rpc('drone_obstaculos_vigentes_lista', {'p_cod_faz': cod_faz}) or []
        geoms, versoes = {}, {}
        for l in linhas:
            geoms.setdefault(l['classe_m'], []).append(shapely_wkt.loads(l['wkt']))
            versoes[l['versao_id']] = {'classe_m': l['classe_m'], 'versao_id': l['versao_id'],
                                       'enviado_em': l['enviado_em']}
        return geoms, list(versoes.values())

    def infestacao(self, infestacao_id) -> list:
        geoms = [shapely_wkt.loads(w)
                 for w in self.rpc('drone_infestacao_wkts', {'p_infestacao_id': infestacao_id}) or []]
        r = self.selecionar('drone_infestacoes', 'n_feicoes', {'id': f'eq.{infestacao_id}'})
        esperado = (r[0]['n_feicoes'] or 0) if r else len(geoms)
        if len(geoms) != esperado:   # nunca gerar com parte das manchas
            raise ErroGeracao(f'A infestação chegou incompleta ao gerador: {len(geoms)} de {esperado} manchas. '
                              'Gere de novo; se repetir, avise o responsável pelo servidor Geo.')
        return geoms

    def ultima_infestacao(self, solicitacao_id):
        r = self.selecionar('drone_infestacoes', 'id',
                            {'solicitacao_id': f'eq.{solicitacao_id}', 'order': 'id.desc', 'limit': '1'})
        return r[0]['id'] if r else None

    def solicitacao(self, id_) -> dict:
        return self.selecionar('drone_solicitacoes', '*', {'id': f'eq.{id_}'})[0]

    # ── escrita ─────────────────────────────────────────────────────
    def criar_solicitacao(self, cod_faz, tipo, origem, status=None, data_desejada=None) -> dict:
        linha = {'cod_faz': cod_faz, 'tipo': tipo, 'origem': origem, 'data_desejada': data_desejada}
        if status:
            linha['status'] = status
        return self.inserir('drone_solicitacoes', linha)

    def pedir_geracao(self, solicitacao_id, infestacao_id=None) -> dict:
        self.atualizar('drone_solicitacoes', {'id': f'eq.{solicitacao_id}', 'status': 'eq.solicitado'},
                       {'status': 'em_elaboracao', 'iniciado_em': agora_iso()})
        return self.inserir('drone_geracoes', {'solicitacao_id': solicitacao_id, 'infestacao_id': infestacao_id})

    def pegar_geracao(self):
        r = self.rpc('drone_pegar_geracao')
        return r[0] if r else None

    def concluir_geracao(self, id_, **campos):
        self.atualizar('drone_geracoes', {'id': f'eq.{id_}'}, {'concluido_em': agora_iso(), **campos})

    def pedir_publicacao(self, geracao_id, motivo=None):
        self.atualizar('drone_geracoes', {'id': f'eq.{geracao_id}', 'status': 'eq.pronta'},
                       {'publicar_pedido_em': agora_iso(), 'publicar_motivo': motivo, 'publicacao_erro': None})

    def pegar_publicacao(self):
        r = self.rpc('drone_pegar_publicacao')
        return r[0] if r else None

    def erro_publicacao(self, id_, msg):
        self.atualizar('drone_geracoes', {'id': f'eq.{id_}'},
                       {'publicacao_erro': msg[:1000], 'publicacao_iniciada_em': None})

    def gravar_obstaculos(self, cod_faz, classe_m, origem, arquivo, geoms, usuario=None) -> int:
        return self.rpc('drone_gravar_obstaculos', {
            'p_cod_faz': cod_faz, 'p_classe_m': classe_m, 'p_origem': origem, 'p_arquivo': arquivo,
            'p_wkts': [g.wkt for g in geoms], 'p_usuario': usuario})

    def gravar_infestacao(self, solicitacao_id, empresa, arquivo, geoms, usuario=None, envio_id=None) -> int:
        return self.rpc('drone_gravar_infestacao', {
            'p_solicitacao_id': solicitacao_id, 'p_empresa': empresa, 'p_arquivo': arquivo,
            'p_wkts': [g.wkt for g in geoms], 'p_usuario': usuario, 'p_envio_id': envio_id})

    def gravar_obstaculos_lote(self, cod_faz, origem, itens, usuario=None, envio_id=None) -> int:
        """Várias classes numa transação só; o mesmo envio não grava duas vezes."""
        return self.rpc('drone_gravar_obstaculos_lote', {'p_cod_faz': cod_faz, 'p_origem': origem, 'p_itens': itens,
                                                          'p_usuario': usuario, 'p_envio_id': envio_id})

    def pegar_envio(self):
        r = self.rpc('drone_pegar_envio')
        return r[0] if r else None

    def concluir_envio(self, id_, status, erro=None):
        self.rpc('drone_concluir_envio', {'p_id': id_, 'p_status': status, 'p_erro': erro})

    def encadear_geracao(self, envio_id: int) -> int:
        """Pede a prévia de uma infestação já lida. O banco recusa com mensagem em português
        (ex.: prévia sendo gerada/publicada); aqui ela vira ErroGeracao."""
        try:
            return self.rpc('drone_encadear_geracao', {'p_envio_id': envio_id})
        except RuntimeError as e:
            raise ErroGeracao(_mensagem_do_banco(str(e))) from e

    def gravar_ajuste(self, envio_id, geoms):
        self.rpc('drone_gravar_ajuste', {'p_envio_id': envio_id, 'p_wkts': [g.wkt for g in geoms]})

    def gravar_cobertura_ajuste(self, envio_id, talhoes):
        self.rpc('drone_gravar_cobertura_ajuste', {'p_envio_id': envio_id, 'p_talhoes': talhoes})

    def baixar_envio(self, caminho: str, local: Path) -> Path:
        r = requests.get(f'{self.storage}/object/drone-envios/{caminho}', headers=self._storage_headers(), timeout=120)
        self._checar(r, 'storage')
        Path(local).parent.mkdir(parents=True, exist_ok=True)
        Path(local).write_bytes(r.content)
        return Path(local)

    # ── projeto e revisões (tabelas existentes do Hub) ──────────────
    def proximo_numero(self, cod_faz, documento) -> int:
        """Número que a próxima revisão receberá (só leitura; o projeto nasce em drone_publicar)."""
        p = self.selecionar('projetos', 'id', {'modulo_id': 'eq.drone', 'tipo': 'eq.individual',
                                               'cod_faz': f'eq.{cod_faz}'})
        if not p:
            return 0
        r = self.selecionar('projeto_revisoes', 'numero', {'projeto_id': f"eq.{p[0]['id']}",
                                                           'documento': f'eq.{documento}',
                                                           'order': 'numero.desc', 'limit': '1'})
        return r[0]['numero'] + 1 if r else 0

    def talhoes_vigentes(self, cod_faz, documento):
        linhas = self.rpc('drone_talhoes_vigentes_lista', {'p_cod_faz': cod_faz, 'p_documento': documento}) or []
        itens = {l['talhao_num']: {'geom': shapely_wkt.loads(l['wkt']), 'area_ha': float(l['area_ha']),
                                   'origem': l['origem'], 'desde_rev': l['desde_rev']} for l in linhas}
        return itens, (linhas[0]['revisao_em'] if linhas else None)

    def gravar_geracao_talhoes(self, geracao_id, itens):
        from drone.montagem import itens_para_json
        self.rpc('drone_gravar_geracao_talhoes', {'p_geracao_id': geracao_id, 'p_talhoes': itens_para_json(itens)})

    def ajuste(self, envio_id) -> list:
        return [shapely_wkt.loads(w) for w in self.rpc('drone_ajuste_wkts', {'p_envio_id': envio_id}) or []]

    def publicar_revisao(self, cod_faz, documento, motivo, numero, arquivos, geracao_id=None, legado=False,
                         talhoes=None) -> int:
        """Revisão + arquivos + talhões + conclusão da geração/solicitação numa transação (hub.drone_publicar)."""
        return self.rpc('drone_publicar', {
            'p_cod_faz': cod_faz, 'p_documento': documento, 'p_motivo': motivo, 'p_numero': numero,
            'p_arquivos': arquivos, 'p_geracao_id': geracao_id, 'p_legado': legado, 'p_talhoes': talhoes})

    def previas_para_apagar(self) -> list:
        limite = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=30)).strftime('%Y-%m-%dT%H:%M:%SZ')
        return self.selecionar('drone_geracoes', 'id,status,previa_zip,previa_pdf', {
            'previa_zip': 'not.is.null',
            'or': f'(status.in.(publicada,descartada),and(status.eq.pronta,concluido_em.lt.{limite}))'})

    def limpar_previa(self, geracao_id, descartar=False):
        valores = {'previa_zip': None, 'previa_pdf': None}
        if descartar:
            valores['status'] = 'descartada'
        self.atualizar('drone_geracoes', {'id': f'eq.{geracao_id}'}, valores)

    # ── Storage (prévias) ───────────────────────────────────────────
    def _storage_headers(self):
        return {'apikey': self.headers['apikey'], 'Authorization': self.headers['Authorization']}

    def subir_previa(self, caminho: Path, destino: str) -> str:
        r = requests.post(f'{self.storage}/object/{BUCKET}/{destino}', data=Path(caminho).read_bytes(),
                          headers={**self._storage_headers(), 'x-upsert': 'true',
                                   'Content-Type': 'application/octet-stream'}, timeout=120)
        self._checar(r, 'storage')
        return destino

    def baixar_previa(self, destino: str, caminho: Path) -> Path:
        r = requests.get(f'{self.storage}/object/{BUCKET}/{destino}', headers=self._storage_headers(), timeout=120)
        self._checar(r, 'storage')
        Path(caminho).parent.mkdir(parents=True, exist_ok=True)
        Path(caminho).write_bytes(r.content)
        return Path(caminho)

    def apagar_previas(self, destinos: list):
        destinos = [d for d in destinos if d]
        if destinos:
            r = requests.delete(f'{self.storage}/object/{BUCKET}', json={'prefixes': destinos},
                                headers=self._storage_headers(), timeout=60)
            self._checar(r, 'storage')
