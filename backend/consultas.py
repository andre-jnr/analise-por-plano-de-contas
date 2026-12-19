"""Consultas ao SISMOURA (somente leitura).

Pagamentos: Contas_Pagar com Pago = 'S', não excluídas (Data_Exclusao nula), por Data_Pagamento no período.
A pagar:    Contas_Pagar não pagas e não excluídas, por Data_Vencimento (todas as que estão em aberto).

O plano de contas, a classificação e o grupo de cada conta vêm do cadastro (dados/classificacao.json)
e são aplicados no navegador: assim uma alteração no cadastro aparece na hora, sem consultar o banco.
Os totais, filtros e comparações também são feitos no navegador.
"""
from datetime import date, datetime

from .config import normaliza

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

# Contas contábeis que podem receber pagamento (Pagar = 1 e não sintéticas) ou que já foram usadas
# em Contas_Pagar, com o uso de cada uma.
SQL_CONTAS = """
WITH uso AS (
  SELECT Conta_Contabil, COUNT(*) AS Titulos, MAX(Data_Pagamento) AS Ultimo_Pagamento
  FROM Contas_Pagar WHERE Data_Exclusao IS NULL GROUP BY Conta_Contabil
)
SELECT cc.Codigo, cc.Descricao, ISNULL(cc.Inativa, 'N') AS Inativa, cc.Cod_Contabil,
       ISNULL(u.Titulos, 0) AS Titulos, u.Ultimo_Pagamento
FROM Conta_Contabil cc
LEFT JOIN uso u ON u.Conta_Contabil = cc.Codigo
WHERE ISNULL(cc.Descricao, '') <> ''
  AND ((cc.Pagar = 1 AND ISNULL(cc.Sintetico, 'N') <> 'S') OR u.Conta_Contabil IS NOT NULL)
ORDER BY cc.Descricao, cc.Codigo"""

# Ordem das colunas das linhas enviadas ao navegador (listas, para o JSON ficar leve)
CAMPOS_PAGOS = ["codigo", "fornecedor", "cod_fornecedor", "conta", "emissao", "pagamento", "vencimento",
                "valor", "observacao", "origem"]
CAMPOS_ABERTOS = ["codigo", "fornecedor", "cod_fornecedor", "conta", "emissao", "vencimento", "valor", "observacao"]


def _iso(v):
    if isinstance(v, datetime):
        return v.date().isoformat()
    return v.isoformat() if isinstance(v, date) else None


def _txt(v):
    return " ".join(str(v).split()) if v is not None else ""


def _comum(r):
    return [int(r["Codigo"]), _txt(r["Fornecedor"]) or "SEM FORNECEDOR",
            int(r["Codigo_Fornecedor"]) if r["Codigo_Fornecedor"] is not None else None,
            _txt(r["Conta"]) or "SEM CONTA CONTÁBIL"]


def pagos(con, ini, fim):
    """Pagamentos com data de pagamento em [ini, fim)."""
    params = (datetime.combine(ini, datetime.min.time()), datetime.combine(fim, datetime.min.time()))
    return [_comum(r) + [_iso(r["Data_Emissao"]), _iso(r["Data_Pagamento"]), _iso(r["Data_Vencimento"]),
                         round(float(r["Valor"] or 0), 2), _txt(r["Observacao"]), r["Origem"]]
            for r in con.consultar(SQL_PAGOS, params)]


def abertos(con):
    """Títulos em aberto (contas a pagar), vencidos e a vencer."""
    return [_comum(r) + [_iso(r["Data_Emissao"]), _iso(r["Data_Vencimento"]),
                         round(float(r["Valor"] or 0), 2), _txt(r["Observacao"])]
            for r in con.consultar(SQL_ABERTOS)]


def contas_banco(con):
    """Contas contábeis do SISMOURA da unidade. Nomes repetidos (com códigos diferentes) viram uma linha."""
    contas = {}
    for r in con.consultar(SQL_CONTAS):
        nome = _txt(r["Descricao"])
        c = contas.setdefault(normaliza(nome), {"conta": nome, "codigos": [], "ativa": False, "titulos": 0,
                                                "ultimo": None, "cod_contabil": _txt(r["Cod_Contabil"])})
        c["codigos"].append(int(r["Codigo"]))
        c["ativa"] = c["ativa"] or _txt(r["Inativa"]).upper() != "S"
        c["titulos"] += int(r["Titulos"] or 0)
        ultimo = _iso(r["Ultimo_Pagamento"])
        if ultimo and (not c["ultimo"] or ultimo > c["ultimo"]):
            c["ultimo"] = ultimo
    return list(contas.values())


def dados(con, ini, fim):
    return {
        "campos": {"pagos": CAMPOS_PAGOS, "abertos": CAMPOS_ABERTOS},
        "pagos": pagos(con, ini, fim),
        "abertos": abertos(con),
    }
