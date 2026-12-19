"""Usuários do painel (dados/usuarios.json): login, perfis e cadastro feito pelo superusuário.

As senhas nunca são gravadas: só o hash (werkzeug, scrypt/pbkdf2 com sal). O arquivo fica fora do git.

Perfis:
  admin     superusuário: vê tudo, classifica contas e cadastra usuários
  editor    vê tudo e classifica as contas contábeis
  consulta  só vê os relatórios

O primeiro superusuário é criado de um destes jeitos:
  - SUPERUSUARIO / SUPERUSUARIO_SENHA no .env (lido só quando o arquivo ainda não existe);
  - python app.py --novo-superusuario   (pede usuário e senha no terminal; serve também para recuperar o acesso).
"""
import json
import logging
import os
import re
import secrets
import threading
import time
from datetime import datetime

from werkzeug.security import check_password_hash, generate_password_hash

from .config import ARQUIVO_USUARIOS, RAIZ

log = logging.getLogger("pagamentos")
_trava = threading.RLock()
_estado = {"usuarios": {}, "lido_em": None}

PERFIS = {
    "admin": "Superusuário",
    "editor": "Classifica contas",
    "consulta": "Só consulta",
}
SENHA_MIN = 6
LOG_ACESSOS = RAIZ / "logs" / "acessos.log"
_HASH_FALSO = generate_password_hash(secrets.token_hex(8))  # usado quando o usuário não existe (tempo igual)


class ErroUsuario(Exception):
    pass


# ------------------------------------------------------------------ arquivo
def _gravar(usuarios):
    corpo = json.dumps({"versao": 1, "usuarios": sorted(usuarios.values(), key=lambda u: u["usuario"])},
                       ensure_ascii=False, indent=1)
    ARQUIVO_USUARIOS.parent.mkdir(parents=True, exist_ok=True)
    temp = ARQUIVO_USUARIOS.with_suffix(".tmp")
    temp.write_text(corpo, encoding="utf-8")
    os.replace(temp, ARQUIVO_USUARIOS)
    _estado.update(usuarios=usuarios, lido_em=ARQUIVO_USUARIOS.stat().st_mtime)


def carregar():
    """Relê o arquivo se ele mudou. Cria o superusuário do .env na primeira vez."""
    with _trava:
        if not ARQUIVO_USUARIOS.exists():
            _criar_inicial()
            return _estado["usuarios"]
        mtime = ARQUIVO_USUARIOS.stat().st_mtime
        if _estado["lido_em"] != mtime:
            try:
                dados = json.loads(ARQUIVO_USUARIOS.read_text(encoding="utf-8"))
            except (OSError, ValueError) as e:
                raise ErroUsuario(f"não foi possível ler {ARQUIVO_USUARIOS.name}: {e}") from None
            _estado.update(usuarios={u["usuario"]: u for u in dados.get("usuarios", [])}, lido_em=mtime)
        return _estado["usuarios"]


def _criar_inicial():
    nome = (os.getenv("SUPERUSUARIO") or "").strip().lower()
    senha = os.getenv("SUPERUSUARIO_SENHA") or ""
    if not nome or not senha:
        log.warning("Nenhum usuário cadastrado. Rode 'python app.py --novo-superusuario' "
                    "ou preencha SUPERUSUARIO e SUPERUSUARIO_SENHA no .env.")
        _estado.update(usuarios={}, lido_em=None)
        return
    _gravar({nome: _novo(nome, nome.capitalize(), "admin", senha, trocar=False)})
    log.info("Superusuário '%s' criado a partir do .env. Já pode apagar SUPERUSUARIO_SENHA do .env.", nome)
    _registrar(f'superusuário "{nome}" criado a partir do .env', None)


def _registrar(texto, ip):
    LOG_ACESSOS.parent.mkdir(parents=True, exist_ok=True)
    with open(LOG_ACESSOS, "a", encoding="utf-8") as f:
        f.write(f"{datetime.now():%Y-%m-%d %H:%M:%S}  {ip or '-'}  {texto}\n")


