"""Classificação das contas contábeis do SISMOURA (dados/classificacao.json).

As contas contábeis existem no SISMOURA (tabela Conta_Contabil). Aqui só se guarda como cada uma entra
no painel: plano de contas (custo variável, custo fixo ou ativo), classificação, grupo, orçamento,
colunas de relatório e se fica fora do gerencial. Editado pela aba "Classificação das contas", que
também importa e exporta (JSON ou Excel). Não se cria conta contábil por aqui.

Formato do arquivo:
  {"versao": 1, "atualizado_em": "...",
   "listas": {"classificacao": [...], "grupo": [...], "orcamento": [...], ...},
   "contas": [
     {"conta": "AGUA E ESGOTO", "plano": "CUSTO FIXO", "classificacao": "DESPESAS OPERACIONAIS",
      "grupo": "DESPESAS ADM & USO E CONSUMO", "orcamento": "...", "relatorio_cd": "...",
      "relatorio_geral": "...", "fora": false}, ...]}

"listas" guarda os valores já usados em cada campo de texto: a tela mostra essas opções, e um valor
novo entra na lista quando é salvo pela primeira vez.

O Excel exportado tem as mesmas colunas da antiga planilha classificação_pagamentos.xlsx
(PAGAMENTOS, GRUPO, PLANO DE CONTAS, CLASSIFICAÇÃO, ORÇAMENTO, PARA RELATÓRIO DO CD,
PARA RELATÓRIO GERAL) e mais FORA DO GERENCIAL.

Na primeira vez, se o JSON não existir, ele é criado a partir da planilha antiga (se ela estiver
em dados/) e da lista CONTAS_FORA do .env.
"""
import io
import json
import logging
import os
import shutil
import threading
import time
from datetime import datetime

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

from .config import ARQUIVO_CONTAS, CONTAS_FORA_INICIAL, PLANILHA_ANTIGA, RAIZ, normaliza

log = logging.getLogger("pagamentos")
_trava = threading.RLock()
_estado = {"contas": {}, "listas": {}, "lido_em": None, "atualizado_em": None}

PLANOS = ["CUSTO VARIAVEL", "CUSTO FIXO", "ATIVO (COMPRAS)"]
# campo -> (título no Excel, outros nomes aceitos na importação)
CAMPOS = {
    "conta": ("PAGAMENTOS", ["CONTA", "CONTA CONTABIL", "CONTAS CONTABEIS", "DESCRICAO"]),
    "grupo": ("GRUPO", []),
    "plano": ("PLANO DE CONTAS", ["PLANO", "PLANO DE CONTA"]),
    "classificacao": ("CLASSIFICAÇÃO", []),
    "orcamento": ("ORÇAMENTO", []),
    "relatorio_cd": ("PARA RELATÓRIO DO CD", ["RELATORIO DO CD", "RELATORIO CD"]),
    "relatorio_geral": ("PARA RELATÓRIO GERAL", ["RELATORIO GERAL"]),
    "fora": ("FORA DO GERENCIAL", ["FORA"]),
}
TEXTOS = ["grupo", "plano", "classificacao", "orcamento", "relatorio_cd", "relatorio_geral"]
# campos com lista de valores (o plano não: ele só pode ser um dos três de PLANOS)
CAMPOS_LISTA = ["classificacao", "grupo", "orcamento", "relatorio_cd", "relatorio_geral"]
LOG_ALTERACOES = RAIZ / "logs" / "cadastro.log"


class ErroCadastro(Exception):
    """Mensagem que pode ir para a tela."""


# ------------------------------------------------------------------ normalização dos valores
def _texto(v):
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return " ".join(str(v).split())


def _plano(v):
    """Aceita variações ("Custo variável", "fixo", "ativo") e devolve o nome padrão, ou "" se vazio."""
    t = normaliza(v)
    if not t:
        return ""
    if "VARIAVEL" in t:
        return "CUSTO VARIAVEL"
    if "FIXO" in t:
        return "CUSTO FIXO"
    if "ATIVO" in t or "COMPRA" in t:
        return "ATIVO (COMPRAS)"
    raise ErroCadastro(f'plano de contas "{_texto(v)}" não existe (use Custo variável, Custo fixo ou Ativo)')


