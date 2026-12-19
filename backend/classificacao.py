"""Planilha de classificação das contas contábeis (dados/classificação_pagamentos.xlsx).

Colunas usadas (primeira linha): PAGAMENTOS (nome da conta contábil), GRUPO, PLANO DE CONTAS e CLASSIFICAÇÃO.
  PLANO DE CONTAS: CUSTO VARIAVEL, CUSTO FIXO ou ATIVO (COMPRAS) (produtos para revenda e produção)
  CLASSIFICAÇÃO:   PRODUTOS PARA REVENDA ou DESPESAS OPERACIONAIS
A planilha é relida sozinha quando é salva. A comparação de nomes ignora maiúsculas, acentos e espaços.
"""
import io
import logging
import threading

from openpyxl import load_workbook

from .config import PLANILHA_CLASSIFICACAO, normaliza

log = logging.getLogger("pagamentos")

SEM_PLANO = "NÃO CLASSIFICADO"
_trava = threading.Lock()
_estado = {"mapa": {}, "lido_em": None}


class ErroPlanilha(Exception):
    pass


def _texto(v):
    return " ".join(str(v).split()) if v is not None else ""


def _ler():
    arq = PLANILHA_CLASSIFICACAO
    if not arq.exists():
        raise ErroPlanilha(f"planilha de classificação não encontrada ({arq.name})")
    with open(arq, "rb") as f:  # lê em memória: funciona com o Excel aberto
        wb = load_workbook(io.BytesIO(f.read()), read_only=True, data_only=True)
    try:
        linhas = [list(l) for l in wb.worksheets[0].iter_rows(values_only=True)]
    finally:
        wb.close()
    cab = [normaliza(c) for c in linhas[0]] if linhas else []
    try:
        i_conta, i_plano = cab.index("PAGAMENTOS"), cab.index("PLANODECONTAS")
    except ValueError:
        raise ErroPlanilha("a planilha de classificação precisa das colunas PAGAMENTOS e PLANO DE CONTAS") from None
    i_grupo = cab.index("GRUPO") if "GRUPO" in cab else -1
    i_classe = cab.index("CLASSIFICACAO") if "CLASSIFICACAO" in cab else -1
    pega = lambda l, i: _texto(l[i]) if 0 <= i < len(l) else ""
    mapa = {}
    for l in linhas[1:]:
        conta = normaliza(pega(l, i_conta))
        if not conta:
            continue
        mapa[conta] = {
            "plano": pega(l, i_plano).upper() or SEM_PLANO,
            "grupo": pega(l, i_grupo) or "SEM GRUPO",
            "classificacao": pega(l, i_classe) or "SEM CLASSIFICAÇÃO",
        }
    return mapa


def atualizar():
    """Relê a planilha se ela mudou. Devolve True quando mudou (o cache das consultas fica velho)."""
    with _trava:
        mod = PLANILHA_CLASSIFICACAO.stat().st_mtime if PLANILHA_CLASSIFICACAO.exists() else None
        if mod is not None and mod == _estado["lido_em"]:
            return False
        mapa = _ler()
        _estado.update(mapa=mapa, lido_em=mod)
        log.info("Planilha de classificação carregada: %d contas", len(mapa))
        return True


def da_conta(conta):
    """Plano, grupo e classificação da conta contábil (ou "NÃO CLASSIFICADO")."""
    return _estado["mapa"].get(normaliza(conta)) or {
        "plano": SEM_PLANO, "grupo": "SEM GRUPO", "classificacao": "SEM CLASSIFICAÇÃO"}