# ------------------------------------------------------------------ validação
def _agora():
    return datetime.now().isoformat(timespec="seconds")


def _login_valido(usuario):
    usuario = (usuario or "").strip().lower()
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{2,29}", usuario):
        raise ErroUsuario("o usuário deve ter de 3 a 30 letras sem acento, números, ponto, hífen ou sublinhado")
    return usuario


def _senha_valida(senha):
    if len(senha or "") < SENHA_MIN:
        raise ErroUsuario(f"a senha precisa ter pelo menos {SENHA_MIN} caracteres")
    if len(senha) > 200:
        raise ErroUsuario("senha longa demais")
    return senha


def _novo(usuario, nome, perfil, senha, trocar=True):
    return {
        "usuario": usuario, "nome": nome, "perfil": perfil, "ativo": True,
        "hash": generate_password_hash(_senha_valida(senha)),
        "trocar_senha": trocar, "sessao": secrets.token_hex(8),
        "criado_em": _agora(), "senha_em": _agora(), "ultimo_acesso": None,
    }


def publico(u):
    """O que pode ir para o navegador (nunca o hash)."""
    return {
        "usuario": u["usuario"], "nome": u.get("nome") or u["usuario"], "perfil": u["perfil"],
        "perfilNome": PERFIS.get(u["perfil"], u["perfil"]), "ativo": u.get("ativo", True),
        "trocarSenha": bool(u.get("trocar_senha")), "criadoEm": u.get("criado_em"),
        "ultimoAcesso": u.get("ultimo_acesso"),
    }


def _admins_ativos(usuarios, menos=None):
    return [u for u in usuarios.values() if u["perfil"] == "admin" and u.get("ativo", True) and u["usuario"] != menos]


# ------------------------------------------------------------------ login
_falhas = {}  # (ip, usuario) -> [horários das tentativas erradas]
MAX_FALHAS, JANELA, BLOQUEIO = 5, 10 * 60, 5 * 60


