"""Gera a planilha do Excel (.xlsx) de uma tabela do painel, já filtrada e ordenada no navegador."""
import io
import re
from datetime import date

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

FORMATOS = {
    "moeda": '"R$" #,##0.00;[Red]-"R$" #,##0.00',
    "numero": "#,##0",
    "pct": "0.0%",
    "var": "+0.0%;[Red]-0.0%;0.0%",
    "data": "dd/mm/yyyy",
}
MAX_LINHAS = 200_000


def _valor(v, tipo):
    if v is None or v == "":
        return None
    if tipo == "data":
        try:
            return date.fromisoformat(str(v)[:10])
        except ValueError:
            return str(v)
    if tipo in ("moeda", "numero", "pct", "var"):
        try:
            return float(v)
        except (TypeError, ValueError):
            return None
    return str(v)


def nome_arquivo(texto):
    base = re.sub(r"[^\w\- ]+", "", texto or "", flags=re.UNICODE).strip() or "tabela"
    return re.sub(r"\s+", " ", base)[:80] + ".xlsx"


def gerar(titulo, colunas, linhas, subtitulo=""):
    """colunas: [{"titulo", "tipo"}]; linhas: listas na mesma ordem das colunas."""
    if len(linhas) > MAX_LINHAS:
        raise ValueError(f"Tabela grande demais para exportar (máximo de {MAX_LINHAS} linhas).")
    wb = Workbook()
    ws = wb.active
    ws.title = re.sub(r"[\[\]\*\?/\\:]", "", titulo or "Tabela")[:31] or "Tabela"

    ws.cell(row=1, column=1, value=titulo).font = Font(bold=True, size=13)
    if subtitulo:
        ws.cell(row=2, column=1, value=subtitulo).font = Font(italic=True, color="666666")
    cab = 4
    fundo = PatternFill("solid", fgColor="1F3A5F")
    for j, c in enumerate(colunas, 1):
        cel = ws.cell(row=cab, column=j, value=c.get("titulo", ""))
        cel.font = Font(bold=True, color="FFFFFF")
        cel.fill = fundo
        cel.alignment = Alignment(vertical="center", wrap_text=True)

    larguras = [len(str(c.get("titulo", ""))) + 2 for c in colunas]
    for i, linha in enumerate(linhas, cab + 1):
        for j, c in enumerate(colunas, 1):
            tipo = c.get("tipo", "texto")
            v = _valor(linha[j - 1] if j - 1 < len(linha) else None, tipo)
            cel = ws.cell(row=i, column=j, value=v)
            if tipo in FORMATOS:
                cel.number_format = FORMATOS[tipo]
            n = 12 if tipo in FORMATOS else min(len(str(v or "")), 60)
            larguras[j - 1] = max(larguras[j - 1], n + 2)

    # linha de total das colunas somáveis
    if linhas and any(c.get("soma") for c in colunas):
        tot = cab + len(linhas) + 1
        ws.cell(row=tot, column=1, value="TOTAL").font = Font(bold=True)
        for j, c in enumerate(colunas, 1):
            if c.get("soma"):
                letra = get_column_letter(j)
                cel = ws.cell(row=tot, column=j, value=f"=SUBTOTAL(9,{letra}{cab + 1}:{letra}{tot - 1})")
                cel.font = Font(bold=True)
                cel.number_format = FORMATOS.get(c.get("tipo"), "General")

    for j, w in enumerate(larguras, 1):
        ws.column_dimensions[get_column_letter(j)].width = min(max(w, 8), 62)
    ws.freeze_panes = ws.cell(row=cab + 1, column=1)
    if linhas:
        ws.auto_filter.ref = f"A{cab}:{get_column_letter(len(colunas))}{cab + len(linhas)}"

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
