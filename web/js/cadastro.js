/* Aba "Classificação das contas": as contas contábeis vêm do SISMOURA da unidade (não se cria conta aqui).
   Para cada uma, o painel guarda o plano de contas, a classificação, o grupo e os campos extras em
   dados/classificacao.json. Os valores de classificação, grupo, orçamento e relatórios formam listas:
   escolhe-se um que já existe ou cria-se um novo na hora, e ele passa a aparecer nas próximas vezes.
   Usa o objeto Painel (app.js) para ler os pagamentos carregados e avisar as outras abas. */
(function () {
  const { esc, fmtMoeda, fmtNumero, fmtCompacto, fmtData, api, aviso, simplifica } = window.U;
  let P;       // Painel (app.js)
  let tabela;  // Tabela das contas
  const CHAVE_SENHA = "senhaCadastro";
  const ROTULOS = { "CUSTO VARIAVEL": "Custo variável", "CUSTO FIXO": "Custo fixo", "ATIVO (COMPRAS)": "Ativo (revenda e produção)" };
  const EXTRAS = [
    { chave: "orcamento", titulo: "Orçamento" },
    { chave: "relatorio_cd", titulo: "Para relatório do CD" },
    { chave: "relatorio_geral", titulo: "Para relatório geral" },
  ];
  const CAMPOS_LISTA = [{ chave: "classificacao", titulo: "Classificação" }, { chave: "grupo", titulo: "Grupo" }, ...EXTRAS];
  const SIT = {
    ok: "Classificada", semPlano: "Sem plano", nao: "Não classificada", fora: "Não existe nesta unidade",
  };
  const NOVA = "__nova__";

  // contas do SISMOURA por unidade: id -> { contas: Map|null, erro, carregando }
  const banco = {};
  let filtroInicial = false; // esconde as contas que não existem na unidade na primeira vez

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

  /** Grava a classificação de uma conta e atualiza o estado em memória. Devolve a conta como ficou. */
  async function salvarConta(dados) {
    const r = await postJSON("/api/contas", { ...dados, unidade: P.S.unidade });
    P.S.contas.set(P.chaveConta(r.conta.conta), r.conta);
    if (r.listas) P.S.listas = r.listas;
    return r.conta;
  }

  // ---------------------------------------------------------------- contas do SISMOURA
  const bancoAtual = () => banco[P.S.unidade] || null;

  async function carregarBanco(atualizar = false) {
    const id = P.S.unidade;
    if (!id) return;
    const b = (banco[id] ||= { contas: null, erro: null, carregando: null });
    if ((b.contas && !atualizar) || b.carregando) return b.carregando;
    b.carregando = (async () => {
      try {
        const qs = new URLSearchParams({ unidade: id, ...(atualizar ? { atualizar: "1" } : {}) });
        const r = await api(`/api/contas-banco?${qs}`);
        b.contas = new Map(r.contas.map((c) => [P.chaveConta(c.conta), c]));
        b.erro = null;
      } catch (e) {
        b.erro = e.message;
      } finally {
        b.carregando = null;
      }
      if (id === P.S.unidade && P.S.aba === "contas") render();
    })();
    return b.carregando;
  }

  // ---------------------------------------------------------------- linhas da tabela
  function nova(conta) {
    return { conta, plano: "", classificacao: "", grupo: "", orcamento: "", relatorio_cd: "", relatorio_geral: "",
      fora: false, classificada: false, noBanco: null, codigos: "", ativa: "", titulos: null, ultimo: "",
      pago: 0, n: 0, aberto: 0 };
  }

  /** Contas do SISMOURA da unidade + classificação guardada + valores dos pagamentos carregados. */
  function linhas() {
    const S = P.S;
    const b = bancoAtual();
    const temBanco = !!(b && b.contas);
    const m = new Map();
    if (temBanco) {
      for (const [k, c] of b.contas) {
        m.set(k, { ...nova(c.conta), noBanco: true, codigos: c.codigos.join(", "),
          ativa: c.ativa ? "Ativa" : "Inativa", titulos: c.titulos, ultimo: c.ultimo || "" });
      }
    }
    for (const c of S.contas.values()) {
      const k = P.chaveConta(c.conta);
      const it = m.get(k) || { ...nova(c.conta), noBanco: temBanco ? false : null };
      const nome = it.conta;
      Object.assign(it, c, { conta: nome, classificada: true });
      m.set(k, it);
    }
    const pega = (conta) => {
      const k = P.chaveConta(conta);
      if (!m.has(k)) m.set(k, nova(conta));
      return m.get(k);
    };
    for (const l of P.doPeriodo(S.pagos)) { const it = pega(l.conta); it.pago += l.valor; it.n++; }
    for (const l of S.abertos) pega(l.conta).aberto += l.valor;
    for (const it of m.values()) situar(it);
    return [...m.values()];
  }

  function situar(l) {
    l.situacao = !l.classificada ? SIT.nao : l.noBanco === false ? SIT.fora : !l.plano ? SIT.semPlano : SIT.ok;
    l.movimento = l.pago > 0 || l.aberto > 0 ? "Sim" : "Não";
  }

  /** Valores da lista de um campo (listas gravadas + os que as contas já usam), com quantas contas usam cada um. */
  function opcoes(campo) {
    const m = new Map();
    const pega = (v) => {
      const k = P.chaveConta(v);
      if (k && !m.has(k)) m.set(k, { valor: v, usos: 0 });
      return m.get(k);
    };
    for (const v of P.S.listas[campo] || []) pega(v);
    for (const c of P.S.contas.values()) if (c[campo]) pega(c[campo]).usos++;
    return [...m.values()].sort((a, b) => a.valor.localeCompare(b.valor, "pt-BR"));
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
    const lista = opcoes("classificacao").map((o) => o.valor);
    if (l.classificacao && !lista.includes(l.classificacao)) lista.push(l.classificacao);
    return `<select class="sel-inline" data-campo="classificacao" data-k="${esc(k)}" aria-label="Classificação de ${esc(l.conta)}">
      <option value="" ${!l.classificacao ? "selected" : ""}>(sem classificação)</option>
      ${lista.map((v) => `<option value="${esc(v)}" ${l.classificacao === v ? "selected" : ""}>${esc(v)}</option>`).join("")}
      <option value="${NOVA}">+ Nova classificação…</option>
    </select>`;
  }

  const fmtSituacao = (v) => (v === SIT.ok ? `<span class="status-ok">● ${esc(v)}</span>`
    : v === SIT.fora ? `<span class="status-neutro">● ${esc(v)}</span>`
      : `<span class="status-alerta">● ${esc(v)}</span>`);

  const colunas = () => [
    { chave: "conta", titulo: "Conta contábil", tipo: "texto", largura: 240 },
    { chave: "codigos", titulo: "Código", tipo: "texto", classe: "col-suave" },
    { chave: "plano", titulo: "Plano de contas", tipo: "texto", fmt: (v, l) => selectPlano(l),
      exportar: (l) => ROTULOS[l.plano] || "" },
    { chave: "classificacao", titulo: "Classificação", tipo: "texto", fmt: (v, l) => selectClassificacao(l) },
    { chave: "grupo", titulo: "Grupo", tipo: "texto", largura: 210 },
    { chave: "fora", titulo: "Fora do gerencial", tipo: "texto", valor: (l) => (l.fora ? "Sim" : "Não"),
      fmt: (v, l) => `<label class="chk-inline"><input type="checkbox" data-campo="fora" data-k="${esc(P.chaveConta(l.conta))}" ${l.fora ? "checked" : ""}
        aria-label="${esc(l.conta)} fora do gerencial"> ${l.fora ? "Sim" : "Não"}</label>` },
    { chave: "situacao", titulo: "Situação", tipo: "texto", fmt: fmtSituacao },
    { chave: "pago", titulo: "Pago no período", tipo: "moeda", soma: true },
    { chave: "n", titulo: "Pagamentos", tipo: "numero", soma: true },
    { chave: "aberto", titulo: "Em aberto", tipo: "moeda", soma: true },
    { chave: "movimento", titulo: "Pago ou em aberto", tipo: "texto" },
    { chave: "ultimo", titulo: "Último pagamento", tipo: "data" },
    { chave: "titulos", titulo: "Títulos no SISMOURA", tipo: "numero" },
    { chave: "ativa", titulo: "No SISMOURA", tipo: "texto", classe: "col-suave" },
    ...EXTRAS.map((e) => ({ ...e, tipo: "texto", classe: "col-suave", largura: 170 })),
  ];

  // ---------------------------------------------------------------- aba
  function iniciar(painel) {
    P = painel;
    tabela = new window.Tabela(document.querySelector("#tb-contas"), {
      titulo: "Contas contábeis do SISMOURA",
      subtitulo: "Escolha o plano e a classificação direto na tabela, ou clique na linha para classificar tudo.",
      arquivo: () => `Classificacao das contas - ${unidadeNome()}`,
      subtituloExport: () => `Contas do SISMOURA: ${unidadeNome()} · pago em ${P.periodoTexto()}`,
      porPagina: 50, ordem: { chave: "pago", dir: "desc" },
      aoClicar: (l) => editar(l), dica: "Classificar a conta",
      colunas: colunas(),
    });

    // edição direta na tabela
    document.querySelector("#tb-contas").addEventListener("change", async (e) => {
      const el = e.target.closest("[data-campo]");
      if (!el) return;
      const l = tabela.linhas.find((x) => P.chaveConta(x.conta) === el.dataset.k);
      if (!l) return;
      const campo = el.dataset.campo;
      if (el.value === NOVA) {
        el.value = l.classificacao || "";
        editar(l, "classificacao");
        return;
      }
      const valor = el.type === "checkbox" ? el.checked : el.value;
      el.disabled = true;
      try {
        const c = await salvarConta({ conta: l.conta, [campo]: valor });
        P.aoMudarCadastro({ redesenharContas: false });
        aviso(`${c.conta}: salvo.`, "ok");
        render();
      } catch (err) {
        aviso(err.message, "erro");
        render(); // volta o valor que está gravado
      }
    });

    document.querySelector("#btn-importar-contas").addEventListener("click", importar);
    document.querySelector("#btn-atualizar-contas").addEventListener("click", async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      await carregarBanco(true);
      b.disabled = false;
      const atual = bancoAtual();
      if (atual && atual.erro) aviso(atual.erro, "erro");
      else aviso("Contas do SISMOURA atualizadas.", "ok");
    });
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

  const unidadeNome = () => (P.S.config?.unidades || []).find((u) => u.id === P.S.unidade)?.nome || "";

  function filtrarPendentes() {
    filtroInicial = true;
    tabela.limparFiltros();
    tabela.filtros.movimento = { valores: new Set(["Sim"]) };
    tabela.filtrarColuna("situacao", [SIT.nao, SIT.semPlano]);
    tabela.ordem = { chave: "pago", dir: "desc" };
    tabela.render();
  }

  function filtrarSituacao(s) {
    filtroInicial = true;
    tabela.limparFiltros();
    if (s === "pendentes") filtrarPendentes();
    else if (s === "fora") tabela.filtrarColuna("fora", ["Sim"]);
    else if (s === "inexistentes") tabela.filtrarColuna("situacao", [SIT.fora]);
    else if (s === "nao") tabela.filtrarColuna("situacao", [SIT.nao]);
    else if (s) tabela.filtrarColuna("plano", [s]);
    document.querySelector("#tb-contas").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function render() {
    if (!tabela) return;
    const b = bancoAtual();
    if (!b || (!b.contas && !b.erro)) carregarBanco();
    tabela.definir(linhas(), colunas(), { manterPagina: true });
    if (!filtroInicial && b && b.contas) {
      // as contas que só existem em outras unidades ficam escondidas (o filtro aparece e pode ser tirado)
      filtroInicial = true;
      if (tabela.linhas.some((l) => l.situacao === SIT.fora)) tabela.filtrarColuna("situacao", [SIT.ok, SIT.semPlano, SIT.nao]);
    }
    renderResumo();
  }

  function renderResumo() {
    const ls = tabela.linhas;
    const b = bancoAtual();
    const daUnidade = ls.filter((l) => l.situacao !== SIT.fora);
    const cls = daUnidade.filter((l) => l.classificada);
    const pend = daUnidade.filter((l) => (l.situacao === SIT.nao || l.situacao === SIT.semPlano) && l.movimento === "Sim");
    const inexist = ls.filter((l) => l.situacao === SIT.fora);
    const kpi = (rotulo, valor, sub, filtro, cor) => `
      <button type="button" class="kpi kpi-botao" data-filtro-situacao="${esc(filtro)}" title="Filtrar a tabela">
        <span class="kpi-rotulo">${cor ? `<i class="ponto" style="background:${cor}"></i>` : ""}${rotulo}</span>
        <span class="kpi-valor">${valor}</span><span class="kpi-sub">${sub}</span></button>`;
    const doBanco = !b || (!b.contas && !b.erro)
      ? kpi("Contas no SISMOURA", "…", "carregando do banco", "")
      : b.erro
        ? kpi("Contas no SISMOURA", "–", `<span class="status-critico">● não carregou</span>`, "")
        : kpi("Contas no SISMOURA", fmtNumero(b.contas.size), `${fmtNumero(cls.length)} classificadas · ${esc(unidadeNome())}`, "");
    document.querySelector("#kpis-contas").innerHTML = [
      doBanco,
      ...Object.entries(ROTULOS).map(([v, t]) => {
        const doPlano = cls.filter((l) => l.plano === v);
        return kpi(t, fmtNumero(doPlano.length), `${fmtCompacto(doPlano.reduce((a, l) => a + l.pago, 0))} pagos no período`, v, P.cor(v));
      }),
      kpi("Para classificar", fmtNumero(pend.length),
        pend.length ? `<span class="status-alerta">● ${fmtCompacto(pend.reduce((a, l) => a + l.pago + l.aberto, 0))} pagos ou em aberto</span>` : `<span class="status-ok">● tudo com movimento classificado</span>`,
        "pendentes"),
      kpi("Não classificadas", fmtNumero(daUnidade.filter((l) => l.situacao === SIT.nao).length), "contas do SISMOURA sem classificação", "nao"),
      kpi("Fora do gerencial", fmtNumero(cls.filter((l) => l.fora).length), "empréstimos, investimentos...", "fora"),
      ...(inexist.length ? [kpi("De outras unidades", fmtNumero(inexist.length), "classificadas, mas não existem nesta unidade", "inexistentes")] : []),
    ].join("");
    const st = document.querySelector("#status-contas");
    if (st) st.textContent = P.S.contasAtualizadas ? `Classificação alterada pela última vez em ${P.S.contasAtualizadas}.` : "";
  }

  // ---------------------------------------------------------------- lista com "Criar" (combobox)
  let seqCombo = 0;
  function combo(campo, titulo, valor) {
    const id = `cb-${campo}-${++seqCombo}`;
    return `
      <div class="campo-form combo" data-combo="${campo}">
        <label for="${id}">${esc(titulo)}</label>
        <div class="combo-caixa">
          <input id="${id}" name="${campo}" value="${esc(valor || "")}" role="combobox" aria-expanded="false"
            aria-controls="${id}-lista" aria-autocomplete="list" autocomplete="off" maxlength="120" placeholder="Escolha ou digite um novo">
          <button type="button" class="combo-seta" tabindex="-1" aria-label="Mostrar a lista de ${esc(titulo)}">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5H7Z"/></svg></button>
        </div>
        <ul class="combo-lista" id="${id}-lista" role="listbox" aria-label="${esc(titulo)}" hidden></ul>
      </div>`;
  }

  function ligarCombo(el) {
    const campo = el.dataset.combo;
    const input = el.querySelector("input");
    const ul = el.querySelector(".combo-lista");
    let itens = [];
    let ativo = -1;

    const aberto = () => !ul.hidden;
    function fechar() {
      ul.hidden = true;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
    }
    function montar(mostrarTudo = false) {
      const q = input.value.trim();
      const todos = opcoes(campo);
      const exato = todos.some((o) => P.chaveConta(o.valor) === P.chaveConta(q));
      const filtro = simplifica(q);
      const lista = mostrarTudo || !q || exato ? todos : todos.filter((o) => simplifica(o.valor).includes(filtro));
      itens = [...(q && !exato ? [{ valor: q, criar: true }] : []), ...lista];
      ativo = itens.length ? Math.max(0, itens.findIndex((o) => P.chaveConta(o.valor) === P.chaveConta(q))) : -1;
      ul.innerHTML = itens.length ? itens.map((o, i) => `
        <li role="option" id="${input.id}-o${i}" data-i="${i}" class="${o.criar ? "combo-criar" : ""}">
          ${o.criar
            ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6V5Z"/></svg><span>Criar “${esc(o.valor)}”</span><small>entra na lista ao salvar</small>`
            : `<span>${esc(o.valor)}</span><small>${o.usos ? `${fmtNumero(o.usos)} conta${o.usos > 1 ? "s" : ""}` : "sem uso"}</small>
               ${o.usos ? "" : `<button type="button" class="combo-remover" data-remover="${i}" title="Tirar da lista" aria-label="Tirar ${esc(o.valor)} da lista">×</button>`}`}
        </li>`).join("")
        : `<li class="combo-vazio">Lista vazia. Digite um valor para criar.</li>`;
      ul.hidden = false;
      input.setAttribute("aria-expanded", "true");
      marcar();
    }
    function marcar() {
      ul.querySelectorAll("[role=option]").forEach((li) => li.classList.toggle("ativo", Number(li.dataset.i) === ativo));
      const li = ul.querySelector(`[data-i="${ativo}"]`);
      if (li) { input.setAttribute("aria-activedescendant", li.id); li.scrollIntoView({ block: "nearest" }); }
    }
    function escolher(i) {
      const o = itens[i];
      if (!o) return;
      input.value = o.valor;
      fechar();
    }

    input.addEventListener("focus", () => montar(true));
    input.addEventListener("click", () => { if (!aberto()) montar(true); });
    input.addEventListener("input", () => montar());
    input.addEventListener("blur", () => setTimeout(fechar, 120));
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!aberto()) { montar(true); return; }
        if (!itens.length) return;
        ativo = (ativo + (e.key === "ArrowDown" ? 1 : -1) + itens.length) % itens.length;
        marcar();
      } else if (e.key === "Enter" && aberto() && ativo >= 0) {
        e.preventDefault();
        escolher(ativo);
      } else if (e.key === "Escape" && aberto()) {
        e.preventDefault();
        e.stopPropagation();
        fechar();
      } else if (e.key === "Tab") {
        fechar();
      }
    });
    el.querySelector(".combo-seta").addEventListener("mousedown", (e) => {
      e.preventDefault();
      if (aberto()) fechar(); else { input.focus(); montar(true); }
    });
    ul.addEventListener("mousedown", (e) => e.preventDefault()); // não tira o foco do campo
    ul.addEventListener("click", async (e) => {
      const rem = e.target.closest("[data-remover]");
      if (rem) {
        const o = itens[Number(rem.dataset.remover)];
        rem.disabled = true;
        try {
          const r = await postJSON("/api/contas/listas/remover", { campo, valor: o.valor });
          P.S.listas = r.listas;
          if (P.chaveConta(input.value) === P.chaveConta(o.valor)) input.value = "";
          aviso(`"${o.valor}" saiu da lista.`, "ok");
          montar(true);
        } catch (err) { aviso(err.message, "erro"); rem.disabled = false; }
        return;
      }
      const li = e.target.closest("[role=option]");
      if (li) escolher(Number(li.dataset.i));
    });
  }

  // ---------------------------------------------------------------- classificar uma conta
  function editar(l, focar) {
    const c = l;
    const planoRadio = [["", "Sem plano"], ...Object.entries(ROTULOS)].map(([v, t]) => `
      <label class="opcao-plano"><input type="radio" name="plano" value="${esc(v)}" ${c.plano === v ? "checked" : ""}>
        <span><i style="background:${v ? P.cor(v) : "var(--plano-sem)"}"></i>${esc(t)}</span></label>`).join("");
    const detalhes = [
      c.codigos ? `Código ${esc(c.codigos)} no SISMOURA` : "",
      c.ativa ? esc(c.ativa) : "",
      c.titulos != null ? `${fmtNumero(c.titulos)} título${c.titulos === 1 ? "" : "s"}` : "",
      c.ultimo ? `último pagamento em ${fmtData(c.ultimo)}` : "",
    ].filter(Boolean).join(" · ");
    const d = janela({
      titulo: c.classificada ? "Classificação da conta" : "Classificar conta",
      largura: 640,
      corpo: `
        <div class="conta-cabecalho">
          <span class="conta-nome">${esc(c.conta)}</span>
          ${detalhes ? `<span class="conta-detalhe">${detalhes} · ${esc(unidadeNome())}</span>` : ""}
          ${c.situacao === SIT.fora ? `<span class="conta-detalhe status-alerta">● Esta conta não existe no SISMOURA de ${esc(unidadeNome())}. A classificação vale para as unidades onde ela existe.</span>` : ""}
        </div>
        <fieldset class="campo-form"><legend>Plano de contas</legend><div class="opcoes-plano">${planoRadio}</div></fieldset>
        <div class="form-2">${CAMPOS_LISTA.map((x) => combo(x.chave, x.titulo, c[x.chave])).join("")}</div>
        <label class="interruptor"><input type="checkbox" name="fora" ${c.fora ? "checked" : ""}><span class="trilho" aria-hidden="true"></span>
          <span>Fora do gerencial<small>Empréstimos, investimentos, sócios. Só aparece com a chave "Incluir contas fora do gerencial".</small></span></label>
        <p class="janela-info">${esc(P.S.dados?.unidade.nome || unidadeNome())}, ${P.periodoTexto()}: <b>${fmtMoeda(c.pago)}</b> pagos em ${fmtNumero(c.n)} pagamento${c.n === 1 ? "" : "s"} · <b>${fmtMoeda(c.aberto)}</b> em aberto.
          ${c.n ? `<a href="#pagamentos" data-ver-pagamentos>Ver pagamentos</a>` : ""}</p>`,
    });
    d.querySelectorAll("[data-combo]").forEach(ligarCombo);
    const rod = d.querySelector(".janela-rodape");
    rod.innerHTML = `
      ${c.classificada ? `<button type="button" class="btn btn-perigo" data-limpar>Limpar classificação</button>` : ""}
      <span class="espaco"></span>
      <button type="button" class="btn btn-fantasma" data-cancelar>Cancelar</button>
      <button type="submit" class="btn btn-primario">Salvar</button>`;
    rod.querySelector("[data-cancelar]").addEventListener("click", () => d.close());
    d.querySelector("[data-ver-pagamentos]")?.addEventListener("click", (e) => {
      e.preventDefault();
      d.close();
      P.irParaPagamentos({ conta: [c.conta] });
    });
    const limpar = rod.querySelector("[data-limpar]");
    limpar?.addEventListener("click", async () => {
      if (!limpar.dataset.confirmar) {
        limpar.dataset.confirmar = "1";
        limpar.textContent = "Clique de novo para limpar";
        return;
      }
      try {
        await postJSON("/api/contas/excluir", { conta: c.conta });
        P.S.contas.delete(P.chaveConta(c.conta));
        d.close();
        aviso(`${c.conta}: classificação limpa.`, "ok");
        P.aoMudarCadastro();
      } catch (err) { aviso(err.message, "erro"); }
    });
    const form = d.querySelector("form");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = new FormData(form);
      const dados = { conta: c.conta, plano: f.get("plano") || "", fora: f.get("fora") === "on" };
      CAMPOS_LISTA.forEach((x) => { dados[x.chave] = (f.get(x.chave) || "").trim(); });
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
    const alvo = focar ? d.querySelector(`[name=${focar}]`) : d.querySelector("[name=plano]:checked") || d.querySelector("[name=plano]");
    alvo?.focus();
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
        titulo: "Senha da classificação", largura: 400,
        corpo: `<p class="janela-texto">${errou ? '<b class="status-critico">Senha incorreta.</b> ' : ""}Para alterar a classificação das contas, digite a senha (SENHA_CADASTRO no .env).</p>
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

  // ---------------------------------------------------------------- importar
  function importar() {
    const d = janela({
      titulo: "Importar classificação das contas", largura: 620,
      corpo: `
        <p class="janela-texto">Aceita o <b>.json</b> ou o <b>.xlsx</b> exportados por aqui, e também a planilha antiga
          (colunas PAGAMENTOS, GRUPO, PLANO DE CONTAS, CLASSIFICAÇÃO...). Antes de gravar, o painel mostra o que vai mudar.
          A classificação atual é copiada para dados/backups.</p>
        <label class="arquivo-drop">
          <input type="file" name="arquivo" accept=".json,.xlsx,.xlsm" required>
          <span class="arquivo-nome">Escolher arquivo .json ou .xlsx</span>
        </label>
        <fieldset class="campo-form"><legend>Como importar</legend>
          <label class="opcao-radio"><input type="radio" name="modo" value="mesclar" checked>
            <span><b>Mesclar</b>: atualiza e inclui as contas do arquivo e mantém as outras. Colunas que o arquivo não tem não mudam.</span></label>
          <label class="opcao-radio"><input type="radio" name="modo" value="substituir">
            <span><b>Substituir tudo</b>: a classificação fica igual ao arquivo. Contas que não estão nele perdem a classificação.</span></label>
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
          const { contas, listas, atualizadoEm } = await api("/api/contas");
          P.definirCadastro(contas, listas);
          P.S.contasAtualizadas = horario(atualizadoEm);
          d.close();
          aviso(`Classificação importada: ${r.incluidas} incluída(s), ${r.alteradas} alterada(s), ${r.removidas} removida(s).`, "ok");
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
      <h4>${nada ? "Nada muda: o arquivo é igual à classificação atual." : "O que vai mudar"}</h4>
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