def _sim(v):
    if isinstance(v, bool):
        return v
    return normaliza(v) in ("S", "SIM", "X", "TRUE", "1", "VERDADEIRO", "FORA")


def _limpar(d, base=None):
    """Monta uma conta válida a partir de d. Campos ausentes vêm de base (mesclar) ou ficam vazios."""
    base = base or {}
    conta = _texto(d.get("conta", base.get("conta")))
    if not conta:
        raise ErroCadastro("o nome da conta contábil está vazio")
    c = {"conta": conta}
    for k in TEXTOS:
        v = d[k] if k in d else base.get(k, "")
        c[k] = _plano(v) if k == "plano" else _texto(v)
    c["classificacao"] = c["classificacao"].upper()
    c["fora"] = _sim(d["fora"]) if "fora" in d else bool(base.get("fora", False))
    return c


# ------------------------------------------------------------------ listas de valores
def _juntar_listas(*fontes, contas=()):
    """Junta listas ({campo: [valores]}) e os valores usados nas contas. Valores iguais sem contar
    maiúsculas, acentos e espaços viram um só (vale a primeira grafia)."""
    res = {}
    for campo in CAMPOS_LISTA:
        vistos = {}
        for f in fontes:
            for v in (f or {}).get(campo, []):
                v = _texto(v)
                if v and normaliza(v) not in vistos:
                    vistos[normaliza(v)] = v
        for c in contas:
            v = c.get(campo)
            if v and normaliza(v) not in vistos:
                vistos[normaliza(v)] = v
        res[campo] = sorted(vistos.values(), key=normaliza)
    return res


def _padronizar(c, listas):
    """Usa a grafia que já está na lista (ex.: "Despesas rh" vira "DESPESAS RH")."""
    for campo in CAMPOS_LISTA:
        v = c.get(campo)
        if v:
            igual = next((x for x in listas.get(campo, []) if normaliza(x) == normaliza(v)), None)
            if igual:
                c[campo] = igual
    return c


# ------------------------------------------------------------------ arquivo
def _gravar(contas, listas=None):
    """Grava o JSON de uma vez (arquivo temporário + troca), para nunca ficar pela metade."""
    agora = datetime.now().isoformat(timespec="seconds")
    lista = sorted(contas.values(), key=lambda c: normaliza(c["conta"]))
    listas = _juntar_listas(listas if listas is not None else _estado["listas"], contas=lista)
    corpo = json.dumps({"versao": 1, "atualizado_em": agora, "listas": listas, "contas": lista},
                       ensure_ascii=False, indent=1)
    ARQUIVO_CONTAS.parent.mkdir(parents=True, exist_ok=True)
    temp = ARQUIVO_CONTAS.with_suffix(".tmp")
    temp.write_text(corpo, encoding="utf-8")
    os.replace(temp, ARQUIVO_CONTAS)
    _estado.update(contas=contas, listas=listas, lido_em=ARQUIVO_CONTAS.stat().st_mtime, atualizado_em=agora)


def _backup(motivo):
    """Cópia do cadastro em dados/backups/ (antes de importar, e no primeiro ajuste de cada dia)."""
    if not ARQUIVO_CONTAS.exists():
        return None
    pasta = ARQUIVO_CONTAS.parent / "backups"
    pasta.mkdir(parents=True, exist_ok=True)
    if motivo == "dia" and any(pasta.glob(f"{ARQUIVO_CONTAS.stem}_{time.strftime('%Y-%m-%d')}_*.json")):
        return None
    destino = pasta / f"{ARQUIVO_CONTAS.stem}_{time.strftime('%Y-%m-%d_%H%M%S')}.json"
    shutil.copy2(ARQUIVO_CONTAS, destino)
    return destino.name