def entrar(usuario, senha, ip):
    """Confere usuário e senha. Devolve o usuário ou levanta ErroUsuario."""
    usuario = (usuario or "").strip().lower()
    chave = (ip, usuario)
    agora = time.time()
    with _trava:
        tentativas = [t for t in _falhas.get(chave, []) if agora - t < JANELA]
        _falhas[chave] = tentativas
        if len(tentativas) >= MAX_FALHAS and agora - tentativas[-1] < BLOQUEIO:
            minutos = int((BLOQUEIO - (agora - tentativas[-1])) // 60) + 1
            raise ErroUsuario(f"muitas tentativas erradas. Tente de novo em {minutos} minuto(s)")
        u = carregar().get(usuario)
        ok = check_password_hash(u["hash"] if u else _HASH_FALSO, senha or "")
        if not u or not ok or not u.get("ativo", True):
            _falhas[chave].append(agora)
            _registrar(f'login recusado: "{usuario}"', ip)
            raise ErroUsuario("usuário ou senha incorretos")
        _falhas.pop(chave, None)
        usuarios = dict(_estado["usuarios"])
        usuarios[usuario] = {**u, "ultimo_acesso": _agora()}
        _gravar(usuarios)
        _registrar(f'login: "{usuario}"', ip)
        return usuarios[usuario]


def da_sessao(usuario, sessao):
    """Usuário da sessão, se ainda for válido (ativo e com a mesma senha de quando entrou)."""
    try:
        u = carregar().get(usuario or "")
    except ErroUsuario:
        return None
    if not u or not u.get("ativo", True) or u.get("sessao") != sessao:
        return None
    return u


def trocar_minha_senha(usuario, atual, nova, ip):
    with _trava:
        usuarios = dict(carregar())
        u = usuarios.get(usuario)
        if not u or not check_password_hash(u["hash"], atual or ""):
            raise ErroUsuario("a senha atual está incorreta")
        if atual == nova:
            raise ErroUsuario("a nova senha precisa ser diferente da atual")
        usuarios[usuario] = {**u, "hash": generate_password_hash(_senha_valida(nova)), "trocar_senha": False,
                             "sessao": secrets.token_hex(8), "senha_em": _agora()}
        _gravar(usuarios)
        _registrar(f'"{usuario}" trocou a própria senha', ip)
        return usuarios[usuario]


# ------------------------------------------------------------------ cadastro (superusuário)
def lista():
    return [publico(u) for u in sorted(carregar().values(), key=lambda u: (u.get("nome") or u["usuario"]).lower())]


def salvar(d, autor, ip):
    """Cria (novo=True) ou altera um usuário. Senha vazia na alteração mantém a atual."""
    with _trava:
        usuarios = dict(carregar())
        novo = bool(d.get("novo"))
        login = _login_valido(d.get("usuario"))
        nome = re.sub(r"\s+", " ", str(d.get("nome") or "")).strip()[:80]
        if not nome:
            raise ErroUsuario("informe o nome")
        perfil = d.get("perfil")
        if perfil not in PERFIS:
            raise ErroUsuario("perfil inválido")
        senha = d.get("senha") or ""
        trocar = bool(d.get("trocarSenha", True))
        if novo:
            if login in usuarios:
                raise ErroUsuario(f'o usuário "{login}" já existe')
            usuarios[login] = _novo(login, nome, perfil, senha, trocar)
            _gravar(usuarios)
            _registrar(f'"{autor}" criou o usuário "{login}" ({perfil})', ip)
            return publico(usuarios[login])

        u = usuarios.get(login)
        if not u:
            raise ErroUsuario("usuário não encontrado")
        ativo = bool(d.get("ativo", True))
        if login == autor and (not ativo or perfil != "admin"):
            raise ErroUsuario("você não pode desativar nem tirar o perfil de superusuário de si mesmo")
        if u["perfil"] == "admin" and (perfil != "admin" or not ativo) and not _admins_ativos(usuarios, menos=login):
            raise ErroUsuario("precisa ficar pelo menos um superusuário ativo")
        alterado = {**u, "nome": nome, "perfil": perfil, "ativo": ativo}
        mudou = [k for k in ("nome", "perfil", "ativo") if u.get(k) != alterado[k]]
        if senha:
            alterado.update(hash=generate_password_hash(_senha_valida(senha)), trocar_senha=trocar,
                            senha_em=_agora())
            mudou.append("senha")
        if senha or not ativo:
            alterado["sessao"] = secrets.token_hex(8)  # derruba as sessões abertas desse usuário
        usuarios[login] = alterado
        _gravar(usuarios)
        if mudou:
            _registrar(f'"{autor}" alterou o usuário "{login}": {", ".join(mudou)}', ip)
        return publico(alterado)


def excluir(login, autor, ip):
    with _trava:
        usuarios = dict(carregar())
        u = usuarios.get(login)
        if not u:
            raise ErroUsuario("usuário não encontrado")
        if login == autor:
            raise ErroUsuario("você não pode excluir o próprio usuário")
        if u["perfil"] == "admin" and not _admins_ativos(usuarios, menos=login):
            raise ErroUsuario("precisa ficar pelo menos um superusuário ativo")
        del usuarios[login]
        _gravar(usuarios)
        _registrar(f'"{autor}" excluiu o usuário "{login}"', ip)


def criar_superusuario_terminal():
    """python app.py --novo-superusuario: cria (ou redefine) um superusuário pelo terminal."""
    import getpass
    login = _login_valido(input("Usuário: "))
    nome = input("Nome (Enter = igual ao usuário): ").strip() or login.capitalize()
    senha = getpass.getpass("Senha: ")
    if senha != getpass.getpass("Repita a senha: "):
        raise ErroUsuario("as senhas não conferem")
    with _trava:
        usuarios = dict(carregar())
        usuarios[login] = {**_novo(login, nome, "admin", senha, trocar=False),
                           **({"criado_em": usuarios[login]["criado_em"]} if login in usuarios else {})}
        _gravar(usuarios)
        _registrar(f'superusuário "{login}" criado/redefinido pelo terminal', None)
    print(f'Superusuário "{login}" pronto.')
