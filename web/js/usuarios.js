/* Aba "Usuários" (só o superusuário vê) e a troca da própria senha (todos).
   Os usuários ficam em dados/usuarios.json no servidor; a senha nunca volta para a tela. */
(function () {
  const { esc, fmtNumero, api, postJSON, janela, aviso, gerarSenha, simplifica } = window.U;
  let P;        // Painel (app.js)
  let tabela;
  let lista = [];
  let carregado = false;
  let senhaMinima = 6;

  const PERFIS = [
    { id: "admin", nome: "Superusuário", texto: "Vê tudo, classifica as contas e cadastra usuários." },
    { id: "editor", nome: "Classifica contas", texto: "Vê tudo e altera a classificação das contas." },
    { id: "consulta", nome: "Só consulta", texto: "Vê os relatórios e exporta, sem alterar nada." },
  ];
  const nomePerfil = (id) => (PERFIS.find((p) => p.id === id) || {}).nome || id;
  const eu = () => P.S.usuario || {};

  function quando(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    return isNaN(d) ? iso : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  const iniciais = (nome) => String(nome || "?").trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join("").toUpperCase();

  // ---------------------------------------------------------------- tabela
  const colunas = () => [
    { chave: "nome", titulo: "Nome", tipo: "texto", largura: 220,
      fmt: (v, u) => `<span class="usuario-linha"><span class="avatar avatar-${esc(u.perfil)}" aria-hidden="true">${esc(iniciais(u.nome))}</span>
        <span>${esc(u.nome)}${u.usuario === eu().usuario ? ' <small class="col-suave">(você)</small>' : ""}</span></span>` },
    { chave: "usuario", titulo: "Usuário", tipo: "texto" },
    { chave: "perfilNome", titulo: "Perfil", tipo: "texto",
      fmt: (v, u) => `<span class="selo selo-${esc(u.perfil)}">${esc(v)}</span>` },
    { chave: "situacao", titulo: "Situação", tipo: "texto",
      fmt: (v) => (v === "Ativo" ? `<span class="status-ok">● Ativo</span>`
        : v === "Inativo" ? `<span class="status-neutro">● Inativo</span>`
          : `<span class="status-alerta">● ${esc(v)}</span>`) },
    { chave: "acesso", titulo: "Último acesso", tipo: "data",
      fmt: (v, u) => (u.ultimoAcesso ? esc(quando(u.ultimoAcesso)) : `<span class="col-suave">Nunca entrou</span>`) },
    { chave: "criado", titulo: "Criado em", tipo: "data", fmt: (v, u) => esc(quando(u.criadoEm)) },
  ];

  function linhas() {
    return lista.map((u) => ({
      ...u,
      situacao: !u.ativo ? "Inativo" : u.trocarSenha ? "Vai criar a senha no 1º acesso" : "Ativo",
      acesso: u.ultimoAcesso ? u.ultimoAcesso.slice(0, 10) : "",
      criado: u.criadoEm ? u.criadoEm.slice(0, 10) : "",
    }));
  }

  function iniciar(painel) {
    P = painel;
    tabela = new window.Tabela(document.querySelector("#tb-usuarios"), {
      titulo: "Usuários do painel",
      subtitulo: "Clique num usuário para mudar o perfil, trocar a senha ou desativar.",
      arquivo: () => "Usuarios do painel",
      porPagina: 50, ordem: { chave: "nome", dir: "asc" },
      aoClicar: (u) => editar(u), dica: "Editar o usuário",
      colunas: colunas(),
    });
    document.querySelector("#btn-novo-usuario").addEventListener("click", () => editar(null));
  }

  async function carregar() {
    const r = await api("/api/usuarios");
    lista = r.usuarios;
    senhaMinima = r.senhaMinima || senhaMinima;
    carregado = true;
  }

  async function render() {
    if (!tabela || eu().perfil !== "admin") return;
    if (!carregado) {
      try { await carregar(); } catch (e) { aviso(e.message, "erro"); return; }
    }
    tabela.definir(linhas(), colunas(), { manterPagina: true });
    const ativos = lista.filter((u) => u.ativo);
    const kpi = (rotulo, valor, sub) => `<div class="kpi"><span class="kpi-rotulo">${rotulo}</span>
      <span class="kpi-valor">${valor}</span><span class="kpi-sub">${sub}</span></div>`;
    document.querySelector("#kpis-usuarios").innerHTML = [
      kpi("Usuários ativos", fmtNumero(ativos.length), `${fmtNumero(lista.length - ativos.length)} inativo(s)`),
      ...PERFIS.map((p) => kpi(p.nome, fmtNumero(ativos.filter((u) => u.perfil === p.id).length), esc(p.texto))),
    ].join("");
  }

  // ---------------------------------------------------------------- incluir / editar
  /** Sugere o login a partir do nome: "Maria da Silva" -> "maria.silva". */
  function sugerirLogin(nome) {
    const partes = simplifica(nome).replace(/[^a-z0-9\s]/g, "").split(/\s+/).filter((p) => p && !["da", "de", "do", "das", "dos", "e"].includes(p));
    if (!partes.length) return "";
    const base = partes.length > 1 ? `${partes[0]}.${partes[partes.length - 1]}` : partes[0];
    let login = base.slice(0, 30);
    for (let i = 2; lista.some((u) => u.usuario === login); i++) login = `${base.slice(0, 27)}${i}`;
    return login;
  }

  function editar(u) {
    const novo = !u;
    const proprio = u && u.usuario === eu().usuario;
    const perfilAtual = u ? u.perfil : "consulta";
    const opcoesPerfil = PERFIS.map((p) => `
      <label class="opcao-perfil"><input type="radio" name="perfil" value="${p.id}" ${perfilAtual === p.id ? "checked" : ""}
        ${proprio && p.id !== "admin" ? "disabled" : ""}>
        <span><b><i class="avatar avatar-${p.id}" aria-hidden="true"></i>${esc(p.nome)}</b><small>${esc(p.texto)}</small></span></label>`).join("");
    const d = janela({
      titulo: novo ? "Novo usuário" : "Editar usuário",
      largura: 600,
      corpo: `
        <div class="form-2">
          <label class="campo-form">Nome
            <input name="nome" value="${esc(u?.nome || "")}" maxlength="80" required autocomplete="off" placeholder="Ex.: Maria da Silva">
          </label>
          <label class="campo-form">Usuário (login)
            <input name="usuario" value="${esc(u?.usuario || "")}" maxlength="30" required autocomplete="off" autocapitalize="none" spellcheck="false"
              ${novo ? "" : "readonly"} placeholder="maria.silva">
            <small>${novo ? "Letras sem acento, números, ponto ou hífen. Não muda depois." : "O usuário não muda."}</small>
          </label>
        </div>
        <fieldset class="campo-form"><legend>Perfil</legend><div class="opcoes-perfil">${opcoesPerfil}</div>
          ${proprio ? "<small>Você não pode tirar o perfil de superusuário de si mesmo.</small>" : ""}</fieldset>
        <div class="campo-form">
          <label for="senha-usuario">${novo ? "Senha inicial" : "Nova senha"}</label>
          <div class="senha-linha">
            <input id="senha-usuario" name="senha" type="text" autocomplete="new-password" spellcheck="false"
              value="${novo ? gerarSenha() : ""}" placeholder="${novo ? "" : "Deixe vazio para manter a senha atual"}">
            <button type="button" class="btn btn-fantasma" data-gerar title="Gerar uma senha fácil de ditar">Gerar</button>
          </div>
          <small>Pelo menos ${senhaMinima} caracteres.</small>
        </div>
        <label class="interruptor" data-trocar ${novo ? "" : "hidden"}><input type="checkbox" name="trocarSenha" checked><span class="trilho" aria-hidden="true"></span>
          <span>Pedir para a pessoa criar a própria senha no primeiro acesso<small>Ela entra com a senha acima e logo em seguida escolhe uma nova.</small></span></label>
        ${novo ? "" : `<label class="interruptor"><input type="checkbox" name="ativo" ${u.ativo ? "checked" : ""} ${proprio ? "disabled" : ""}><span class="trilho" aria-hidden="true"></span>
          <span>Ativo<small>${proprio ? "Você não pode desativar o próprio usuário." : "Desativado, o usuário não consegue entrar e a sessão aberta dele cai."}</small></span></label>`}`,
    });
    const form = d.querySelector("form");
    const nome = form.querySelector("[name=nome]");
    const login = form.querySelector("[name=usuario]");
    const senha = form.querySelector("[name=senha]");
    const trocar = d.querySelector("[data-trocar]");
    let loginMexido = !novo;
    login.addEventListener("input", () => { loginMexido = true; });
    nome.addEventListener("input", () => { if (!loginMexido) login.value = sugerirLogin(nome.value); });
    d.querySelector("[data-gerar]").addEventListener("click", () => { senha.value = gerarSenha(); trocar.hidden = false; senha.focus(); senha.select(); });
    senha.addEventListener("input", () => { trocar.hidden = !senha.value; });

    const rod = d.querySelector(".janela-rodape");
    rod.innerHTML = `
      ${!novo && !proprio ? `<button type="button" class="btn btn-perigo" data-excluir>Excluir</button>` : ""}
      <span class="espaco"></span>
      <button type="button" class="btn btn-fantasma" data-cancelar>Cancelar</button>
      <button type="submit" class="btn btn-primario">${novo ? "Criar usuário" : "Salvar"}</button>`;
    rod.querySelector("[data-cancelar]").addEventListener("click", () => d.close());
    const excluir = rod.querySelector("[data-excluir]");
    excluir?.addEventListener("click", async () => {
      if (!excluir.dataset.confirmar) {
        excluir.dataset.confirmar = "1";
        excluir.textContent = `Clique de novo para excluir ${u.usuario}`;
        return;
      }
      try {
        await postJSON("/api/usuarios/excluir", { usuario: u.usuario });
        lista = lista.filter((x) => x.usuario !== u.usuario);
        d.close();
        aviso(`Usuário ${u.usuario} excluído.`, "ok");
        render();
      } catch (err) { aviso(err.message, "erro"); }
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const dados = {
        novo,
        nome: nome.value.trim(),
        usuario: login.value.trim().toLowerCase(),
        perfil: (form.querySelector("[name=perfil]:checked") || {}).value || perfilAtual,
        senha: senha.value,
        trocarSenha: form.querySelector("[name=trocarSenha]").checked,
        ativo: novo ? true : form.querySelector("[name=ativo]").checked,
      };
      if (!dados.nome) { aviso("Informe o nome.", "erro"); nome.focus(); return; }
      if (!dados.usuario) { aviso("Informe o usuário.", "erro"); login.focus(); return; }
      if ((novo || dados.senha) && dados.senha.length < senhaMinima) {
        aviso(`A senha precisa ter pelo menos ${senhaMinima} caracteres.`, "erro"); senha.focus(); return;
      }
      const botao = form.querySelector("[type=submit]");
      botao.disabled = true;
      try {
        const r = await postJSON("/api/usuarios", dados);
        const i = lista.findIndex((x) => x.usuario === r.usuario.usuario);
        if (i >= 0) lista[i] = r.usuario; else lista.push(r.usuario);
        if (r.usuario.usuario === eu().usuario) Object.assign(P.S.usuario, r.usuario);
        d.close();
        render();
        if (dados.senha) mostrarAcesso(r.usuario, dados.senha, novo);
        else aviso(`${r.usuario.nome}: salvo.`, "ok");
      } catch (err) {
        aviso(err.message, "erro");
      } finally {
        botao.disabled = false;
      }
    });
    (novo ? nome : form.querySelector("[name=perfil]:checked") || nome).focus();
  }

  /** Depois de criar o usuário (ou trocar a senha dele): os dados para passar à pessoa, com botão de copiar. */
  function mostrarAcesso(u, senha, novo) {
    const endereco = `${location.origin}/`;
    const texto = `Painel de análise de custos\nEndereço: ${endereco}\nUsuário: ${u.usuario}\nSenha: ${senha}` +
      (u.trocarSenha ? "\nNo primeiro acesso, o painel pede para você criar a sua senha." : "");
    const d = janela({
      titulo: novo ? "Usuário criado" : "Senha alterada",
      largura: 480,
      corpo: `
        <p class="janela-texto">Passe estes dados para <b>${esc(u.nome)}</b>. A senha não aparece de novo depois que esta janela fechar.</p>
        <dl class="acesso-dados">
          <dt>Endereço</dt><dd>${esc(endereco)}</dd>
          <dt>Usuário</dt><dd><code>${esc(u.usuario)}</code></dd>
          <dt>Senha</dt><dd><code>${esc(senha)}</code></dd>
        </dl>
        ${u.trocarSenha ? '<p class="janela-info">No primeiro acesso, o painel pede para a pessoa criar a própria senha.</p>' : ""}`,
    });
    const rod = d.querySelector(".janela-rodape");
    rod.innerHTML = `<span class="espaco"></span>
      <button type="button" class="btn btn-fantasma" data-copiar>Copiar</button>
      <button type="submit" class="btn btn-primario">Pronto</button>`;
    rod.querySelector("[data-copiar]").addEventListener("click", async (e) => {
      const ok = await copiar(texto);
      e.currentTarget.textContent = ok ? "Copiado ✓" : "Não deu para copiar";
    });
  }

  async function copiar(texto) {
    try {
      await navigator.clipboard.writeText(texto);
      return true;
    } catch {
      // http na rede interna não é "contexto seguro": usa o jeito antigo
      const t = document.createElement("textarea");
      t.value = texto;
      t.style.position = "fixed";
      t.style.opacity = "0";
      document.querySelector("dialog[open]")?.appendChild(t) || document.body.appendChild(t);
      t.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch { /* */ }
      t.remove();
      return ok;
    }
  }

  // ---------------------------------------------------------------- minha senha
  /** Troca a própria senha. obrigatoria: primeiro acesso, a janela não fecha sem trocar (só sair). */
  function trocarMinhaSenha({ obrigatoria = false } = {}) {
    return new Promise((resolve) => {
      const d = janela({
        titulo: obrigatoria ? "Crie a sua senha" : "Trocar minha senha",
        largura: 440,
        fixa: obrigatoria,
        corpo: `
          ${obrigatoria ? `<p class="janela-texto">Olá, <b>${esc(eu().nome)}</b>. Este é o seu primeiro acesso: troque a senha que recebeu por uma só sua.</p>` : ""}
          <label class="campo-form">${obrigatoria ? "Senha que você recebeu" : "Senha atual"}
            <input type="password" name="atual" autocomplete="current-password" required></label>
          <label class="campo-form">Nova senha
            <input type="password" name="nova" autocomplete="new-password" required minlength="${senhaMinima}">
            <small>Pelo menos ${senhaMinima} caracteres.</small></label>
          <label class="campo-form">Repita a nova senha
            <input type="password" name="repetir" autocomplete="new-password" required></label>`,
      });
      const rod = d.querySelector(".janela-rodape");
      rod.innerHTML = `${obrigatoria ? '<button type="button" class="btn btn-fantasma" data-sair>Sair</button>' : ""}
        <span class="espaco"></span>
        ${obrigatoria ? "" : '<button type="button" class="btn btn-fantasma" data-cancelar>Cancelar</button>'}
        <button type="submit" class="btn btn-primario">Salvar a senha</button>`;
      rod.querySelector("[data-cancelar]")?.addEventListener("click", () => d.close());
      rod.querySelector("[data-sair]")?.addEventListener("click", sair);
      const form = d.querySelector("form");
      let trocou = false;
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const atual = form.atual.value, nova = form.nova.value;
        if (nova.length < senhaMinima) { aviso(`A nova senha precisa ter pelo menos ${senhaMinima} caracteres.`, "erro"); form.nova.focus(); return; }
        if (nova !== form.repetir.value) { aviso("As duas senhas novas não conferem.", "erro"); form.repetir.focus(); return; }
        const botao = form.querySelector("[type=submit]");
        botao.disabled = true;
        try {
          const r = await postJSON("/api/eu/senha", { atual, nova });
          Object.assign(P.S.usuario, r.usuario);
          trocou = true;
          d.close();
          aviso("Senha trocada.", "ok");
        } catch (err) {
          aviso(err.message, "erro");
          botao.disabled = false;
        }
      });
      d.addEventListener("close", () => resolve(trocou));
      form.atual.focus();
    });
  }

  async function sair() {
    try { await postJSON("/api/logout", {}); } catch { /* sai mesmo assim */ }
    location.href = "/login";
  }

  window.Usuarios = { iniciar, render, trocarMinhaSenha, sair, nomePerfil, iniciais };
})();
