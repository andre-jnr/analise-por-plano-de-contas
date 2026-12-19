/* Aba "Contas contábeis": cadastro do plano de contas, classificação e grupo de cada conta.
   Grava em dados/classificacao.json pelo servidor. Importa e exporta (JSON ou Excel).
   Usa o objeto Painel (app.js) para ler os pagamentos carregados e avisar as outras abas. */
(function () {
  const { esc, fmtMoeda, fmtNumero, fmtCompacto, api, aviso } = window.U;
  let P;       // Painel (app.js)
  let tabela;  // Tabela das contas
  const CHAVE_SENHA = "senhaCadastro";
  const ROTULOS = { "CUSTO VARIAVEL": "Custo variável", "CUSTO FIXO": "Custo fixo", "ATIVO (COMPRAS)": "Ativo (revenda e produção)" };
  const EXTRAS = [
    { chave: "orcamento", titulo: "Orçamento" },
    { chave: "relatorio_cd", titulo: "Para relatório do CD" },
    { chave: "relatorio_geral", titulo: "Para relatório geral" },
  ];

  // ---------------------------------------------------------------- chamadas que alteram o cadastro
  async function alterar(url, opcoes = {}) {
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      const headers = { ...(opcoes.headers || {}) };
      const senha = sessionStorage.getItem(CHAVE_SENHA);
      if (senha) headers["X-Senha-Cadastro"] = senha;
      const r = await fetch(url, { ...opcoes, headers });
      let corpo = null;
      try { corpo = await r.json(); } catch { /* */ }
      if (r.status === 401 && corpo && corpo.senha) {
        sessionStorage.removeItem(CHAVE_SENHA);
        const nova = await pedirSenha(tentativa > 0);
        if (!nova) throw new Error("Alteração cancelada.");
        sessionStorage.setItem(CHAVE_SENHA, nova);
        continue;
      }
      if (!r.ok) throw new Error((corpo && corpo.erro) || `Erro ${r.status}.`);
      return corpo;
    }
    throw new Error("Senha do cadastro incorreta.");
  }

  const postJSON = (url, dados) => alterar(url, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(dados),
  });

  /** Grava uma conta e atualiza o cadastro em memória. Devolve a conta como ficou. */
  async function salvarConta(dados) {
    const { conta } = await postJSON("/api/contas", dados);
    const S = P.S;
    if (dados.original && P.chaveConta(dados.original) !== P.chaveConta(conta.conta)) S.contas.delete(P.chaveConta(dados.original));
    S.contas.set(P.chaveConta(conta.conta), conta);
    return conta;
  }

  // ---------------------------------------------------------------- janelas (dialog)
  function janela({ titulo, corpo, largura = 560 }) {
    const d = document.createElement("dialog");
    d.className = "janela";
    d.style.width = `min(${largura}px, calc(100vw - 32px))`;
    d.innerHTML = `
      <form method="dialog" class="janela-form">
        <header class="janela-topo">
          <h2>${titulo}</h2>
          <button type="button" class="janela-fechar" aria-label="Fechar">×</button>
        </header>
        <div class="janela-corpo">${corpo}</div>
        <footer class="janela-rodape"></footer>
      </form>`;
    document.body.appendChild(d);
    d.querySelector(".janela-fechar").addEventListener("click", () => d.close());
    d.addEventListener("close", () => d.remove());
    d.addEventListener("click", (e) => { if (e.target === d) d.close(); }); // clique fora
    d.showModal();
    return d;
  }

  function pedirSenha(errou) {
    return new Promise((resolve) => {
      const d = janela({
        titulo: "Senha do cadastro", largura: 400,
        corpo: `<p class="janela-texto">${errou ? '<b class="status-critico">Senha incorreta.</b> ' : ""}Para alterar o cadastro das contas, digite a senha (SENHA_CADASTRO no .env).</p>
          <label class="campo-form">Senha <input type="password" name="senha" autocomplete="current-password" required></label>`,
      });
      let valor = null;
      d.querySelector(".janela-rodape").innerHTML = `<button type="button" class="btn btn-fantasma" value="cancelar">Cancelar</button>
        <button type="submit" class="btn btn-primario">Continuar</button>`;
      d.querySelector("[value=cancelar]").addEventListener("click", () => d.close());
      d.querySelector("form").addEventListener("submit", () => { valor = d.querySelector("[name=senha]").value; });
      d.addEventListener("close", () => resolve(valor));
      d.querySelector("[name=senha]").focus();
    });
  }

  // ---------------------------------------------------------------- linhas da tabela
  /** Contas do cadastro + contas que aparecem nos pagamentos/títulos carregados mas não estão cadastradas. */
  function linhas() {
    const S = P.S;
    const m = new Map();
    for (const c of S.contas.values()) {
      m.set(P.chaveConta(c.conta), { ...c, cadastrada: true, pago: 0, n: 0, aberto: 0 });
    }
    const pega = (conta) => {
      const k = P.chaveConta(conta);
      if (!m.has(k)) {
        m.set(k, { conta, plano: "", classificacao: "", grupo: "", orcamento: "", relatorio_cd: "",
          relatorio_geral: "", fora: false, cadastrada: false, pago: 0, n: 0, aberto: 0 });
      }
      return m.get(k);
    };
    for (const l of P.doPeriodo(S.pagos)) { const it = pega(l.conta); it.pago += l.valor; it.n++; }
    for (const l of S.abertos) pega(l.conta).aberto += l.valor;
    for (const it of m.values()) {
      it.situacao = !it.cadastrada ? "Sem cadastro" : !it.plano ? "Sem plano" : "OK";
    }
    return [...m.values()];
  }

  function opcoes(campo) {
    const vals = new Set();
    for (const c of P.S.contas.values()) if (c[campo]) vals.add(c[campo]);
    return [...vals].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }

  function selectPlano(l) {
    const k = P.chaveConta(l.conta);
    return `<span class="sel-plano" style="--cor:${l.plano ? P.cor(l.plano) : "transparent"}">
      <select data-campo="plano" data-k="${esc(k)}" aria-label="Plano de contas de ${esc(l.conta)}">
        <option value="" ${!l.plano ? "selected" : ""}>(sem plano)</option>
        ${Object.entries(ROTULOS).map(([v, t]) => `<option value="${esc(v)}" ${l.plano === v ? "selected" : ""}>${esc(t)}</option>`).join("")}
      </select></span>`;
  }

  function selectClassificacao(l) {
    const k = P.chaveConta(l.conta);
    const lista = opcoes("classificacao");
    if (l.classificacao && !lista.includes(l.classificacao)) lista.push(l.classificacao);
    return `<select class="sel-inline" data-campo="classificacao" data-k="${esc(k)}" aria-label="Classificação de ${esc(l.conta)}">
      <option value="" ${!l.classificacao ? "selected" : ""}>(sem classificação)</option>
      ${lista.map((v) => `<option ${l.classificacao === v ? "selected" : ""}>${esc(v)}</option>`).join("")}
    </select>`;
  }

  const colunas = () => [
    { chave: "conta", titulo: "Conta contábil", tipo: "texto", largura: 240 },
    { chave: "plano", titulo: "Plano de contas", tipo: "texto", fmt: (v, l) => selectPlano(l),
      exportar: (l) => ROTULOS[l.plano] || "" },
    { chave: "classificacao", titulo: "Classificação", tipo: "texto", fmt: (v, l) => selectClassificacao(l) },
    { chave: "grupo", titulo: "Grupo", tipo: "texto", largura: 210 },
    { chave: "fora", titulo: "Fora do gerencial", tipo: "texto", valor: (l) => (l.fora ? "Sim" : "Não"),
      fmt: (v, l) => `<label class="chk-inline"><input type="checkbox" data-campo="fora" data-k="${esc(P.chaveConta(l.conta))}" ${l.fora ? "checked" : ""}
        aria-label="${esc(l.conta)} fora do gerencial"> ${l.fora ? "Sim" : "Não"}</label>` },
    { chave: "pago", titulo: "Pago no período", tipo: "moeda", soma: true },
    { chave: "n", titulo: "Pagamentos", tipo: "numero", soma: true },
    { chave: "aberto", titulo: "Em aberto", tipo: "moeda", soma: true },
    { chave: "situacao", titulo: "Situação", tipo: "texto", fmt: (v) => (v === "OK"
      ? `<span class="status-ok">● Classificada</span>`
      : `<span class="status-alerta">● ${esc(v)}</span>`) },
    ...EXTRAS.map((e) => ({ ...e, tipo: "texto", classe: "col-suave", largura: 170 })),
  ];

  // ---------------------------------------------------------------- aba
  function iniciar(painel) {
    P = painel;
    tabela = new window.Tabela(document.querySelector("#tb-contas"), {
      titulo: "Contas contábeis",
      subtitulo: "Mude o plano e a classificação direto na tabela, ou clique na linha para editar tudo. As contas \"Sem cadastro\" apareceram nos pagamentos mas ainda não estão no cadastro.",
      arquivo: () => `Contas contabeis - ${P.S.dados?.unidade.nome || ""}`,
      subtituloExport: () => `Pago e em aberto: ${P.S.dados?.unidade.nome || ""} · ${P.periodoTexto()}`,
      porPagina: 50, ordem: { chave: "pago", dir: "desc" },
      aoClicar: (l) => editar(l), dica: "Editar a conta",
      colunas: colunas(),
    });

    // edição direta na tabela
    document.querySelector("#tb-contas").addEventListener("change", async (e) => {
      const el = e.target.closest("[data-campo]");
      if (!el) return;
      const l = tabela.linhas.find((x) => P.chaveConta(x.conta) === el.dataset.k);
      if (!l) return;
      const campo = el.dataset.campo;
      const valor = el.type === "checkbox" ? el.checked : el.value;
      el.disabled = true;
      try {
        const c = await salvarConta({ conta: l.conta, [campo]: valor });
        Object.assign(l, c, { cadastrada: true });
        l.situacao = !l.plano ? "Sem plano" : "OK";
        if (campo === "plano") el.closest(".sel-plano").style.setProperty("--cor", l.plano ? P.cor(l.plano) : "transparent");
        if (campo === "fora") el.parentElement.lastChild.textContent = ` ${l.fora ? "Sim" : "Não"}`;
        const td = el.closest("tr").querySelector("td:nth-child(9)");
        if (td) td.innerHTML = l.situacao === "OK" ? `<span class="status-ok">● Classificada</span>` : `<span class="status-alerta">● ${esc(l.situacao)}</span>`;
        P.aoMudarCadastro({ redesenharContas: false });
        aviso(`${l.conta}: salvo.`, "ok");
        renderResumo();
      } catch (err) {
        aviso(err.message, "erro");
        render(); // volta o valor que está gravado
      } finally {
        el.disabled = false;
      }
    });

    document.querySelector("#btn-nova-conta").addEventListener("click", () => editar(null));
    document.querySelector("#btn-importar-contas").addEventListener("click", importar);
    document.addEventListener("click", (e) => {
      const a = e.target.closest("[data-sem-plano]");
      if (a) {
        e.preventDefault();
        location.hash = "#contas";
        setTimeout(() => filtrarPendentes(), 0);
      }
      const k = e.target.closest("[data-filtro-situacao]");
      if (k) filtrarSituacao(k.dataset.filtroSituacao);
    });
  }

  function filtrarPendentes() {
    tabela.limparFiltros();
    tabela.filtrarColuna("situacao", ["Sem cadastro", "Sem plano"]);
    const ln = tabela.atuais || [];
    if (!ln.some((l) => l.pago > 0)) return;
    tabela.ordem = { chave: "pago", dir: "desc" };
    tabela.render();
  }

  function filtrarSituacao(s) {
    tabela.limparFiltros();
    if (s === "pendentes") filtrarPendentes();
    else if (s === "fora") tabela.filtrarColuna("fora", ["Sim"]);
    else if (s) tabela.filtrarColuna("plano", [s]);
    document.querySelector("#tb-contas").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function render() {
    if (!tabela) return;
    tabela.definir(linhas(), colunas(), { manterPagina: true });
    renderResumo();
  }

  function renderResumo() {
    const ls = tabela.linhas;
    const cad = ls.filter((l) => l.cadastrada);
    const pend = ls.filter((l) => l.situacao !== "OK" && (l.pago > 0 || l.aberto > 0));
    const kpi = (rotulo, valor, sub, filtro, cor) => `
      <button type="button" class="kpi kpi-botao" data-filtro-situacao="${esc(filtro)}" title="Filtrar a tabela">
        <span class="kpi-rotulo">${cor ? `<i class="ponto" style="background:${cor}"></i>` : ""}${rotulo}</span>
        <span class="kpi-valor">${valor}</span><span class="kpi-sub">${sub}</span></button>`;
    document.querySelector("#kpis-contas").innerHTML = [
      kpi("Contas no cadastro", fmtNumero(cad.length), `atualizado ${P.S.contasAtualizadas || "agora"}`, ""),
      ...Object.entries(ROTULOS).map(([v, t]) => {
        const doPlano = cad.filter((l) => l.plano === v);
        return kpi(t, fmtNumero(doPlano.length), `${fmtCompacto(doPlano.reduce((a, l) => a + l.pago, 0))} pagos no período`, v, P.cor(v));
      }),
      kpi("Para classificar", fmtNumero(pend.length),
        pend.length ? `<span class="status-alerta">● ${fmtCompacto(pend.reduce((a, l) => a + l.pago + l.aberto, 0))} pagos ou em aberto</span>` : `<span class="status-ok">● tudo classificado</span>`,
        "pendentes"),
      kpi("Fora do gerencial", fmtNumero(cad.filter((l) => l.fora).length), "empréstimos, investimentos...", "fora"),
    ].join("");
  }

  // ---------------------------------------------------------------- editar / incluir
  function editar(l) {
    const nova = !l || !l.cadastrada;
    const c = l || { conta: "", plano: "", classificacao: "", grupo: "", orcamento: "", relatorio_cd: "", relatorio_geral: "", fora: false };
    const lista = (campo) => `<datalist id="dl-${campo}">${opcoes(campo).map((v) => `<option value="${esc(v)}">`).join("")}</datalist>`;
    const planoRadio = [["", "Sem plano"], ...Object.entries(ROTULOS)].map(([v, t]) => `
      <label class="opcao-plano"><input type="radio" name="plano" value="${esc(v)}" ${c.plano === v ? "checked" : ""}>
        <span><i style="background:${v ? P.cor(v) : "var(--plano-sem)"}"></i>${esc(t)}</span></label>`).join("");
    const d = janela({
      titulo: nova ? (l ? "Cadastrar conta" : "Nova conta contábil") : "Editar conta contábil",
      largura: 620,
      corpo: `
        <label class="campo-form">Conta contábil
          <input name="conta" value="${esc(c.conta)}" required maxlength="200" placeholder="Nome igual ao do SISMOURA" autocomplete="off">
          <small>A comparação com o banco ignora maiúsculas, acentos e espaços.</small>
        </label>
        <fieldset class="campo-form"><legend>Plano de contas</legend><div class="opcoes-plano">${planoRadio}</div></fieldset>
        <div class="form-2">
          <label class="campo-form">Classificação <input name="classificacao" list="dl-classificacao" value="${esc(c.classificacao)}" autocomplete="off"></label>
          <label class="campo-form">Grupo <input name="grupo" list="dl-grupo" value="${esc(c.grupo)}" autocomplete="off"></label>
          ${EXTRAS.map((e) => `<label class="campo-form">${e.titulo} <input name="${e.chave}" list="dl-${e.chave}" value="${esc(c[e.chave])}" autocomplete="off"></label>`).join("")}
        </div>
        <label class="interruptor"><input type="checkbox" name="fora" ${c.fora ? "checked" : ""}><span class="trilho" aria-hidden="true"></span>
          <span>Fora do gerencial<small>Empréstimos, investimentos, sócios. Só aparece com a chave "Incluir contas fora do gerencial".</small></span></label>
        ${l ? `<p class="janela-info">${P.S.dados?.unidade.nome || ""}, ${P.periodoTexto()}: <b>${fmtMoeda(l.pago)}</b> pagos em ${fmtNumero(l.n)} pagamento${l.n === 1 ? "" : "s"} · <b>${fmtMoeda(l.aberto)}</b> em aberto.
          ${l.n ? `<a href="#pagamentos" data-ver-pagamentos>Ver pagamentos</a>` : ""}</p>` : ""}
        ${["classificacao", "grupo", ...EXTRAS.map((e) => e.chave)].map(lista).join("")}`,
    });
    const rod = d.querySelector(".janela-rodape");
    rod.innerHTML = `
      ${!nova ? `<button type="button" class="btn btn-perigo" data-excluir>Excluir do cadastro</button>` : ""}
      <span class="espaco"></span>
      <button type="button" class="btn btn-fantasma" data-cancelar>Cancelar</button>
      <button type="submit" class="btn btn-primario">Salvar</button>`;
    rod.querySelector("[data-cancelar]").addEventListener("click", () => d.close());
    d.querySelector("[data-ver-pagamentos]")?.addEventListener("click", (e) => {
      e.preventDefault();
      d.close();
      P.irParaPagamentos({ conta: [l.conta] });
    });
    const excluir = rod.querySelector("[data-excluir]");
    excluir?.addEventListener("click", async () => {
      if (!excluir.dataset.confirmar) {
        excluir.dataset.confirmar = "1";
        excluir.textContent = "Clique de novo para excluir";
        return;
      }
      try {
        await postJSON("/api/contas/excluir", { conta: c.conta });
        P.S.contas.delete(P.chaveConta(c.conta));
        d.close();
        aviso(`${c.conta}: excluída do cadastro.`, "ok");
        P.aoMudarCadastro();
      } catch (err) { aviso(err.message, "erro"); }
    });
    const form = d.querySelector("form");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = new FormData(form);
      const dados = { conta: f.get("conta").trim(), plano: f.get("plano") || "", fora: f.get("fora") === "on" };
      ["classificacao", "grupo", ...EXTRAS.map((x) => x.chave)].forEach((k) => { dados[k] = (f.get(k) || "").trim(); });
      if (!nova || l) dados.original = c.conta;
      if (nova && !l && P.S.contas.has(P.chaveConta(dados.conta))) { aviso("Essa conta já está no cadastro.", "erro"); return; }
      const botao = form.querySelector("[type=submit]");
      botao.disabled = true;
      try {
        const salva = await salvarConta(dados);
        d.close();
        aviso(`${salva.conta}: salvo.`, "ok");
        P.aoMudarCadastro();
      } catch (err) {
        aviso(err.message, "erro");
      } finally {
        botao.disabled = false;
      }
    });
    d.querySelector("[name=conta]").focus();
  }

  // ---------------------------------------------------------------- importar
  function importar() {
    const d = janela({
      titulo: "Importar cadastro de contas", largura: 620,
      corpo: `
        <p class="janela-texto">Aceita o <b>.json</b> ou o <b>.xlsx</b> exportados por aqui, e também a planilha antiga
          (colunas PAGAMENTOS, GRUPO, PLANO DE CONTAS, CLASSIFICAÇÃO...). Antes de gravar, o painel mostra o que vai mudar.
          O cadastro atual é copiado para dados/backups.</p>
        <label class="arquivo-drop">
          <input type="file" name="arquivo" accept=".json,.xlsx,.xlsm" required>
          <span class="arquivo-nome">Escolher arquivo .json ou .xlsx</span>
        </label>
        <fieldset class="campo-form"><legend>Como importar</legend>
          <label class="opcao-radio"><input type="radio" name="modo" value="mesclar" checked>
            <span><b>Mesclar</b>: atualiza e inclui as contas do arquivo e mantém as outras. Colunas que o arquivo não tem não mudam.</span></label>
          <label class="opcao-radio"><input type="radio" name="modo" value="substituir">
            <span><b>Substituir tudo</b>: o cadastro fica igual ao arquivo. Contas que não estão nele são removidas.</span></label>
        </fieldset>
        <div class="previa" hidden></div>`,
    });
    const rod = d.querySelector(".janela-rodape");
    rod.innerHTML = `<span class="espaco"></span>
      <button type="button" class="btn btn-fantasma" data-cancelar>Cancelar</button>
      <button type="submit" class="btn btn-primario" data-acao="previa">Ver o que muda</button>`;
    rod.querySelector("[data-cancelar]").addEventListener("click", () => d.close());
    const form = d.querySelector("form");
    const botao = rod.querySelector("[data-acao]");
    const previa = d.querySelector(".previa");
    const arquivo = form.querySelector("[name=arquivo]");
    const voltar = () => { botao.dataset.acao = "previa"; botao.textContent = "Ver o que muda"; previa.hidden = true; };
    arquivo.addEventListener("change", () => {
      d.querySelector(".arquivo-nome").textContent = arquivo.files[0] ? arquivo.files[0].name : "Escolher arquivo .json ou .xlsx";
      voltar();
    });
    form.querySelectorAll("[name=modo]").forEach((r) => r.addEventListener("change", voltar));

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!arquivo.files[0]) return;
      const confirmar = botao.dataset.acao === "importar";
      const fd = new FormData();
      fd.append("arquivo", arquivo.files[0]);
      fd.append("modo", form.querySelector("[name=modo]:checked").value);
      if (confirmar) fd.append("confirmar", "1");
      botao.disabled = true;
      try {
        const r = await alterar("/api/contas/importar", { method: "POST", body: fd });
        if (confirmar) {
          const { contas, atualizadoEm } = await api("/api/contas");
          P.definirCadastro(contas);
          P.S.contasAtualizadas = horario(atualizadoEm);
          d.close();
          aviso(`Cadastro importado: ${r.incluidas} incluída(s), ${r.alteradas} alterada(s), ${r.removidas} removida(s).`, "ok");
          P.aoMudarCadastro();
          return;
        }
        previa.innerHTML = mostrarPrevia(r);
        previa.hidden = false;
        const muda = r.incluidas + r.alteradas + r.removidas;
        botao.dataset.acao = muda ? "importar" : "previa";
        botao.textContent = muda ? `Importar (${fmtNumero(muda)} mudança${muda === 1 ? "" : "s"})` : "Ver o que muda";
      } catch (err) {
        previa.innerHTML = `<p class="status-critico">${esc(err.message)}</p>`;
        previa.hidden = false;
      } finally {
        botao.disabled = false;
      }
    });
  }

  function mostrarPrevia(r) {
    const ex = (lista, n) => (lista.length ? `<small>${lista.map(esc).join(" · ")}${n > lista.length ? " …" : ""}</small>` : "");
    const nada = !(r.incluidas + r.alteradas + r.removidas);
    return `
      <h4>${nada ? "Nada muda: o arquivo é igual ao cadastro atual." : "O que vai mudar"}</h4>
      <ul class="previa-lista">
        <li><span>Contas no arquivo</span><b>${fmtNumero(r.noArquivo)}</b></li>
        <li><span>Incluídas</span><b>${fmtNumero(r.incluidas)}</b>${ex(r.exemplos.incluidas, r.incluidas)}</li>
        <li><span>Alteradas</span><b>${fmtNumero(r.alteradas)}</b>${ex(r.exemplos.alteradas, r.alteradas)}</li>
        <li class="${r.removidas ? "status-critico" : ""}"><span>Removidas</span><b>${fmtNumero(r.removidas)}</b>${ex(r.exemplos.removidas, r.removidas)}</li>
        <li><span>Total depois da importação</span><b>${fmtNumero(r.total)}</b></li>
      </ul>
      ${r.avisos.length ? `<div class="previa-avisos"><b>Avisos</b><ul>${r.avisos.map((a) => `<li>${esc(a)}</li>`).join("")}</ul></div>` : ""}`;
  }

  function horario(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    return isNaN(d) ? iso : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  }

  window.Cadastro = { iniciar, render, horario };
})();
