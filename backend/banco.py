"""Acesso somente leitura ao SQL Server (SISMOURA) de cada unidade configurada no .env."""
import logging

import mssql_python

from .config import TIMEOUT_BANCO

log = logging.getLogger("pagamentos")

# READ UNCOMMITTED: não trava o PDV. NOCOUNT: evita resultados vazios antes do SELECT.
_PREFIXO = "SET NOCOUNT ON; SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;\n"


class ErroBanco(Exception):
    """Erro com mensagem segura para o navegador (sem servidor, banco, usuário ou senha)."""


def _string_conexao(banco):
    esc = lambda v: "{" + str(v).replace("}", "}}") + "}"
    return (f"Server={banco['servidor']};Database={banco['banco']};"
            f"UID={esc(banco['usuario'])};PWD={esc(banco['senha'])};"
            "Encrypt=yes;TrustServerCertificate=yes")


def _motivo(exc):
    """Resume o erro do driver sem expor detalhes da infraestrutura."""
    t = str(exc).lower()
    if "login failed" in t or "18456" in t:
        return "usuário ou senha do banco recusados (confira o .env)"
    if "timeout" in t or "timed out" in t:
        return "o banco demorou demais para responder"
    if any(x in t for x in ("network", "server was not found", "could not open", "tcp provider", "named pipes", "08001")):
        return "o servidor do banco não respondeu (fora da rede ou desligado)"
    if "invalid object" in t or "invalid column" in t:
        return "a estrutura do banco é diferente da esperada"
    return "erro ao consultar o banco"


class Conexao:
    """Uma conexão por requisição, reaproveitada entre as consultas (conectar é o passo lento)."""

    def __init__(self, unidade):
        self.unidade = unidade
        self.conn = None

    def __enter__(self):
        if not self.unidade["configurada"]:
            raise ErroBanco(f"a unidade {self.unidade['nome']} está incompleta no .env")
        try:
            self.conn = mssql_python.connect(_string_conexao(self.unidade["banco"]),
                                             timeout=TIMEOUT_BANCO, autocommit=False)
            self.conn.timeout = TIMEOUT_BANCO * 2
        except Exception as e:  # noqa: BLE001
            log.error("[%s] conexão falhou: %s", self.unidade["id"], e)
            raise ErroBanco(_motivo(e)) from None
        return self

    def __exit__(self, *_):
        if self.conn is not None:
            try:
                self.conn.rollback()
            finally:
                self.conn.close()

    def consultar(self, sql, params=()):
        """Executa um SELECT e devolve a lista de linhas como dicionários."""
        if not sql.lstrip().upper().startswith(("SELECT", "WITH")):
            raise ValueError("Somente consultas de leitura.")
        try:
            cur = self.conn.cursor()
            cur.execute(_PREFIXO + sql, *params)
            while cur.description is None and cur.nextset():
                pass
            colunas = [c[0] for c in cur.description]
            return [dict(zip(colunas, linha)) for linha in cur.fetchall()]
        except Exception as e:  # noqa: BLE001
            log.error("[%s] consulta falhou: %s", self.unidade["id"], e)
            raise ErroBanco(_motivo(e)) from None