def _registrar(texto, ip):
    LOG_ALTERACOES.parent.mkdir(parents=True, exist_ok=True)
    with open(LOG_ALTERACOES, "a", encoding="utf-8") as f:
        f.write(f"{datetime.now():%Y-%m-%d %H:%M:%S}  {ip or '-'}  {texto}\n")
    log.info("Cadastro de contas: %s (%s)", texto, ip or "-")


def _migrar():
    """Cria o JSON a partir da planilha antiga e da lista CONTAS_FORA do .env."""
    contas = {}
    if PLANILHA_ANTIGA.exists():
        with open(PLANILHA_ANTIGA, "rb") as f:
            lidas, avisos = _ler_xlsx(f.read())
        for c in lidas:
            contas[normaliza(c["conta"])] = _limpar(c)
        log.info("Cadastro de contas criado a partir de %s: %d contas%s", PLANILHA_ANTIGA.name, len(contas),
                 f" ({len(avisos)} aviso(s))" if avisos else "")
    for nome in CONTAS_FORA_INICIAL:
        k = normaliza(nome)
        contas[k] = {**(contas.get(k) or _limpar({"conta": nome})), "fora": True}
    _gravar(contas, {})


def carregar():
    """Lê o JSON (de novo só se o arquivo mudou). Cria a partir da planilha na primeira vez."""
    with _trava:
        if not ARQUIVO_CONTAS.exists():
            _migrar()
            return
        mod = ARQUIVO_CONTAS.stat().st_mtime
        if mod == _estado["lido_em"]:
            return
        try:
            d = json.loads(ARQUIVO_CONTAS.read_text(encoding="utf-8-sig"))
        except ValueError as e:
            raise ErroCadastro(f"o arquivo {ARQUIVO_CONTAS.name} está corrompido ({e}). Restaure um backup de dados/backups") from None
        contas = {}
        for c in d.get("contas", []):
            try:
                c = _limpar(c)
            except ErroCadastro as e:
                log.warning("Conta ignorada no cadastro: %s", e)
                continue
            contas[normaliza(c["conta"])] = c
        listas = _juntar_listas(d.get("listas") if isinstance(d.get("listas"), dict) else {}, contas=contas.values())
        _estado.update(contas=contas, listas=listas, lido_em=mod, atualizado_em=d.get("atualizado_em"))
        log.info("Cadastro de contas carregado: %d contas", len(contas))


def lista():
    carregar()
    return {"contas": sorted(_estado["contas"].values(), key=lambda c: normaliza(c["conta"])),
            "listas": _estado["listas"], "planos": PLANOS, "atualizadoEm": _estado["atualizado_em"]}


# ------------------------------------------------------------------ edição
def salvar(d, ip=None, existe_no_banco=False):
    """Classifica uma conta. Conta que ainda não está no arquivo só entra se existir no SISMOURA
    (existe_no_banco, conferido por quem chama). O nome da conta não muda por aqui."""
    with _trava:
        carregar()
        contas = dict(_estado["contas"])
        chave = normaliza(d.get("conta"))
        anterior = contas.get(chave)
        if not anterior and not existe_no_banco:
            raise ErroCadastro("essa conta contábil não existe no SISMOURA desta unidade")
        nova = _padronizar(_limpar({**d, "conta": anterior["conta"] if anterior else d.get("conta")}, anterior),
                           _estado["listas"])
        if anterior == nova:
            return nova
        contas[chave] = nova
        _backup("dia")
        _gravar(contas)
        if anterior:
            mud = [f"{k}: {anterior.get(k)!r} -> {nova.get(k)!r}" for k in nova if anterior.get(k) != nova.get(k)]
            _registrar(f'alterou "{anterior["conta"]}": {"; ".join(mud)}', ip)
        else:
            _registrar(f'classificou "{nova["conta"]}": {nova}', ip)
        return nova


