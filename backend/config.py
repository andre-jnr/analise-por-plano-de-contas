"""Configuração lida do .env: porta, unidades ativas, login de cada banco SISMOURA e ajustes.

Para incluir, trocar ou remover unidades basta editar o .env:
  LOJAS=moradadosol                 -> só Morada do Sol
  LOJAS=moradadosol,parque10        -> as duas, nessa ordem (aparece um seletor na tela)
Cada apelido usado em LOJAS precisa do seu bloco LOJA_<APELIDO>_NOME/_SERVIDOR/_BANCO
(e, se a loja tiver login próprio, _USUARIO/_SENHA).

Nada daqui vai para o navegador, a não ser o apelido e o nome de cada unidade.
"""
import os
import re
import unicodedata
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent


def _ler_env():
    """Carrega o .env da pasta do projeto (sem sobrescrever variáveis já definidas no ambiente)."""
    arq = RAIZ / ".env"
    if not arq.exists():
        return
    for linha in arq.read_text(encoding="utf-8-sig").splitlines():
        linha = linha.strip()
        if not linha or linha.startswith("#") or "=" not in linha:
            continue
        nome, valor = linha.split("=", 1)
        os.environ.setdefault(nome.strip(), valor.strip().strip('"').strip("'"))


_ler_env()


def _int(nome, padrao):
    try:
        return int(os.getenv(nome, padrao))
    except ValueError:
        return int(padrao)


PORTA = _int("PORT", "3017")
CACHE_MINUTOS = float(os.getenv("CACHE_MINUTOS", "10") or 10)
TIMEOUT_BANCO = _int("DB_TIMEOUT", "60")
# Período máximo que a tela pode pedir de uma vez (em meses)
MESES_MAX = max(1, _int("MESES_MAX", "24"))
# Período que a tela abre (meses, contando o mês atual)
MESES_PADRAO = max(1, _int("MESES_PADRAO", "3"))
# Cadastro das contas contábeis (plano de contas, classificação, grupo...), editado pela tela
ARQUIVO_CONTAS = RAIZ / (os.getenv("ARQUIVO_CONTAS") or "dados/classificacao.json")
# Planilha antiga: só é lida uma vez, para criar o cadastro quando o JSON ainda não existe
PLANILHA_ANTIGA = RAIZ / "dados" / "classificação_pagamentos.xlsx"
# Usuários do painel (login). As senhas ficam só em hash. O arquivo não vai para o git.
ARQUIVO_USUARIOS = RAIZ / (os.getenv("ARQUIVO_USUARIOS") or "dados/usuarios.json")
# Por quanto tempo o login vale sem precisar entrar de novo (horas)
SESSAO_HORAS = max(1, _int("SESSAO_HORAS", "12"))


def segredo_sessao():
    """Chave que assina o cookie de login. Vem de SEGREDO_SESSAO no .env ou é criada em dados/.segredo_sessao."""
    if os.getenv("SEGREDO_SESSAO"):
        return os.getenv("SEGREDO_SESSAO")
    arq = RAIZ / "dados" / ".segredo_sessao"
    if not arq.exists():
        import secrets
        arq.parent.mkdir(parents=True, exist_ok=True)
        arq.write_text(secrets.token_hex(32), encoding="utf-8")
    return arq.read_text(encoding="utf-8").strip()


def normaliza(s):
    """Maiúsculas, sem acento e sem espaços (a grafia das contas varia entre os bancos)."""
    if not s:
        return ""
    s = unicodedata.normalize("NFD", str(s))
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return re.sub(r"\s+", "", s).upper()


# Contas fora do gerencial usadas só ao criar o cadastro pela primeira vez (separadas por ";").
# Depois disso, a marcação "Fora do gerencial" é feita na aba Classificação das contas.
CONTAS_FORA_INICIAL = [c.strip() for c in os.getenv("CONTAS_FORA", "").split(";") if c.strip()]


def _unidades():
    usuario_padrao = os.getenv("DB_USUARIO", "")
    senha_padrao = os.getenv("DB_SENHA", "")
    lista = []
    for apelido in os.getenv("LOJAS", "").split(","):
        apelido = re.sub(r"[^a-z0-9_]", "", apelido.strip().lower())
        if not apelido or any(u["id"] == apelido for u in lista):
            continue
        p = f"LOJA_{apelido.upper()}_"
        banco = {
            "servidor": os.getenv(p + "SERVIDOR", ""),
            "banco": os.getenv(p + "BANCO", ""),
            "usuario": os.getenv(p + "USUARIO", "") or usuario_padrao,
            "senha": os.getenv(p + "SENHA", "") or senha_padrao,
        }
        lista.append({
            "id": apelido,
            "nome": os.getenv(p + "NOME", "") or apelido,
            "banco": banco,
            "configurada": all(banco.values()),
        })
    return lista


UNIDADES = _unidades()
UNIDADES_POR_ID = {u["id"]: u for u in UNIDADES}
