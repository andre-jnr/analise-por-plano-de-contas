/* Painel: análise de pagamentos por plano de contas (custos variáveis, fixos e ativos).
   O servidor manda os pagamentos do período (mais o mês anterior, base da variação) e os títulos
   em aberto; todos os totais, filtros e comparações são feitos aqui. */
(function () {
  const { esc, fmtMoeda, fmtNumero, fmtCompacto, fmtPct, fmtVar, variacao, fmtData, rotuloMes, somaMeses,
    inicioSemana, numeroSemana, parseISO, dataISO, api, aviso } = window.U;

  const PLANOS = [
    { chave: "CUSTO VARIAVEL", nome: "Custos variáveis", curto: "Variável", cor: "--plano-variavel" },
    { chave: "CUSTO FIXO", nome: "Custos fixos", curto: "Fixo", cor: "--plano-fixo" },
    { chave: "ATIVO (COMPRAS)", nome: "Ativos (revenda e produção)", curto: "Ativo", cor: "--plano-ativo" },
    { chave: "NÃO CLASSIFICADO", nome: "Não classificado", curto: "Sem plano", cor: "--plano-sem" },
  ];
  const PLANO = Object.fromEntries(PLANOS.map((p) => [p.chave, p]));
  const TODOS = "TODOS";
  const ABAS = ["visao", "pagamentos", "resumo", "apagar", "evolucao", "semanal", "fornecedores", "contas", "usuarios"];

  const S = {
    config: null, usuario: null, unidade: null, inicio: null, fim: null,
    dados: null, pagos: [], abertos: [], meses: [], hoje: null, mesAtual: null,
    plano: localStorage.getItem("plano") || "CUSTO VARIAVEL",
    incluirFora: localStorage.getItem("incluirFora") === "1",
    contas: new Map(), // classificação das contas contábeis: nome normalizado -> conta
    listas: {},        // valores já usados (classificação, grupo, orçamento...): campo -> [valores]
    aba: "visao", evolucaoPor: "conta", semanalPor: "plano", comparar: null,
  };
  const $ = (sel) => document.querySelector(sel);
  const cor = (chave) => getComputedStyle(document.documentElement).getPropertyValue((PLANO[chave] || PLANO["NÃO CLASSIFICADO"]).cor).trim();
  const corAtual = () => (S.plano === TODOS ? getComputedStyle(document.documentElement).getPropertyValue("--destaque").trim() : cor(S.plano));
  const nomePlano = () => (S.plano === TODOS ? "Todos os planos" : PLANO[S.plano].nome);
  const soma = (lista, f = (l) => l.valor) => lista.reduce((a, l) => a + f(l), 0);

  function agrupar(lista, chave, valor = (l) => l.valor) {
    const m = new Map();
    for (const l of lista) {
      const k = typeof chave === "function" ? chave(l) : l[chave];
      const it = m.get(k) || { chave: k, total: 0, n: 0, linhas: [] };
      it.total += valor(l);
      it.n++;
      it.linhas.push(l);
      m.set(k, it);
    }
    return m;
  }

  // ------------------------------------------------------------------ filtros globais
  const noGerencial = (l) => S.incluirFora || !l.fora;
  const noPlano = (l) => S.plano === TODOS || l.plano === S.plano;
  const pagosTodos = () => S.pagos.filter(noGerencial);                    // todos os planos (inclui mês base)
  const pagosFiltro = () => S.pagos.filter((l) => noGerencial(l) && noPlano(l)); // plano escolhido (inclui mês base)
  const doPeriodo = (lista) => lista.filter((l) => !l.base);
  const abertosFiltro = () => S.abertos.filter((l) => noGerencial(l) && noPlano(l));
  const mesesPeriodo = () => S.meses.filter((m) => !m.base);
  const parcial = (mes) => mes === S.mesAtual;
  const diaHoje = () => Number(S.hoje.slice(8, 10));
  const rotuloM = (mes) => `${rotuloMes(mes)}${parcial(mes) ? "*" : ""}`;

  /** Valor de comparação do mês anterior: mês em andamento compara com o mesmo período do mês anterior. */
  function anteriorComparavel(lista, mes) {
    const ant = somaMeses(mes, -1);
    if (!S.meses.some((m) => m.chave === ant)) return null;
    const doAnt = lista.filter((l) => l.mes === ant && (!parcial(mes) || Number(l.pagamento.slice(8, 10)) <= diaHoje()));
    return soma(doAnt);
  }

  // ------------------------------------------------------------------ cadastro das contas
  /** Mesma regra do servidor: maiúsculas, sem acentos e sem espaços. */
  const chaveConta = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, "").toUpperCase();

  function definirCadastro(lista, listas) {
    S.contas = new Map(lista.map((c) => [chaveConta(c.conta), c]));
    if (listas) S.listas = listas;
  }

  /** Aplica o cadastro (plano, classificação, grupo, fora do gerencial) em cada pagamento e título. */
  function classificar() {
    for (const l of [...S.pagos, ...S.abertos]) {
      const c = S.contas.get(chaveConta(l.conta));
      l.plano = (c && c.plano) || "NÃO CLASSIFICADO";
      l.classificacao = (c && c.classificacao) || "SEM CLASSIFICAÇÃO";
      l.grupo = (c && c.grupo) || "SEM GRUPO";
      l.fora = !!(c && c.fora);
      l.cadastrada = !!c;
    }
  }

  /** Chamado pela aba Classificação das contas depois de uma alteração: refaz as contas de todas as abas. */
  function aoMudarCadastro({ redesenharContas = true } = {}) {
    classificar();
    renderTudo({ menos: redesenharContas ? null : "contas" });
  }

  // ------------------------------------------------------------------ carga
  async function iniciar() {
    aplicarTema(localStorage.getItem("tema") || "claro");
    aplicarMenu(localStorage.getItem("menuRecolhido") === "1");
    window.Usuarios.iniciar(Painel); // antes de tudo: a troca de senha do 1º acesso usa este módulo
    try {
      S.usuario = (await api("/api/eu")).usuario;
      mostrarUsuario();
      if (S.usuario.trocarSenha) await window.Usuarios.trocarMinhaSenha({ obrigatoria: true });
      const [config, contas] = await Promise.all([api("/api/config"), api("/api/contas")]);
      S.config = config;
      definirCadastro(contas.contas, contas.listas);
      S.contasAtualizadas = window.Cadastro.horario(contas.atualizadoEm);
    } catch (e) {
      mostrarErro(e.message);
      return;
    }
    const unis = S.config.unidades;
    const sel = $("#unidade");
    sel.innerHTML = unis.map((u) => `<option value="${esc(u.id)}">${esc(u.nome)}</option>`).join("");
    const salva = localStorage.getItem("unidade");
    S.unidade = unis.some((u) => u.id === salva) ? salva : unis[0] && unis[0].id;
    sel.value = S.unidade || "";
    $("#campo-unidade").hidden = unis.length < 2;
    if (!unis.length) { mostrarErro("Nenhuma unidade em LOJAS no .env. Veja o README."); return; }

    S.inicio = S.config.periodoPadrao.inicio;
    S.fim = S.config.periodoPadrao.fim;
    $("#mes-inicio").value = S.inicio;
    $("#mes-fim").value = S.fim;
    $("#mes-inicio").max = $("#mes-fim").max = S.config.hoje.slice(0, 7);
    $("#incluir-fora").checked = S.incluirFora;

    ligarEventos();
    montarTabelas();
    window.Cadastro.iniciar(Painel);
    trocarAba((location.hash || "#visao").slice(1), false);
    await carregar();
    if (!S.dados && S.aba === "contas") window.Cadastro.render();
  }

  async function carregar(atualizar = false) {
    const ini = $("#mes-inicio").value, fim = $("#mes-fim").value;
    if (!ini || !fim) { aviso("Escolha o mês inicial e o final.", "erro"); return; }
    if (ini > fim) { aviso("O mês inicial é depois do mês final.", "erro"); return; }
    S.inicio = ini; S.fim = fim;
    document.body.classList.add("carregando");
    $("#erro-geral").hidden = true;
    try {
      const qs = new URLSearchParams({ unidade: S.unidade, inicio: ini, fim, ...(atualizar ? { atualizar: "1" } : {}) });
      const d = await api(`/api/dados?${qs}`);
      preparar(d);
      renderTudo();
    } catch (e) {
      mostrarErro(e.message);
    } finally {
      document.body.classList.remove("carregando");
    }
  }

  function preparar(d) {
    S.dados = d;
    S.hoje = d.hoje;
    S.mesAtual = d.hoje.slice(0, 7);
    S.meses = d.meses;
    const base = d.meses[0].chave;
    const obj = (campos, linha) => Object.fromEntries(campos.map((c, i) => [c, linha[i]]));
    S.pagos = d.pagos.map((l) => {
      const o = obj(d.campos.pagos, l);
      o.mes = o.pagamento.slice(0, 7);
      o.base = o.mes === base;
      o.semana = inicioSemana(o.pagamento);
      return o;
    });
    S.abertos = d.abertos.map((l) => {
      const o = obj(d.campos.abertos, l);
      o.situacao = o.vencimento < S.hoje ? "Vencido" : "A vencer";
      o.dias = Math.round((parseISO(o.vencimento) - parseISO(S.hoje)) / 864e5);
      return o;
    });
    classificar();
    $("#unidade-nome").textContent = d.unidade.nome;
    document.title = `Pagamentos por plano de contas · ${d.unidade.nome}`;
    const hora = new Date(d.atualizadoEm).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    $("#atualizado").textContent = `Dados de ${hora}`;
    // comparação padrão: último mês fechado x anterior
    const fechados = mesesPeriodo().map((m) => m.chave).filter((m) => !parcial(m));
    const opcoes = compararOpcoes();
    if (!opcoes.some((o) => o === S.comparar)) S.comparar = fechados.length ? fechados[fechados.length - 1] : opcoes[opcoes.length - 1];
  }

  function compararOpcoes() { return mesesPeriodo().map((m) => m.chave); }

  function mostrarErro(msg) {
    const el = $("#erro-geral");
    el.innerHTML = `<b>Não foi possível carregar os dados.</b> ${esc(msg)}`;
    el.hidden = false;
  }

  // ------------------------------------------------------------------ eventos
  /** Nome, perfil e iniciais do usuário no rodapé do menu; aba Usuários só para o superusuário. */
  function mostrarUsuario() {
    const u = S.usuario;
    $("#usuario-nome").textContent = u.nome;
    $("#usuario-perfil").textContent = u.perfilNome;
    $("#usuario-avatar").textContent = window.Usuarios.iniciais(u.nome);
    $("#usuario-avatar").className = `avatar avatar-${u.perfil}`;
    document.querySelector('.nav-item[data-aba="usuarios"]').hidden = u.perfil !== "admin";
  }

  function ligarEventos() {
    $("#btn-sair").addEventListener("click", () => window.Usuarios.sair());
    $("#btn-minha-senha").addEventListener("click", () => window.Usuarios.trocarMinhaSenha());
    document.querySelectorAll(".nav-item").forEach((a) => a.addEventListener("click", (e) => {
      e.preventDefault();
      trocarAba(a.dataset.aba);
    }));
    window.addEventListener("hashchange", () => trocarAba(location.hash.slice(1), false));
    $("#unidade").addEventListener("change", (e) => { S.unidade = e.target.value; localStorage.setItem("unidade", S.unidade); carregar(); });
    $("#form-periodo").addEventListener("submit", (e) => { e.preventDefault(); carregar(); });
    $("#btn-atualizar").addEventListener("click", () => carregar(true));
    document.querySelectorAll("[data-atalho]").forEach((b) => b.addEventListener("click", () => {
      const atual = S.config.hoje.slice(0, 7);
      const n = b.dataset.atalho;
      if (n === "ano") { $("#mes-inicio").value = `${atual.slice(0, 4)}-01`; $("#mes-fim").value = atual; }
      else { $("#mes-inicio").value = somaMeses(atual, -(Number(n) - 1)); $("#mes-fim").value = atual; }
      carregar();
    }));
    document.querySelectorAll(".plano-opcao").forEach((b) => b.addEventListener("click", () => trocarPlano(b.dataset.plano)));
    $("#incluir-fora").addEventListener("change", (e) => {
      S.incluirFora = e.target.checked;
      localStorage.setItem("incluirFora", S.incluirFora ? "1" : "0");
      renderTudo();
    });
    $("#btn-tema").addEventListener("click", () => {
      const novo = document.documentElement.dataset.tema === "escuro" ? "claro" : "escuro";
      localStorage.setItem("tema", novo);
      aplicarTema(novo);
      if (S.dados) renderTudo();
    });
    $("#menu-lateral").addEventListener("click", () => document.body.classList.toggle("menu-aberto"));
    $("#btn-recolher").addEventListener("click", () => {
      const recolher = !document.body.classList.contains("menu-recolhido");
      localStorage.setItem("menuRecolhido", recolher ? "1" : "0");
      aplicarMenu(recolher);
    });
    document.addEventListener("click", (e) => {
      const b = e.target.closest("[data-evolucao-por]");
      if (b) { S.evolucaoPor = b.dataset.evolucaoPor; renderEvolucao(); }
      const w = e.target.closest("[data-semanal-por]");
      if (w) { S.semanalPor = w.dataset.semanalPor; renderSemanal(); }
    });
    document.addEventListener("change", (e) => {
      if (e.target.matches(".sel-comparar")) { S.comparar = e.target.value; renderEvolucao(); renderFornecedores(); }
    });
  }

  /** Menu lateral recolhido: só os ícones (o nome aparece ao passar o mouse). */
  function aplicarMenu(recolhido) {
    document.body.classList.toggle("menu-recolhido", recolhido);
    const b = $("#btn-recolher");
    b.setAttribute("aria-label", recolhido ? "Expandir o menu" : "Recolher o menu");
    b.title = recolhido ? "Expandir o menu" : "Recolher o menu";
    b.setAttribute("aria-expanded", String(!recolhido));
  }

  function aplicarTema(t) {
    document.documentElement.dataset.tema = t;
    $("#btn-tema").setAttribute("aria-label", t === "escuro" ? "Usar tema claro" : "Usar tema escuro");
  }

  function trocarPlano(p) {
    S.plano = p;
    localStorage.setItem("plano", p);
    renderTudo();
  }

  function trocarAba(aba, mexerHash = true) {
    if (!ABAS.includes(aba) || (aba === "usuarios" && S.usuario?.perfil !== "admin")) aba = "visao";
    S.aba = aba;
    document.body.dataset.aba = aba;
    document.querySelectorAll(".aba").forEach((s) => { s.hidden = s.id !== `aba-${aba}`; });
    document.querySelectorAll(".nav-item").forEach((a) => a.classList.toggle("ativo", a.dataset.aba === aba));
    document.querySelectorAll(".nav-item").forEach((a) => (a.dataset.aba === aba ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
    if (location.hash !== `#${aba}` && (mexerHash || location.hash)) history.replaceState(null, "", `#${aba}`);
    document.body.classList.remove("menu-aberto");
    $("#titulo-aba").textContent = document.querySelector(`.nav-item[data-aba="${aba}"] span`).textContent;
    window.Graficos.esconderDica();
    if (aba === "usuarios") window.Usuarios.render(); // não depende dos dados do banco
    else if (S.dados) renderAba(aba);
    else if (aba === "contas" && S.config) window.Cadastro.render(); // o cadastro abre mesmo sem o banco
  }

  /** Abre a aba Pagamentos já filtrada (ex.: {fornecedor: ["X"]}). */
  function irParaPagamentos(filtros) {
    T.pagamentos.limparFiltros();
    for (const [k, v] of Object.entries(filtros)) T.pagamentos.filtrarColuna(k, v);
    trocarAba("pagamentos");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ------------------------------------------------------------------ desenho geral
  const sujo = new Set();
  function renderTudo({ menos = null } = {}) {
    document.querySelectorAll(".plano-opcao").forEach((b) => {
      const ativo = b.dataset.plano === S.plano;
      b.classList.toggle("ativo", ativo);
      b.setAttribute("aria-pressed", ativo);
    });
    document.documentElement.style.setProperty("--plano-atual", corAtual());
    $("#subtitulo-plano").textContent = `${nomePlano()} · ${rotuloMes(S.inicio, true)} a ${rotuloMes(S.fim, true)}`;
    renderAlertas();
    ABAS.forEach((a) => { if (a !== menos) sujo.add(a); });
    renderAba(S.aba);
  }

  function renderAba(aba) {
    if (!sujo.has(aba)) return;
    sujo.delete(aba);
    ({ visao: renderVisao, pagamentos: renderPagamentos, resumo: renderResumo, apagar: renderAPagar,
      evolucao: renderEvolucao, semanal: renderSemanal, fornecedores: renderFornecedores,
      contas: () => window.Cadastro.render(), usuarios: () => window.Usuarios.render() })[aba]();
  }

  function renderAlertas() {
    const sem = agrupar(doPeriodo(pagosTodos()).filter((l) => l.plano === "NÃO CLASSIFICADO"), "conta");
    const el = $("#alertas");
    if (!sem.size) { el.innerHTML = ""; return; }
    const lista = [...sem.values()].sort((a, b) => b.total - a.total);
    el.innerHTML = `<div class="alerta">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 1 21h22L12 2Zm0 6 .1 7h-.2L12 8Zm-1 9h2v2h-2v-2Z"/></svg>
      <div><b>${lista.length} conta${lista.length > 1 ? "s" : ""} contábe${lista.length > 1 ? "is" : "l"} sem plano de contas</b>
      (${fmtMoeda(soma(lista, (x) => x.total))} no período). Elas aparecem como "Não classificado" em <i>Todos</i>.
      <a href="#contas" class="alerta-acao" data-sem-plano>Classificar agora →</a>
      <span class="alerta-lista">${lista.slice(0, 8).map((x) => `${esc(x.chave)} (${fmtCompacto(x.total)})`).join(" · ")}${lista.length > 8 ? " …" : ""}</span></div></div>`;
  }

  function kpi({ rotulo, valor, sub = "", destaque = false, dica = "" }) {
    return `<div class="kpi${destaque ? " kpi-destaque" : ""}" ${dica ? `title="${esc(dica)}"` : ""}>
      <span class="kpi-rotulo">${rotulo}</span>
      <span class="kpi-valor">${valor}</span>
      <span class="kpi-sub">${sub}</span></div>`;
  }

  /** Séries do gráfico mensal (empilhado por plano em "Todos"). */
  function seriesMensais(lista, meses) {
    const planos = S.plano === TODOS ? PLANOS.filter((p) => lista.some((l) => l.plano === p.chave)) : [PLANO[S.plano]];
    return planos.map((p) => ({
      nome: p.nome, cor: cor(p.chave),
      valores: meses.map((m) => soma(lista.filter((l) => l.mes === m && l.plano === p.chave))),
    }));
  }

  function graficoMensal(el, lista) {
    const meses = mesesPeriodo().map((m) => m.chave);
    const series = seriesMensais(lista, meses);
    const totais = meses.map((m) => soma(lista.filter((l) => l.mes === m)));
    const vars = meses.map((m, i) => {
      const ant = anteriorComparavel(lista, m);
      return ant == null ? null : variacao(totais[i], ant);
    });
    window.Graficos.barras(el, {
      categorias: meses.map(rotuloM),
      series,
      parcial: new Set(meses.map((m, i) => (parcial(m) ? i : -1)).filter((i) => i >= 0)),
      rotuloAcessivel: "Pagamentos por mês",
      rotuloTopo: (i, t) => `<span class="rt-valor">${fmtCompacto(t)}</span>${vars[i] != null ? fmtVar(vars[i]) : ""}`,
      dica: (i) => {
        const m = meses[i];
        const ant = anteriorComparavel(lista, m);
        return `<b>${rotuloMes(m, true)}${parcial(m) ? " (em andamento)" : ""}</b>
          ${series.length > 1 ? series.map((s) => `<div class="dica-linha"><i style="background:${s.cor}"></i>${esc(s.nome)}<span>${fmtMoeda(s.valores[i])}</span></div>`).join("") : ""}
          <div class="dica-linha total">Total<span>${fmtMoeda(totais[i])}</span></div>
          ${ant != null ? `<div class="dica-sub">${parcial(m) ? "Mesmo período do mês anterior" : "Mês anterior"}: ${fmtMoeda(ant)} · ${fmtVar(variacao(totais[i], ant))}</div>` : ""}`;
      },
      aoClicar: (i) => irParaPagamentos({ mes: [meses[i]] }),
    });
  }

  // ------------------------------------------------------------------ Visão geral
  function renderVisao() {
    const todos = pagosFiltro();
    const per = doPeriodo(todos);
    const total = soma(per);
    const totalGeral = soma(doPeriodo(pagosTodos()));
    const meses = mesesPeriodo().map((m) => m.chave);
    const ultimo = meses[meses.length - 1];
    const vUlt = soma(todos.filter((l) => l.mes === ultimo));
    const antUlt = anteriorComparavel(todos, ultimo);
    const fechados = meses.filter((m) => !parcial(m));
    const media = fechados.length ? soma(per.filter((l) => !parcial(l.mes))) / fechados.length : null;
    const abertos = abertosFiltro();
    const vencidos = abertos.filter((l) => l.situacao === "Vencido");
    const fornecedores = new Set(per.map((l) => l.fornecedor)).size;

    $("#kpis-visao").innerHTML = [
      kpi({ rotulo: "Pago no período", valor: fmtCompacto(total), destaque: true,
        sub: `${fmtNumero(per.length)} pagamentos · ${fmtNumero(fornecedores)} fornecedores`, dica: fmtMoeda(total) }),
      kpi({ rotulo: `${rotuloMes(ultimo, true)}${parcial(ultimo) ? " (até hoje)" : ""}`, valor: fmtCompacto(vUlt),
        sub: antUlt != null ? `${fmtVar(variacao(vUlt, antUlt))} ${parcial(ultimo) ? "vs. mesmo período" : "vs. mês anterior"}` : "",
        dica: `${fmtMoeda(vUlt)}${antUlt != null ? ` · anterior: ${fmtMoeda(antUlt)}` : ""}` }),
      kpi({ rotulo: "Média por mês fechado", valor: media == null ? "–" : fmtCompacto(media),
        sub: fechados.length ? `${fechados.length} ${fechados.length > 1 ? "meses" : "mês"}` : "nenhum mês fechado", dica: media == null ? "" : fmtMoeda(media) }),
      S.plano === TODOS
        ? kpi({ rotulo: "Ticket médio", valor: per.length ? fmtCompacto(total / per.length) : "–", sub: "por pagamento" })
        : kpi({ rotulo: "Peso no total pago", valor: fmtPct(totalGeral ? total / totalGeral : null), sub: `de ${fmtCompacto(totalGeral)} pagos no período` }),
      kpi({ rotulo: "Em aberto (a pagar)", valor: fmtCompacto(soma(abertos)),
        sub: vencidos.length ? `<span class="status-critico">● ${fmtCompacto(soma(vencidos))} vencido</span>` : `${fmtNumero(abertos.length)} títulos`,
        dica: fmtMoeda(soma(abertos)) }),
    ].join("");

    // composição por plano (sempre todos os planos)
    const porPlano = agrupar(doPeriodo(pagosTodos()), "plano");
    window.Graficos.composicao($("#composicao"), PLANOS.map((p) => ({
      chave: p.chave, nome: p.nome, cor: cor(p.chave), valor: porPlano.get(p.chave)?.total || 0,
    })).filter((p) => p.valor > 0 || p.chave !== "NÃO CLASSIFICADO"), {
      selecionada: S.plano === TODOS ? null : S.plano,
      aoClicar: (k) => trocarPlano(k === S.plano ? TODOS : k),
    });

    graficoMensal($("#grafico-mensal"), todos);
    $("#titulo-mensal").textContent = `${nomePlano()} por mês`;

    const top = (mapa, n) => [...mapa.values()].sort((a, b) => b.total - a.total).slice(0, n);
    const corItem = (l) => (S.plano === TODOS ? cor(l.linhas[0].plano) : corAtual());
    window.Graficos.ranking($("#rk-contas"), top(agrupar(per, "conta"), 8).map((x) => ({
      rotulo: x.chave, valor: x.total, cor: corItem(x), sub: `${x.n} pagamentos · ${PLANO[x.linhas[0].plano]?.nome || ""}`,
    })), { total, aoClicar: (it) => irParaPagamentos({ conta: [it.rotulo] }) });
    window.Graficos.ranking($("#rk-fornecedores"), top(agrupar(per, "fornecedor"), 8).map((x) => ({
      rotulo: x.chave, valor: x.total, cor: corAtual(), sub: `${x.n} pagamentos`,
    })), { total, aoClicar: (it) => irParaPagamentos({ fornecedor: [it.rotulo] }) });
    window.Graficos.ranking($("#rk-grupos"), top(agrupar(per, "grupo"), 8).map((x) => ({
      rotulo: x.chave, valor: x.total, cor: corItem(x), sub: `${x.n} pagamentos`,
    })), { total, aoClicar: (it) => irParaPagamentos({ grupo: [it.rotulo] }) });

    // maiores aumentos (conta contábil): último mês fechado x anterior
    const mB = S.comparar, mA = somaMeses(mB, -1);
    renderMovimentos($("#aumentos-visao"), todos, "conta", mA, mB, 6, true);
    $("#titulo-aumentos").textContent = `Maiores aumentos · ${rotuloM(mB)} x ${rotuloMes(mA)}`;
  }

  /** Lista dos maiores aumentos (ou reduções) entre dois meses. */
  function renderMovimentos(el, lista, campo, mA, mB, n, aumentos) {
    const linhas = variacoesEntre(lista, campo, mA, mB)
      .filter((x) => (aumentos ? x.dif > 0.005 : x.dif < -0.005))
      .sort((a, b) => (aumentos ? b.dif - a.dif : a.dif - b.dif)).slice(0, n);
    if (!linhas.length) { el.innerHTML = `<div class="grafico-vazio">Nenhum${aumentos ? " aumento" : "a redução"} entre os meses.</div>`; return; }
    el.innerHTML = `<ul class="movimentos">${linhas.map((x) => `
      <li class="clicavel" data-nome="${esc(x.chave)}" title="Ver os pagamentos">
        <div class="mv-nome">${esc(x.chave)}<small>${fmtCompacto(x.a)} → ${fmtCompacto(x.b)}</small></div>
        <div class="mv-dif"><b>${x.dif > 0 ? "+" : ""}${fmtCompacto(x.dif)}</b>${fmtVar(x.var, { vazio: "novo" })}</div>
      </li>`).join("")}</ul>`;
    el.querySelectorAll("li").forEach((li) => li.addEventListener("click", () => irParaPagamentos({ [campo]: [li.dataset.nome] })));
  }

  /** Por item (conta, fornecedor...): valor no mês A e no mês B (mês em andamento: mesmo período). */
  function variacoesEntre(lista, campo, mA, mB) {
    const corte = parcial(mB) ? diaHoje() : 99;
    const m = new Map();
    for (const l of lista) {
      if (l.mes !== mA && l.mes !== mB) continue;
      if (l.mes === mA && Number(l.pagamento.slice(8, 10)) > corte) continue;
      const it = m.get(l[campo]) || { chave: l[campo], a: 0, b: 0 };
      if (l.mes === mA) it.a += l.valor; else it.b += l.valor;
      m.set(l[campo], it);
    }
    return [...m.values()].map((x) => ({ ...x, dif: x.b - x.a, var: x.a ? (x.b - x.a) / x.a : null }));
  }

  // ------------------------------------------------------------------ tabelas
  const T = {};
  const colPlano = { chave: "plano", titulo: "Plano de conta", tipo: "texto", fmt: (v) => seloPlano(v) };
  function seloPlano(v) {
    const p = PLANO[v];
    return `<span class="selo-plano"><i style="background:${cor(v)}"></i>${esc(p ? p.curto : v)}</span>`;
  }
  const subExport = () => `${S.dados?.unidade.nome || ""} · ${nomePlano()} · ${rotuloMes(S.inicio, true)} a ${rotuloMes(S.fim, true)}${S.incluirFora ? " · com contas fora do gerencial" : ""}`;
  const arq = (nome) => () => `${nome} - ${S.dados?.unidade.nome || ""} - ${S.inicio} a ${S.fim}`;

  function montarTabelas() {
    T.pagamentos = new Tabela($("#tb-pagamentos"), {
      titulo: "Pagamentos", subtitulo: "Um pagamento por linha. Use o funil de cada coluna para filtrar como no Excel.",
      arquivo: arq("Pagamentos"), subtituloExport: subExport, porPagina: 50,
      ordem: { chave: "pagamento", dir: "desc" },
      colunas: [
        { chave: "codigo", titulo: "Código", tipo: "numero", fmt: (v) => String(v) },
        { chave: "fornecedor", titulo: "Fornecedor", tipo: "texto", largura: 200 },
        { chave: "conta", titulo: "Conta contábil", tipo: "texto", largura: 180 },
        { chave: "emissao", titulo: "Data de emissão", tipo: "data" },
        { chave: "pagamento", titulo: "Data de pagamento", tipo: "data" },
        { chave: "vencimento", titulo: "Data de vencimento", tipo: "data" },
        { chave: "valor", titulo: "Valor pago", tipo: "moeda", soma: true },
        { chave: "observacao", titulo: "Observação", tipo: "texto", classe: "col-obs", largura: 220, fmt: (v) => (v ? `<span class="obs" title="${esc(v)}">${esc(v)}</span>` : "") },
        { chave: "origem", titulo: "Origem", tipo: "texto" },
        { chave: "classificacao", titulo: "Classificação", tipo: "texto", largura: 170 },
        colPlano,
        { chave: "grupo", titulo: "Grupo", tipo: "texto", largura: 210, classe: "col-suave" },
        { chave: "mes", titulo: "Mês", tipo: "texto", fmt: (v) => rotuloMes(v), exportar: (l) => rotuloMes(l.mes), classe: "col-suave" },
      ],
    });

    T.resumoPlano = new Tabela($("#tb-resumo-plano"), {
      titulo: "Total por plano de contas", subtitulo: "Todos os planos, para comparar. Clique num plano para analisá-lo.",
      arquivo: arq("Total por plano de contas"), subtituloExport: subExport, porPagina: 0,
      ordem: { chave: "total", dir: "desc" },
      aoClicar: (l) => trocarPlano(l.plano), dica: "Analisar este plano",
      colunas: [
        { ...colPlano, titulo: "Plano de contas", fmt: (v) => `<span class="selo-plano"><i style="background:${cor(v)}"></i>${esc(PLANO[v]?.nome || v)}</span>`, exportar: (l) => PLANO[l.plano]?.nome || l.plano },
        { chave: "contas", titulo: "Contas", tipo: "numero" },
        { chave: "n", titulo: "Pagamentos", tipo: "numero", soma: true },
        { chave: "total", titulo: "Total pago", tipo: "moeda", soma: true },
        { chave: "media", titulo: "Média por mês", tipo: "moeda" },
        { chave: "pct", titulo: "% do total", tipo: "pct" },
      ],
    });

    T.resumoConta = new Tabela($("#tb-resumo-conta"), {
      titulo: "Total por conta contábil", subtitulo: "Clique numa conta para ver os pagamentos dela.",
      arquivo: arq("Total por conta contábil"), subtituloExport: subExport, porPagina: 50,
      ordem: { chave: "total", dir: "desc" },
      aoClicar: (l) => irParaPagamentos({ conta: [l.conta] }),
      colunas: [
        { chave: "conta", titulo: "Conta contábil", tipo: "texto", largura: 220 },
        colPlano,
        { chave: "grupo", titulo: "Grupo", tipo: "texto", largura: 210 },
        { chave: "classificacao", titulo: "Classificação", tipo: "texto", largura: 170 },
        { chave: "n", titulo: "Pagamentos", tipo: "numero", soma: true },
        { chave: "total", titulo: "Total pago", tipo: "moeda", soma: true },
        { chave: "media", titulo: "Média por mês", tipo: "moeda" },
        { chave: "pct", titulo: "% do plano", tipo: "pct" },
      ],
    });

    const colsAP = (primeira) => [
      ...primeira,
      { chave: "pago", titulo: "Pago no período", tipo: "moeda", soma: true },
      { chave: "vencido", titulo: "Vencido", tipo: "moeda", soma: true, fmt: (v) => (v ? `<span class="status-critico">${fmtMoeda(v)}</span>` : "–") },
      { chave: "m0", titulo: "Vence", tipo: "moeda", soma: true },
      { chave: "m1", titulo: "Vence", tipo: "moeda", soma: true },
      { chave: "m2", titulo: "Vence", tipo: "moeda", soma: true },
      { chave: "depois", titulo: "Depois", tipo: "moeda", soma: true },
      { chave: "aberto", titulo: "Total a pagar", tipo: "moeda", soma: true },
    ];
    T.apPlano = new Tabela($("#tb-ap-plano"), {
      titulo: "Pagas e a pagar por plano de contas", subtitulo: "Todos os planos. Pago = data de pagamento no período; a pagar = títulos em aberto, pelo vencimento.",
      arquivo: arq("Pagas e a pagar por plano de contas"), subtituloExport: subExport, porPagina: 0,
      ordem: { chave: "pago", dir: "desc" },
      aoClicar: (l) => trocarPlano(l.plano), dica: "Analisar este plano",
      colunas: colsAP([{ ...colPlano, titulo: "Plano de contas", fmt: (v) => `<span class="selo-plano"><i style="background:${cor(v)}"></i>${esc(PLANO[v]?.nome || v)}</span>`, exportar: (l) => PLANO[l.plano]?.nome || l.plano }]),
    });
    T.apConta = new Tabela($("#tb-ap-conta"), {
      titulo: "Pagas e a pagar por conta contábil", subtitulo: "Clique numa conta para ver os títulos em aberto dela.",
      arquivo: arq("Pagas e a pagar por conta contábil"), subtituloExport: subExport, porPagina: 50,
      ordem: { chave: "aberto", dir: "desc" },
      aoClicar: (l) => { T.abertos.limparFiltros(); T.abertos.filtrarColuna("conta", [l.conta]); $("#tb-abertos").scrollIntoView({ behavior: "smooth" }); },
      dica: "Ver os títulos em aberto",
      colunas: colsAP([{ chave: "conta", titulo: "Conta contábil", tipo: "texto", largura: 200 }, colPlano, { chave: "grupo", titulo: "Grupo", tipo: "texto", largura: 210 }]),
    });
    T.abertos = new Tabela($("#tb-abertos"), {
      titulo: "Títulos em aberto (contas a pagar)", subtitulo: "Todos os títulos não pagos, vencidos e a vencer.",
      arquivo: arq("Contas a pagar"), subtituloExport: subExport, porPagina: 50,
      ordem: { chave: "vencimento", dir: "asc" },
      colunas: [
        { chave: "codigo", titulo: "Código", tipo: "numero", fmt: (v) => String(v) },
        { chave: "fornecedor", titulo: "Fornecedor", tipo: "texto", largura: 200 },
        { chave: "conta", titulo: "Conta contábil", tipo: "texto", largura: 180 },
        { chave: "emissao", titulo: "Data de emissão", tipo: "data" },
        { chave: "vencimento", titulo: "Data de vencimento", tipo: "data" },
        { chave: "valor", titulo: "Valor a pagar", tipo: "moeda", soma: true },
        { chave: "situacao", titulo: "Situação", tipo: "texto", fmt: (v, l) => (v === "Vencido"
          ? `<span class="status-critico">● Vencido há ${-l.dias} dia${l.dias === -1 ? "" : "s"}</span>`
          : `<span class="status-ok">● ${l.dias === 0 ? "Vence hoje" : `Vence em ${l.dias} dia${l.dias === 1 ? "" : "s"}`}</span>`) },
        { chave: "observacao", titulo: "Observação", tipo: "texto", classe: "col-obs", largura: 220, fmt: (v) => (v ? `<span class="obs" title="${esc(v)}">${esc(v)}</span>` : "") },
        { chave: "classificacao", titulo: "Classificação", tipo: "texto", largura: 170 },
        colPlano,
        { chave: "grupo", titulo: "Grupo", tipo: "texto", largura: 210, classe: "col-suave" },
      ],
    });

    T.evolucao = new Tabela($("#tb-evolucao"), {
      titulo: "Evolução mês a mês", subtitulo: "",
      arquivo: arq("Evolução mensal"), subtituloExport: subExport, porPagina: 50,
      ordem: { chave: "dif", dir: "desc" }, colunas: [],
    });
    T.semanal = new Tabela($("#tb-semanal"), {
      titulo: "Pago por semana", subtitulo: "Semanas de segunda a domingo, pela data de pagamento.",
      arquivo: arq("Pago por semana"), subtituloExport: subExport, porPagina: 50,
      ordem: { chave: "total", dir: "desc" }, colunas: [],
    });
    T.fornecedores = new Tabela($("#tb-fornecedores"), {
      titulo: "Total por fornecedor", subtitulo: "Clique num fornecedor para ver os pagamentos dele.",
      arquivo: arq("Total por fornecedor"), subtituloExport: subExport, porPagina: 50,
      ordem: { chave: "total", dir: "desc" },
      aoClicar: (l) => irParaPagamentos({ fornecedor: [l.fornecedor] }), colunas: [],
    });
  }

  // ------------------------------------------------------------------ Pagamentos
  function renderPagamentos() {
    const per = doPeriodo(pagosFiltro());
    T.pagamentos.definir(per);
    $("#kpis-pagamentos").innerHTML = [
      kpi({ rotulo: "Pago no período", valor: fmtMoeda(soma(per)), destaque: true, sub: nomePlano() }),
      kpi({ rotulo: "Pagamentos", valor: fmtNumero(per.length), sub: `${fmtNumero(new Set(per.map((l) => l.fornecedor)).size)} fornecedores` }),
      kpi({ rotulo: "Contas contábeis", valor: fmtNumero(new Set(per.map((l) => l.conta)).size), sub: `${fmtNumero(new Set(per.map((l) => l.grupo)).size)} grupos` }),
      kpi({ rotulo: "Pagos de meses anteriores", valor: fmtCompacto(soma(per.filter((l) => l.origem === "Meses anteriores"))),
        sub: "emitidos antes do mês do pagamento" }),
    ].join("");
  }

  // ------------------------------------------------------------------ Resumo
  function renderResumo() {
    const nMeses = mesesPeriodo().length;
    const todos = doPeriodo(pagosTodos());
    const totalGeral = soma(todos);
    T.resumoPlano.definir([...agrupar(todos, "plano").values()].map((x) => ({
      plano: x.chave, contas: new Set(x.linhas.map((l) => l.conta)).size, n: x.n, total: x.total,
      media: x.total / nMeses, pct: totalGeral ? x.total / totalGeral : null,
    })));
    const per = doPeriodo(pagosFiltro());
    const total = soma(per);
    T.resumoConta.definir([...agrupar(per, "conta").values()].map((x) => ({
      conta: x.chave, plano: x.linhas[0].plano, grupo: x.linhas[0].grupo, classificacao: x.linhas[0].classificacao,
      n: x.n, total: x.total, media: x.total / nMeses, pct: total ? x.total / total : null,
    })));
  }

  // ------------------------------------------------------------------ Pagas e a pagar
  function baldes() {
    return [S.mesAtual, somaMeses(S.mesAtual, 1), somaMeses(S.mesAtual, 2)];
  }
  function balde(l) {
    if (l.situacao === "Vencido") return "vencido";
    const m = l.vencimento.slice(0, 7);
    const b = baldes().indexOf(m);
    return b >= 0 ? `m${b}` : "depois";
  }
  function linhasAP(pagos, abertos, campo, extra) {
    const m = new Map();
    const pega = (k, l) => {
      if (!m.has(k)) m.set(k, { [campo]: k, ...extra(l), pago: 0, vencido: 0, m0: 0, m1: 0, m2: 0, depois: 0, aberto: 0 });
      return m.get(k);
    };
    for (const l of pagos) pega(l[campo], l).pago += l.valor;
    for (const l of abertos) { const it = pega(l[campo], l); it[balde(l)] += l.valor; it.aberto += l.valor; }
    return [...m.values()];
  }

  function renderAPagar() {
    const [b0, b1, b2] = baldes();
    const ajustaTitulos = (t) => {
      const cols = t.colunas.map((c) => ({ ...c }));
      cols.find((c) => c.chave === "m0").titulo = `Vence em ${rotuloMes(b0)}`;
      cols.find((c) => c.chave === "m1").titulo = `Vence em ${rotuloMes(b1)}`;
      cols.find((c) => c.chave === "m2").titulo = `Vence em ${rotuloMes(b2)}`;
      cols.find((c) => c.chave === "depois").titulo = `Depois de ${rotuloMes(b2)}`;
      return cols;
    };
    const ger = (l) => noGerencial(l);
    const pagosTd = doPeriodo(S.pagos.filter(ger));
    const abertosTd = S.abertos.filter(ger);
    T.apPlano.definir(linhasAP(pagosTd, abertosTd, "plano", () => ({})), ajustaTitulos(T.apPlano));

    const pagos = doPeriodo(pagosFiltro());
    const abertos = abertosFiltro();
    T.apConta.definir(linhasAP(pagos, abertos, "conta", (l) => ({ plano: l.plano, grupo: l.grupo })), ajustaTitulos(T.apConta));
    T.abertos.definir(abertos);

    const porBalde = (b) => soma(abertos.filter((l) => balde(l) === b));
    $("#kpis-apagar").innerHTML = [
      kpi({ rotulo: "Pago no período", valor: fmtCompacto(soma(pagos)), destaque: true, sub: nomePlano(), dica: fmtMoeda(soma(pagos)) }),
      kpi({ rotulo: "Total a pagar", valor: fmtCompacto(soma(abertos)), sub: `${fmtNumero(abertos.length)} títulos em aberto`, dica: fmtMoeda(soma(abertos)) }),
      kpi({ rotulo: "Vencido", valor: fmtCompacto(porBalde("vencido")),
        sub: porBalde("vencido") ? `<span class="status-critico">● ${fmtNumero(abertos.filter((l) => l.situacao === "Vencido").length)} títulos</span>` : `<span class="status-ok">● nada vencido</span>`,
        dica: fmtMoeda(porBalde("vencido")) }),
      kpi({ rotulo: `Vence em ${rotuloMes(b0, true)}`, valor: fmtCompacto(porBalde("m0")), sub: "a partir de hoje", dica: fmtMoeda(porBalde("m0")) }),
      kpi({ rotulo: `Vence em ${rotuloMes(b1, true)}`, valor: fmtCompacto(porBalde("m1")), sub: `depois: ${fmtCompacto(porBalde("m2") + porBalde("depois"))}`, dica: fmtMoeda(porBalde("m1")) }),
    ].join("");
  }

  // ------------------------------------------------------------------ Evolução mensal
  const CAMPOS_POR = {
    plano: { campo: "plano", titulo: "Plano de contas" },
    conta: { campo: "conta", titulo: "Conta contábil" },
    grupo: { campo: "grupo", titulo: "Grupo" },
    fornecedor: { campo: "fornecedor", titulo: "Fornecedor" },
  };

  function selComparar() {
    return compararOpcoes().map((m) => `<option value="${m}" ${m === S.comparar ? "selected" : ""}>${rotuloM(m)} x ${rotuloMes(somaMeses(m, -1))}</option>`).join("");
  }

  function renderEvolucao() {
    if (!S.dados) return;
    sujo.delete("evolucao");
    document.querySelectorAll("[data-evolucao-por]").forEach((b) => b.classList.toggle("ativo", b.dataset.evolucaoPor === S.evolucaoPor));
    document.querySelectorAll(".sel-comparar").forEach((s) => { s.innerHTML = selComparar(); });
    const lista = pagosFiltro();
    const { campo, titulo } = CAMPOS_POR[S.evolucaoPor];
    const todosMeses = S.meses.map((m) => m.chave);
    const mB = S.comparar, mA = somaMeses(mB, -1);

    graficoMensal($("#grafico-evolucao"), lista);
    renderMovimentos($("#evo-aumentos"), lista, campo, mA, mB, 6, true);
    renderMovimentos($("#evo-reducoes"), lista, campo, mA, mB, 6, false);
    $("#titulo-evo-aumentos").textContent = `Maiores aumentos · ${rotuloM(mB)} x ${rotuloMes(mA)}`;
    $("#titulo-evo-reducoes").textContent = `Maiores reduções · ${rotuloM(mB)} x ${rotuloMes(mA)}`;

    // tabela: valor de cada mês e variação para o mês anterior
    const mapa = new Map();
    const corte = diaHoje();
    for (const l of lista) {
      const k = l[campo];
      let it = mapa.get(k);
      if (!it) { it = { nome: k, plano: l.plano, grupo: l.grupo, _ant: 0 }; todosMeses.forEach((m) => { it[`v_${m}`] = 0; }); mapa.set(k, it); }
      it[`v_${l.mes}`] += l.valor;
      if (l.mes === somaMeses(S.mesAtual, -1) && Number(l.pagamento.slice(8, 10)) <= corte) it._ant += l.valor;
    }
    const linhas = [...mapa.values()];
    for (const it of linhas) {
      todosMeses.forEach((m, i) => {
        if (!i) return;
        const ant = parcial(m) ? it._ant : it[`v_${todosMeses[i - 1]}`];
        it[`d_${m}`] = variacao(it[`v_${m}`], ant);
      });
      const a = parcial(mB) ? it._ant : it[`v_${mA}`] || 0;
      it.difA = a; it.difB = it[`v_${mB}`] || 0;
      it.dif = it.difB - it.difA;
      it.difPct = variacao(it.difB, it.difA);
      it.total = mesesPeriodo().reduce((s, m) => s + it[`v_${m.chave}`], 0);
    }
    const cols = [{ chave: "nome", titulo, tipo: "texto", largura: 200, fmt: S.evolucaoPor === "plano" ? (v) => seloPlano(v) : undefined }];
    if (S.evolucaoPor === "conta" || S.evolucaoPor === "grupo") cols.push(colPlano);
    todosMeses.forEach((m, i) => {
      cols.push({ chave: `v_${m}`, titulo: `${rotuloM(m)}${i === 0 ? " (base)" : ""}`, tipo: "moeda", soma: true, classe: i === 0 ? "col-suave" : "" });
      if (i) cols.push({ chave: `d_${m}`, titulo: `Δ% ${rotuloM(m)}`, tipo: "var", classe: "col-var" });
    });
    cols.push({ chave: "dif", titulo: `Δ R$ ${rotuloM(mB)} x ${rotuloMes(mA)}`, tipo: "moeda", soma: true,
      fmt: (v) => `<b class="${v > 0.005 ? "txt-sobe" : v < -0.005 ? "txt-cai" : ""}">${v > 0 ? "+" : ""}${fmtMoeda(v)}</b>` });
    cols.push({ chave: "total", titulo: "Total no período", tipo: "moeda", soma: true });
    T.evolucao.o.subtitulo = "";
    T.evolucao.el.querySelector(".tabela-titulos p")?.remove();
    T.evolucao.el.querySelector(".tabela-titulos").insertAdjacentHTML("beforeend",
      `<p>Δ% = variação para o mês anterior (o primeiro mês é só a base). ${S.mesAtual >= S.meses[0].chave && S.mesAtual <= S.fim ? "* mês em andamento: comparado com o mesmo período do mês anterior." : ""}</p>`);
    T.evolucao.definir(linhas, cols);
  }

  // ------------------------------------------------------------------ Semanal
  function renderSemanal() {
    if (!S.dados) return;
    sujo.delete("semanal");
    document.querySelectorAll("[data-semanal-por]").forEach((b) => b.classList.toggle("ativo", b.dataset.semanalPor === S.semanalPor));
    const per = doPeriodo(pagosFiltro());
    const ini = `${S.inicio}-01`;
    const fimMes = parseISO(`${somaMeses(S.fim, 1)}-01`);
    fimMes.setDate(fimMes.getDate() - 1);
    const fim = dataISO(fimMes) < S.hoje ? dataISO(fimMes) : S.hoje;
    const semanas = [];
    for (let d = parseISO(inicioSemana(ini)); dataISO(d) <= fim; d.setDate(d.getDate() + 7)) {
      const seg = dataISO(d);
      const dom = new Date(d); dom.setDate(dom.getDate() + 6);
      const a = seg < ini ? ini : seg, b = dataISO(dom) > fim ? fim : dataISO(dom);
      semanas.push({ chave: seg, de: a, ate: b, n: numeroSemana(seg), cortada: a !== seg || b !== dataISO(dom) });
    }
    const rot = (s) => `${fmtData(s.de).slice(0, 5)}–${fmtData(s.ate).slice(0, 5)}`;

    // gráfico
    const planos = S.plano === TODOS ? PLANOS.filter((p) => per.some((l) => l.plano === p.chave)) : [PLANO[S.plano]];
    const series = planos.map((p) => ({ nome: p.nome, cor: cor(p.chave),
      valores: semanas.map((s) => soma(per.filter((l) => l.semana === s.chave && l.plano === p.chave))) }));
    const tot = semanas.map((s) => soma(per.filter((l) => l.semana === s.chave)));
    window.Graficos.barras($("#grafico-semanal"), {
      categorias: semanas.map((s) => fmtData(s.de).slice(0, 5)),
      series,
      parcial: new Set(semanas.map((s, i) => (s.cortada ? i : -1)).filter((i) => i >= 0)),
      rotuloAcessivel: "Pagamentos por semana",
      rotuloTopo: semanas.length <= 14 ? (i, t) => `<span class="rt-valor">${fmtCompacto(t)}</span>` : null,
      dica: (i) => `<b>Semana ${semanas[i].n} · ${rot(semanas[i])}</b>${semanas[i].cortada ? `<div class="dica-sub">semana incompleta no período</div>` : ""}
        ${series.length > 1 ? series.map((s) => `<div class="dica-linha"><i style="background:${s.cor}"></i>${esc(s.nome)}<span>${fmtMoeda(s.valores[i])}</span></div>`).join("") : ""}
        <div class="dica-linha total">Total<span>${fmtMoeda(tot[i])}</span></div>
        ${i ? `<div class="dica-sub">Semana anterior: ${fmtMoeda(tot[i - 1])} · ${fmtVar(variacao(tot[i], tot[i - 1]))}</div>` : ""}`,
    });
    const completas = semanas.map((s, i) => (s.cortada ? null : tot[i])).filter((v) => v != null);
    const maior = Math.max(...tot, 0), iMaior = tot.indexOf(maior);
    $("#kpis-semanal").innerHTML = [
      kpi({ rotulo: "Pago no período", valor: fmtCompacto(soma(per)), destaque: true, sub: `${semanas.length} semanas`, dica: fmtMoeda(soma(per)) }),
      kpi({ rotulo: "Média por semana completa", valor: completas.length ? fmtCompacto(completas.reduce((a, b) => a + b, 0) / completas.length) : "–", sub: `${completas.length} semanas completas` }),
      kpi({ rotulo: "Semana de maior pagamento", valor: fmtCompacto(maior), sub: iMaior >= 0 && semanas[iMaior] ? rot(semanas[iMaior]) : "" }),
      kpi({ rotulo: "Última semana", valor: fmtCompacto(tot[tot.length - 1] || 0),
        sub: tot.length > 1 ? `${fmtVar(variacao(tot[tot.length - 1], tot[tot.length - 2]))} vs. semana anterior${semanas[semanas.length - 1]?.cortada ? " (incompleta)" : ""}` : "" }),
    ].join("");

    // tabela
    const { campo, titulo } = CAMPOS_POR[S.semanalPor];
    const mapa = new Map();
    for (const l of per) {
      let it = mapa.get(l[campo]);
      if (!it) { it = { nome: l[campo], plano: l.plano, total: 0 }; semanas.forEach((s) => { it[`s_${s.chave}`] = 0; }); mapa.set(l[campo], it); }
      if (it[`s_${l.semana}`] !== undefined) it[`s_${l.semana}`] += l.valor;
      it.total += l.valor;
    }
    const linhas = [...mapa.values()];
    linhas.forEach((it) => { it.media = it.total / Math.max(1, semanas.length); });
    const cols = [{ chave: "nome", titulo, tipo: "texto", largura: 200, fmt: S.semanalPor === "plano" ? (v) => seloPlano(v) : undefined }];
    if (S.semanalPor !== "plano") cols.push(colPlano);
    semanas.forEach((s) => cols.push({ chave: `s_${s.chave}`, titulo: `S${s.n} · ${rot(s)}${s.cortada ? "*" : ""}`, tipo: "moeda", soma: true }));
    cols.push({ chave: "total", titulo: "Total", tipo: "moeda", soma: true });
    cols.push({ chave: "media", titulo: "Média por semana", tipo: "moeda" });
    T.semanal.definir(linhas, cols);
  }

  // ------------------------------------------------------------------ Fornecedores
  function renderFornecedores() {
    if (!S.dados) return;
    sujo.delete("fornecedores");
    document.querySelectorAll(".sel-comparar").forEach((s) => { s.innerHTML = selComparar(); });
    const lista = pagosFiltro();
    const per = doPeriodo(lista);
    const total = soma(per);
    const mB = S.comparar, mA = somaMeses(mB, -1);
    const vars = new Map(variacoesEntre(lista, "fornecedor", mA, mB).map((x) => [x.chave, x]));
    const grupos = [...agrupar(per, "fornecedor").values()].sort((a, b) => b.total - a.total);

    const principal = (linhas, campo) => {
      const m = agrupar(linhas, campo);
      return [...m.values()].sort((a, b) => b.total - a.total)[0]?.chave || "";
    };
    const linhas = grupos.map((x) => {
      const v = vars.get(x.chave) || { a: 0, b: 0, dif: 0, var: null };
      const datas = x.linhas.map((l) => l.pagamento).sort();
      return {
        fornecedor: x.chave, codigo: x.linhas[0].cod_fornecedor, n: x.n, total: x.total, pct: total ? x.total / total : null,
        media: x.total / x.n, conta: principal(x.linhas, "conta"), plano: principal(x.linhas, "plano"),
        contas: new Set(x.linhas.map((l) => l.conta)).size,
        ultimo: datas[datas.length - 1], a: v.a, b: v.b, dif: v.dif, var: v.var,
      };
    });
    T.fornecedores.definir(linhas, [
      { chave: "fornecedor", titulo: "Fornecedor", tipo: "texto", largura: 220 },
      { chave: "codigo", titulo: "Código", tipo: "numero", fmt: (v) => (v == null ? "" : String(v)) },
      { chave: "n", titulo: "Pagamentos", tipo: "numero", soma: true },
      { chave: "total", titulo: "Total pago", tipo: "moeda", soma: true },
      { chave: "pct", titulo: "% do total", tipo: "pct" },
      { chave: "media", titulo: "Média por pagamento", tipo: "moeda" },
      { chave: "conta", titulo: "Conta contábil principal", tipo: "texto", largura: 180 },
      { chave: "contas", titulo: "Nº de contas", tipo: "numero" },
      colPlano,
      { chave: "ultimo", titulo: "Último pagamento", tipo: "data" },
      { chave: "a", titulo: `${rotuloMes(mA)}${parcial(mB) ? " (mesmo período)" : ""}`, tipo: "moeda", soma: true },
      { chave: "b", titulo: rotuloM(mB), tipo: "moeda", soma: true },
      { chave: "var", titulo: `Δ% ${rotuloM(mB)} x ${rotuloMes(mA)}`, tipo: "var" },
    ]);

    window.Graficos.ranking($("#rk-fornecedores-aba"), grupos.slice(0, 12).map((x) => ({
      rotulo: x.chave, valor: x.total, cor: corAtual(), sub: `${x.n} pagamentos · ${principal(x.linhas, "conta")}`,
    })), { total, aoClicar: (it) => irParaPagamentos({ fornecedor: [it.rotulo] }) });
    renderMovimentos($("#forn-aumentos"), lista, "fornecedor", mA, mB, 8, true);
    $("#titulo-forn-aumentos").textContent = `Maiores aumentos · ${rotuloM(mB)} x ${rotuloMes(mA)}`;

    const top10 = soma(grupos.slice(0, 10), (x) => x.total);
    $("#kpis-fornecedores").innerHTML = [
      kpi({ rotulo: "Fornecedores pagos", valor: fmtNumero(grupos.length), destaque: true, sub: nomePlano() }),
      kpi({ rotulo: "Maior fornecedor", valor: grupos[0] ? fmtCompacto(grupos[0].total) : "–", sub: grupos[0] ? esc(grupos[0].chave) : "" }),
      kpi({ rotulo: "Concentração nos 10 maiores", valor: fmtPct(total ? top10 / total : null), sub: `${fmtCompacto(top10)} de ${fmtCompacto(total)}` }),
      kpi({ rotulo: "Média por fornecedor", valor: grupos.length ? fmtCompacto(total / grupos.length) : "–", sub: "no período" }),
    ].join("");
  }

  // usado pela aba Contas contábeis (cadastro.js)
  const Painel = {
    S, PLANOS, PLANO, cor, chaveConta, definirCadastro, aoMudarCadastro, doPeriodo, irParaPagamentos,
    periodoTexto: () => `${rotuloMes(S.inicio, true)} a ${rotuloMes(S.fim, true)}`,
  };

  document.addEventListener("DOMContentLoaded", iniciar);
})();