def remover_da_lista(campo, valor, ip=None):
    """Tira um valor da lista de opções (só se nenhuma conta usa)."""
    if campo not in CAMPOS_LISTA:
        raise ErroCadastro("campo inválido")
    with _trava:
        carregar()
        usado = [c["conta"] for c in _estado["contas"].values() if normaliza(c.get(campo)) == normaliza(valor)]
        if usado:
            raise ErroCadastro(f'"{valor}" ainda é usado em {len(usado)} conta(s), como {usado[0]}')
        listas = {k: [v for v in vs if not (k == campo and normaliza(v) == normaliza(valor))]
                  for k, vs in _estado["listas"].items()}
        _gravar(dict(_estado["contas"]), listas)
        _registrar(f'tirou "{valor}" da lista de {campo}', ip)
        return listas


def excluir(conta, ip=None):
    """Limpa a classificação da conta (a conta continua existindo no SISMOURA)."""
    with _trava:
        carregar()
        contas = dict(_estado["contas"])
        c = contas.pop(normaliza(conta), None)
        if not c:
            raise ErroCadastro("essa conta não tem classificação")
        _backup("dia")
        _gravar(contas)
        _registrar(f'limpou a classificação de "{c["conta"]}": {c}', ip)


# ------------------------------------------------------------------ exportação
def exportar_json():
    carregar()
    lista_ = sorted(_estado["contas"].values(), key=lambda c: normaliza(c["conta"]))
    return json.dumps({"versao": 1, "exportado_em": datetime.now().isoformat(timespec="seconds"),
                       "listas": _estado["listas"], "contas": lista_},
                      ensure_ascii=False, indent=1).encode("utf-8")


def exportar_xlsx():
    carregar()
    wb = Workbook()
    ws = wb.active
    ws.title = "contas_contabeis"
    ws.append([titulo for titulo, _ in CAMPOS.values()])
    for cel in ws[1]:
        cel.font = Font(bold=True, color="FFFFFF")
        cel.fill = PatternFill("solid", fgColor="1F3A5F")
    for c in sorted(_estado["contas"].values(), key=lambda c: normaliza(c["conta"])):
        ws.append([("S" if c["fora"] else "") if k == "fora" else c.get(k, "") for k in CAMPOS])
    for j, w in enumerate([48, 40, 20, 26, 26, 26, 26, 18], 1):
        ws.column_dimensions[get_column_letter(j)].width = w
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = f"A1:{get_column_letter(len(CAMPOS))}{ws.max_row}"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# ------------------------------------------------------------------ importação
def _ler_xlsx(conteudo):
    """Lê a primeira aba que tenha a coluna da conta (PAGAMENTOS/CONTA). Devolve (contas, avisos)."""
    wb = load_workbook(io.BytesIO(conteudo), read_only=True, data_only=True)
    try:
        for ws in wb.worksheets:
            linhas = [list(l) for l in ws.iter_rows(values_only=True)]
            for i, l in enumerate(linhas[:15]):  # o cabeçalho pode não estar na primeira linha
                cab = [normaliza(v) for v in l]
                col = {}
                for k, (titulo, outros) in CAMPOS.items():
                    for nome in [titulo, *outros]:
                        if normaliza(nome) in cab:
                            col[k] = cab.index(normaliza(nome))
                            break
                if "conta" in col and len(col) > 1:
                    return _linhas_para_contas(linhas[i + 1:], col, i + 2)
    finally:
        wb.close()
    raise ErroCadastro("não achei a coluna PAGAMENTOS (ou CONTA) junto com PLANO DE CONTAS, CLASSIFICAÇÃO ou GRUPO")


def _linhas_para_contas(linhas, col, primeira):
    contas, avisos = [], []
    for n, l in enumerate(linhas, primeira):
        pega = lambda i: l[i] if 0 <= i < len(l) else None
        d = {k: pega(i) for k, i in col.items()}
        if not _texto(d.get("conta")):
            continue
        try:
            _plano(d.get("plano"))
        except ErroCadastro as e:
            avisos.append(f"linha {n}: {e}; ficou sem plano")
            d["plano"] = ""
        contas.append(d)
    return contas, avisos


