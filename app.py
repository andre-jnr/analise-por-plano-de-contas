"""Relatório de pagamentos por plano de contas: análise de custos variáveis, fixos e ativos.

Dados ao vivo do SISMOURA (somente leitura) das unidades listadas em LOJAS no .env.

  python app.py             -> modo local: só este computador (http://localhost:PORTA)
  python app.py --producao  -> servidor da empresa: Waitress, aceita acesso da rede
  python app.py --testar    -> testa a conexão com o banco de cada unidade (diagnóstico)
"""
import hmac
import json
import logging
import socket
import sys
import threading
import time
from datetime import date
from urllib.parse import quote

from flask import Flask, Response, request, send_from_directory

from backend import cadastro, consultas, exportar
from backend.banco import Conexao, ErroBanco
from backend.config import (CACHE_MINUTOS, MESES_MAX, MESES_PADRAO, PORTA, RAIZ, SENHA_CADASTRO, UNIDADES,
                            UNIDADES_POR_ID)

PORTA_OCUPADA = 3
WEB = RAIZ / "web"
MESES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"]

logging.basicConfig(level=logging.INFO, format="%(asctime)s  %(message)s", datefmt="%Y-%m-%d %H:%M:%S")
log = logging.getLogger("pagamentos")

app = Flask(__name__, static_folder=None)
app.config["MAX_CONTENT_LENGTH"] = 60 * 1024 * 1024  # exportação de tabelas grandes


# ------------------------------------------------------------------
# Cache simples por chave (evita consultar o banco a cada clique)
# ------------------------------------------------------------------
_cache = {}
_travas = {}
_trava_global = threading.Lock()


def _em_cache(chave, gerar, atualizar=False):
    with _trava_global:
        trava = _travas.setdefault(chave, threading.Lock())
    with trava:
        item = _cache.get(chave)
        if not atualizar and item and time.time() - item["quando"] < CACHE_MINUTOS * 60:
            return item["dados"], item["quando"]
        dados = gerar()
        _cache[chave] = {"dados": dados, "quando": time.time()}
        return dados, _cache[chave]["quando"]


def _json(obj, status=200):
    return Response(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), status=status,
                    mimetype="application/json")


