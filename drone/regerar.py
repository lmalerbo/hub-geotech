"""Regera uma Catação a partir de uma infestação já gravada no banco, sem pedir os arquivos de novo.
Usado para corrigir as Catações geradas com só 1000 manchas (a API cortava a leitura).
A prévia vai para "A analisar" no Hub: a Geo confere e publica como revisão nova.

Uso: python -m drone.regerar <cod_faz> <infestacao_id>"""
import sys


def regerar_catacao(banco, cod_faz: int, infestacao_id: int) -> dict:
    inf = banco.selecionar('drone_infestacoes', 'id,cod_faz,solicitacao_id,n_feicoes,arquivo_origem',
                           {'id': f'eq.{infestacao_id}'})
    if not inf:
        raise SystemExit(f'Infestação {infestacao_id} não existe.')
    inf = inf[0]
    if inf['cod_faz'] != cod_faz:
        raise SystemExit(f"A infestação {infestacao_id} não é da fazenda {cod_faz} (é da {inf['cod_faz']}).")

    abertas = banco.selecionar('drone_solicitacoes', 'id,status',
                               {'cod_faz': f'eq.{cod_faz}', 'tipo': 'eq.catacao', 'origem': 'neq.legado',
                                'status': 'not.in.(ok,cancelado)', 'order': 'id.desc'})
    if abertas:
        sol = abertas[0]
        presas = banco.selecionar('drone_geracoes', 'id,status',
                                  {'solicitacao_id': f"eq.{sol['id']}", 'status': 'in.(fila,processando,pronta)'})
        if presas:
            raise SystemExit(f"A fazenda {cod_faz} tem a prévia {presas[0]['id']} aberta "
                             f"({presas[0]['status']}). Descarte-a no Hub antes de regerar.")
    else:
        sol = banco.criar_solicitacao(cod_faz, 'catacao', 'formulario')

    ultima = banco.selecionar('drone_infestacoes', 'id',
                              {'solicitacao_id': f"eq.{sol['id']}", 'order': 'id.desc', 'limit': '1'})
    if ultima and ultima[0]['id'] == infestacao_id:
        nova = infestacao_id                       # a solicitação já tem esse levantamento como o mais novo
    else:
        geoms = banco.infestacao(infestacao_id)    # confere a contagem: nunca copia pela metade
        nova = banco.gravar_infestacao(sol['id'], None, inf['arquivo_origem'], geoms)
    ger = banco.pedir_geracao(sol['id'], nova)
    return {'solicitacao': sol['id'], 'infestacao': nova, 'geracao': ger['id']}


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    from drone.banco import DroneBanco
    r = regerar_catacao(DroneBanco(), int(sys.argv[1]), int(sys.argv[2]))
    print(f"fazenda {sys.argv[1]}: solicitação {r['solicitacao']}, infestação {r['infestacao']}, "
          f"geração {r['geracao']} na fila")


if __name__ == '__main__':
    main()
