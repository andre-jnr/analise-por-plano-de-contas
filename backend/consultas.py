"""Consultas ao SISMOURA (somente leitura).

Pagamentos: Contas_Pagar com Pago = 'S', não excluídas (Data_Exclusao nula), por Data_Pagamento no período.
A pagar:    Contas_Pagar não pagas e não excluídas, por Data_Vencimento (todas as que estão em aberto).
Cada linha recebe o plano de contas, o grupo e a classificação da planilha de classificação.
Os totais, filtros e comparações são feitos no navegador.
"""
from datetime import date, datetime

from . import classificacao
from .config import CONTAS_FORA, normaliza

ORIGEM = """CASE
         WHEN CAST(cp.Conta_Corrente AS VARCHAR(20)) = '2' THEN 'Transferência'
         WHEN cp.Data_Emissao IS NULL THEN 'Sem emissão'
         WHEN YEAR(cp.Data_Emissao) = YEAR(cp.Data_Pagamento) AND MONTH(cp.Data_Emissao) = MONTH(cp.Data_Pagamento) THEN 'Mesmo mês'
         WHEN DATEFROMPARTS(YEAR(cp.Data_Emissao), MONTH(cp.Data_Emissao), 1)
            < DATEFROMPARTS(YEAR(cp.Data_Pagamento), MONTH(cp.Data_Pagamento), 1) THEN 'Meses anteriores'
         ELSE 'Outros'
       END"""

SQL_PAGOS = f"""
SELECT cp.Codigo, cp.Codigo_Fornecedor, pe.Nome AS Fornecedor, ISNULL(cc.Descricao, '') AS Conta,
       cp.Data_Emissao, cp.Data_Pagamento, cp.Data_Vencimento,
       ISNULL(cp.Valor_Pago, 0) AS Valor, CAST(cp.Observacao AS NVARCHAR(MAX)) AS Observacao,
       {ORIGEM} AS Origem
FROM Contas_Pagar cp
LEFT JOIN Conta_Contabil cc ON cc.Codigo = cp.Conta_Contabil
LEFT JOIN Pessoa pe ON pe.Codigo = cp.Codigo_Fornecedor
WHERE cp.Pago = 'S' AND cp.Data_Exclusao IS NULL
  AND cp.Data_Pagamento >= ? AND cp.Data_Pagamento < ?
ORDER BY cp.Data_Pagamento, cp.Codigo"""

SQL_ABERTOS = """
SELECT cp.Codigo, cp.Codigo_Fornecedor, pe.Nome AS Fornecedor, ISNULL(cc.Descricao, '') AS Conta,
       cp.Data_Emissao, cp.Data_Vencimento, ISNULL(cp.Valor, 0) AS Valor,
       CAST(cp.Observacao AS NVARCHAR(MAX)) AS Observacao
FROM Contas_Pagar cp
LEFT JOIN Conta_Contabil cc ON cc.Codigo = cp.Conta_Contabil
LEFT JOIN Pessoa pe ON pe.Codigo = cp.Codigo_Fornecedor
WHERE ISNULL(cp.Pago, 'N') <> 'S' AND cp.Data_Exclusao IS NULL AND cp.Data_Vencimento IS NOT NULL
ORDER BY cp.Data_Vencimento, cp.Codigo"""

# Ordem das colunas das linhas enviadas ao navegador (listas, para o JSON ficar leve)
CAMPOS_PAGOS = ["codigo", "fornecedor", "cod_fornecedor", "conta", "emissao", "pagamento", "vencimento",
                "valor", "observacao", "origem", "classificacao", "plano", "grupo", "fora"]
CAMPOS_ABERTOS = ["codigo", "fornecedor", "cod_fornecedor", "conta", "emissao", "vencimento",
                  "valor", "observacao", "classificacao", "plano", "grupo", "fora"]


def _iso(v):
    if isinstance(v, datetime):
        return v.date().isoformat()
    return v.isoformat() if isinstance(v, date) else None


def _txt(v):
    return " ".join(str(v).split()) if v is not None else ""


def _comum(r):
    conta = _txt(r["Conta"]) or "SEM CONTA CONTÁBIL"
    c = classificacao.da_conta(conta)
    return conta, c, 1 if normaliza(conta) in CONTAS_FORA else 0


def pagos(con, ini, fim):
    """Pagamentos com data de pagamento em [ini, fim)."""
    linhas = []
    for r in con.consultar(SQL_PAGOS, (datetime.combine(ini, datetime.min.time()),
                                       datetime.combine(fim, datetime.min.time()))):
        conta, c, fora = _comum(r)
        linhas.append([
            int(r["Codigo"]), _txt(r["Fornecedor"]) or "SEM FORNECEDOR",
            int(r["Codigo_Fornecedor"]) if r["Codigo_Fornecedor"] is not None else None,
            conta, _iso(r["Data_Emissao"]), _iso(r["Data_Pagamento"]), _iso(r["Data_Vencimento"]),
            round(float(r["Valor"] or 0), 2), _txt(r["Observacao"]), r["Origem"],
            c["classificacao"], c["plano"], c["grupo"], fora,
        ])
    return linhas


def abertos(con):
    """Títulos em aberto (contas a pagar), vencidos e a vencer."""
    linhas = []
    for r in con.consultar(SQL_ABERTOS):
        conta, c, fora = _comum(r)
        linhas.append([
            int(r["Codigo"]), _txt(r["Fornecedor"]) or "SEM FORNECEDOR",
            int(r["Codigo_Fornecedor"]) if r["Codigo_Fornecedor"] is not None else None,
            conta, _iso(r["Data_Emissao"]), _iso(r["Data_Vencimento"]),
            round(float(r["Valor"] or 0), 2), _txt(r["Observacao"]),
            c["classificacao"], c["plano"], c["grupo"], fora,
        ])
    return linhas


def dados(con, ini, fim):
    return {
        "campos": {"pagos": CAMPOS_PAGOS, "abertos": CAMPOS_ABERTOS},
        "pagos": pagos(con, ini, fim),
        "abertos": abertos(con),
    }