def soma_meses(d, n):
    m = d.year * 12 + d.month - 1 + n
    return date(m // 12, m % 12 + 1, 1)


def _mes(texto):
    """'2026-12' -> date(2026, 12, 1)."""
    try:
        ano, mes = str(texto).split("-")[:2]
        return date(int(ano), int(mes), 1)
    except (TypeError, ValueError):
        return None


def _unidade():
    uid = (request.args.get("unidade") or "").strip().lower()
    if not uid and len(UNIDADES) == 1:
        uid = UNIDADES[0]["id"]
    return UNIDADES_POR_ID.get(uid)


# ------------------------------------------------------------------
# Rotas
# ------------------------------------------------------------------
@app.get("/")
def index():
    return send_from_directory(WEB, "index.html")


@app.get("/<path:arquivo>")
def estaticos(arquivo):
    # só serve o que está dentro de web/ (o .env, a planilha e o código Python ficam fora)
    return send_from_directory(WEB, arquivo)


@app.get("/api/config")
def api_config():
    hoje = date.today()
    atual = date(hoje.year, hoje.month, 1)
    return _json({
        "unidades": [{"id": u["id"], "nome": u["nome"], "configurada": u["configurada"]} for u in UNIDADES],
        "periodoPadrao": {"inicio": soma_meses(atual, -(MESES_PADRAO - 1)).isoformat()[:7], "fim": atual.isoformat()[:7]},
        "mesesMax": MESES_MAX,
        "hoje": hoje.isoformat(),
        "cadastroComSenha": bool(SENHA_CADASTRO),
    })


@app.get("/api/dados")
def api_dados():
    unidade = _unidade()
    if not unidade:
        return _json({"erro": "Unidade não configurada no .env."}, 400)
    ini, fim = _mes(request.args.get("inicio")), _mes(request.args.get("fim"))
    if not ini or not fim:
        return _json({"erro": "Período inválido."}, 400)
    if ini > fim:
        return _json({"erro": "O mês inicial é depois do mês final."}, 400)
    meses = (fim.year - ini.year) * 12 + fim.month - ini.month + 1
    if meses > MESES_MAX:
        return _json({"erro": f"Período muito longo (máximo de {MESES_MAX} meses)."}, 400)

    # busca também o mês anterior ao período: é a base da variação do primeiro mês
    base = soma_meses(ini, -1)
    atualizar = request.args.get("atualizar") == "1"
    chave = ("dados", unidade["id"], base, fim)
    inicio = time.time()
    try:
        dados, quando = _em_cache(chave, lambda: _com_conexao(unidade, consultas.dados, base, soma_meses(fim, 1)),
                                  atualizar)
    except ErroBanco as e:
        return _json({"erro": f"Não foi possível consultar o SISMOURA ({unidade['nome']}): {e}."}, 502)
    log.info("[%s] %s a %s: %d pagamentos, %d em aberto (%.1fs)", unidade["id"], ini, fim,
             len(dados["pagos"]), len(dados["abertos"]), time.time() - inicio)
    lista_meses = [soma_meses(base, i) for i in range(meses + 1)]
    return _json({
        **dados,
        "unidade": {"id": unidade["id"], "nome": unidade["nome"]},
        "meses": [{"chave": m.isoformat()[:7], "rotulo": f"{MESES[m.month - 1]}/{str(m.year)[2:]}",
                   "base": i == 0} for i, m in enumerate(lista_meses)],
        "hoje": date.today().isoformat(),
        "atualizadoEm": int(quando * 1000),
    })


@app.post("/api/exportar")
def api_exportar():
    d = request.get_json(silent=True) or {}
    colunas, linhas = d.get("colunas") or [], d.get("linhas") or []
    if not colunas or not isinstance(linhas, list):
        return _json({"erro": "Nada para exportar."}, 400)
    try:
        conteudo = exportar.gerar(str(d.get("titulo") or "Tabela"), colunas, linhas, str(d.get("subtitulo") or ""))
    except ValueError as e:
        return _json({"erro": str(e)}, 400)
    nome = exportar.nome_arquivo(d.get("arquivo") or d.get("titulo"))
    return Response(conteudo, mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(nome)}"})


# ------------------------------------------------------------------
# Cadastro das contas contábeis (dados/classificacao.json)
# ------------------------------------------------------------------
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _senha_ok():
    """Com SENHA_CADASTRO no .env, as alterações exigem a senha (cabeçalho X-Senha-Cadastro)."""
    if not SENHA_CADASTRO:
        return True
    enviada = request.headers.get("X-Senha-Cadastro", "")
    return hmac.compare_digest(enviada.encode("utf-8"), SENHA_CADASTRO.encode("utf-8"))


def _alteracao(funcao):
    if not _senha_ok():
        return _json({"erro": "Senha do cadastro incorreta.", "senha": True}, 401)
    try:
        return funcao()
    except cadastro.ErroCadastro as e:
        return _json({"erro": f"{str(e)[:1].upper()}{str(e)[1:]}."}, 400)


@app.get("/api/contas")
def api_contas():
    try:
        return _json(cadastro.lista())
    except cadastro.ErroCadastro as e:
        return _json({"erro": str(e)}, 500)


def _contas_banco(unidade, atualizar=False):
    """Contas contábeis do SISMOURA da unidade (em cache, como os pagamentos)."""
    dados, _ = _em_cache(("contas_banco", unidade["id"]),
                         lambda: _com_conexao(unidade, consultas.contas_banco), atualizar)
    return dados


@app.get("/api/contas-banco")
def api_contas_banco():
    unidade = _unidade()
    if not unidade:
        return _json({"erro": "Unidade não configurada no .env."}, 400)
    try:
        contas = _contas_banco(unidade, request.args.get("atualizar") == "1")
    except ErroBanco as e:
        return _json({"erro": f"Não foi possível ler as contas contábeis do SISMOURA ({unidade['nome']}): {e}."}, 502)
    return _json({"unidade": {"id": unidade["id"], "nome": unidade["nome"]}, "contas": contas})


@app.post("/api/contas")
def api_contas_salvar():
    """Classifica uma conta. Só aceita conta que existe no SISMOURA da unidade (ou que já tem classificação)."""
    d = request.get_json(silent=True) or {}
    unidade = UNIDADES_POR_ID.get(str(d.get("unidade") or "").lower()) or (UNIDADES[0] if len(UNIDADES) == 1 else None)

    def salvar():
        do_banco = None
        if unidade:
            try:
                do_banco = next((c for c in _contas_banco(unidade)
                                 if cadastro.normaliza(c["conta"]) == cadastro.normaliza(d.get("conta"))), None)
            except ErroBanco as e:
                raise cadastro.ErroCadastro(f"não foi possível conferir a conta no SISMOURA ({e})") from None
        if do_banco:
            d["conta"] = do_banco["conta"]  # grava com o nome exato do SISMOURA
        conta = cadastro.salvar(d, request.remote_addr, existe_no_banco=bool(do_banco))
        return _json({"conta": conta, "listas": cadastro.lista()["listas"]})
    return _alteracao(salvar)


@app.post("/api/contas/listas/remover")
def api_contas_lista_remover():
    d = request.get_json(silent=True) or {}
    return _alteracao(lambda: _json({"listas": cadastro.remover_da_lista(d.get("campo"), d.get("valor"), request.remote_addr)}))


@app.post("/api/contas/excluir")
def api_contas_excluir():
    d = request.get_json(silent=True) or {}
    return _alteracao(lambda: (cadastro.excluir(d.get("conta"), request.remote_addr), _json({"ok": True}))[1])


@app.get("/api/contas/exportar")
def api_contas_exportar():
    data = time.strftime("%Y-%m-%d")
    if request.args.get("formato") == "xlsx":
        conteudo, nome, tipo = cadastro.exportar_xlsx(), f"classificacao_contas_{data}.xlsx", XLSX
    else:
        conteudo, nome, tipo = cadastro.exportar_json(), f"classificacao_contas_{data}.json", "application/json"
    return Response(conteudo, mimetype=tipo, headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(nome)}"})


@app.post("/api/contas/importar")
def api_contas_importar():
    arq = request.files.get("arquivo")
    if not arq:
        return _json({"erro": "Escolha um arquivo .json ou .xlsx."}, 400)
    conteudo = arq.read()
    if len(conteudo) > 10 * 1024 * 1024:
        return _json({"erro": "Arquivo grande demais (máximo de 10 MB)."}, 400)
    modo = request.form.get("modo", "mesclar")
    previa = request.form.get("confirmar") != "1"
    return _alteracao(lambda: _json(cadastro.importar(conteudo, arq.filename, modo, previa, request.remote_addr)))


def _com_conexao(unidade, funcao, *args):
    with Conexao(unidade) as con:
        return funcao(con, *args)


@app.errorhandler(404)
def nao_encontrado(_):
    if request.path.startswith("/api/"):
        return _json({"erro": "Rota não encontrada."}, 404)
    return Response("Página não encontrada.", 404)


# ------------------------------------------------------------------
# Inicialização
# ------------------------------------------------------------------
def _porta_livre(porta):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        return s.connect_ex(("127.0.0.1", porta)) != 0


def _testar():
    if not UNIDADES:
        print("Nenhuma unidade em LOJAS no .env.")
        return 1
    falhas = 0
    for u in UNIDADES:
        try:
            with Conexao(u) as con:
                con.consultar("SELECT TOP 1 Codigo FROM Contas_Pagar")
            print(f"{u['nome']}: OK")
        except ErroBanco as e:
            falhas += 1
            print(f"{u['nome']}: FALHOU ({e})")
    return 1 if falhas else 0


def main():
    args = sys.argv[1:]
    if "--testar" in args:
        sys.exit(_testar())

    if not UNIDADES:
        log.warning("Nenhuma unidade em LOJAS no .env: o painel vai abrir vazio. Veja o README.")
    for u in UNIDADES:
        if not u["configurada"]:
            log.warning("A unidade %s está incompleta no .env (servidor, banco, usuário ou senha).", u["id"])
    try:
        cadastro.carregar()
    except cadastro.ErroCadastro as e:
        log.warning("Cadastro de contas: %s", e)

    if not _porta_livre(PORTA):
        log.error("A porta %s já está em uso. Feche o outro programa ou ajuste PORT no .env.", PORTA)
        sys.exit(PORTA_OCUPADA)

    nomes = ", ".join(u["nome"] for u in UNIDADES) or "nenhuma unidade"
    if "--producao" in args:
        from waitress import serve
        log.info("Pagamentos por plano de contas (%s) em http://0.0.0.0:%s", nomes, PORTA)
        serve(app, host="0.0.0.0", port=PORTA, threads=8)
    else:
        log.info("Pagamentos por plano de contas (%s) em http://localhost:%s", nomes, PORTA)
        app.run(host="127.0.0.1", port=PORTA, debug=False, threaded=True)


if __name__ == "__main__":
    main()