def _ler_json(conteudo):
    try:
        d = json.loads(conteudo.decode("utf-8-sig"))
    except (ValueError, UnicodeDecodeError) as e:
        raise ErroCadastro(f"o arquivo não é um JSON válido ({e})") from None
    itens = d.get("contas") if isinstance(d, dict) else d
    if not isinstance(itens, list):
        raise ErroCadastro('o JSON precisa ter a lista "contas"')
    listas = d.get("listas") if isinstance(d, dict) and isinstance(d.get("listas"), dict) else {}
    contas, avisos = [], []
    for n, c in enumerate(itens, 1):
        if not isinstance(c, dict) or not _texto(c.get("conta")):
            avisos.append(f"item {n}: sem o nome da conta; ignorado")
            continue
        c = {k: v for k, v in c.items() if k in CAMPOS}
        try:
            _plano(c.get("plano"))
        except ErroCadastro as e:
            avisos.append(f"item {n}: {e}; ficou sem plano")
            c["plano"] = ""
        contas.append(c)
    return contas, avisos, listas


def importar(conteudo, nome_arquivo, modo="mesclar", previa=True, ip=None):
    """Importa um cadastro (.json ou .xlsx).
    modo "mesclar": atualiza as contas do arquivo e mantém as outras (colunas ausentes no arquivo não mudam).
    modo "substituir": o cadastro passa a ser exatamente o do arquivo.
    previa=True só calcula o que mudaria, sem gravar."""
    nome = (nome_arquivo or "").lower()
    listas_arquivo = {}
    if nome.endswith(".json"):
        lidas, avisos, listas_arquivo = _ler_json(conteudo)
    elif nome.endswith((".xlsx", ".xlsm")):
        try:
            lidas, avisos = _ler_xlsx(conteudo)
        except ErroCadastro:
            raise
        except Exception as e:  # noqa: BLE001
            raise ErroCadastro("o arquivo não é uma planilha do Excel (.xlsx) válida") from e
    else:
        raise ErroCadastro("envie um arquivo .json ou .xlsx")
    if not lidas:
        raise ErroCadastro("o arquivo não tem nenhuma conta")
    if modo not in ("mesclar", "substituir"):
        raise ErroCadastro("modo de importação inválido")

    with _trava:
        carregar()
        atuais = _estado["contas"]
        novas = {} if modo == "substituir" else dict(atuais)
        repetidas = 0
        for d in lidas:
            k = normaliza(d["conta"])
            if k in novas and modo == "substituir":
                repetidas += 1
            base = atuais.get(k) if modo == "mesclar" else None
            novas[k] = _padronizar(_limpar(d, base), _estado["listas"])
        incluidas = [k for k in novas if k not in atuais]
        alteradas = [k for k in novas if k in atuais and novas[k] != atuais[k]]
        removidas = [k for k in atuais if k not in novas]
        if repetidas:
            avisos.append(f"{repetidas} conta(s) repetida(s) no arquivo: valeu a última linha")
        resumo = {
            "arquivo": nome_arquivo, "modo": modo, "noArquivo": len(lidas), "total": len(novas),
            "incluidas": len(incluidas), "alteradas": len(alteradas), "removidas": len(removidas),
            "exemplos": {
                "incluidas": [novas[k]["conta"] for k in incluidas[:8]],
                "alteradas": [novas[k]["conta"] for k in alteradas[:8]],
                "removidas": [atuais[k]["conta"] for k in removidas[:8]],
            },
            "avisos": avisos[:30],
        }
        if previa:
            return resumo
        resumo["backup"] = _backup("importacao")
        _gravar(novas, _juntar_listas(_estado["listas"] if modo == "mesclar" else {}, listas_arquivo))
        _registrar(f"importou {nome_arquivo} ({modo}): {len(incluidas)} incluída(s), {len(alteradas)} alterada(s), "
                   f"{len(removidas)} removida(s); backup {resumo['backup']}", ip)
        return resumo
