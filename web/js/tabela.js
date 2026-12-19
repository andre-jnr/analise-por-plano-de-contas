/* Tabela com filtros por coluna no estilo do Excel, busca geral, ordenação, paginação,
   linha de total e exportação para .xlsx.

   new Tabela(elemento, {
     titulo, subtitulo, arquivo,            // cabeçalho e nome do arquivo exportado
     colunas: [{ chave, titulo, tipo, soma, valor(l), fmt(v, l), classe, largura, semFiltro }],
     ordem: { chave, dir: "desc" | "asc" },
     porPagina: 50, aoClicar(linha), dica: "texto do clique"
   })
   tipos: texto | numero | moeda | data | pct | var
*/
(function () {
  const { esc, fmtMoeda, fmtNumero, fmtPct, fmtVar, fmtData, simplifica } = window.U;
  const NUMERICOS = new Set(["numero", "moeda", "pct", "var"]);
  const MAX_LISTA = 400;
  let popoverAberto = null;

  function fmtPadrao(tipo, v) {
    if (v == null || v === "") return tipo === "texto" ? "" : "–";
    switch (tipo) {
      case "moeda": return fmtMoeda(v);
      case "numero": return fmtNumero(v);
      case "pct": return fmtPct(v);
      case "var": return fmtVar(v);
      case "data": return fmtData(v);
      default: return esc(v);
    }
  }

  function textoValor(tipo, v) { // texto da lista de valores do filtro
    if (v == null || v === "") return "(Vazias)";
    switch (tipo) {
      case "moeda": return fmtMoeda(v);
      case "numero": return fmtNumero(v);
      case "pct": case "var": return fmtPct(v);
      case "data": return fmtData(v);
      default: return String(v);
    }
  }

  function fecharPopover() {
    if (popoverAberto) {
      popoverAberto.remove();
      popoverAberto = null;
      document.removeEventListener("mousedown", cliqueFora, true);
      window.removeEventListener("resize", fecharPopover);
    }
  }
  function cliqueFora(e) {
    if (popoverAberto && !popoverAberto.contains(e.target) && !e.target.closest(".th-filtro")) fecharPopover();
  }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") fecharPopover(); });

  class Tabela {
    constructor(el, opcoes) {
      this.el = el;
      this.o = { porPagina: 50, ...opcoes };
      this.colunas = opcoes.colunas || [];
      this.linhas = [];
      this._textos = new WeakMap();
      this.filtros = {}; // chave -> { valores: Set|null, min, max }
      this.busca = "";
      this.ordem = opcoes.ordem ? { ...opcoes.ordem } : null;
      this.pagina = 0;
      this.porPagina = this.o.porPagina;
      this._montar();
    }

    // ---------------------------------------------------------- API
    /** manterPagina: continua na mesma página (ex.: depois de editar uma linha). */
    definir(linhas, colunas, { manterPagina = false } = {}) {
      if (colunas) {
        this.colunas = colunas;
        const chaves = new Set(colunas.map((c) => c.chave));
        for (const k of Object.keys(this.filtros)) if (!chaves.has(k)) delete this.filtros[k];
        if (this.ordem && !chaves.has(this.ordem.chave)) this.ordem = this.o.ordem ? { ...this.o.ordem } : null;
      }
      this.linhas = linhas || [];
      this._textos = new WeakMap(); // texto de busca de cada linha
      if (!manterPagina) this.pagina = 0;
      this.render();
    }

    /** Filtra uma coluna por uma lista de valores (null limpa). */
    filtrarColuna(chave, valores) {
      if (valores == null) delete this.filtros[chave];
      else this.filtros[chave] = { valores: new Set(valores.map((v) => this._chaveValor(v))) };
      this.pagina = 0;
      this.render();
    }

    limparFiltros() {
      this.filtros = {};
      this.busca = "";
      this.elBusca.value = "";
      this.pagina = 0;
      this.render();
    }

    // ---------------------------------------------------------- estrutura
    _montar() {
      this.el.classList.add("tabela-card");
      this.el.innerHTML = `
        <div class="tabela-topo">
          <div class="tabela-titulos">
            <h3>${esc(this.o.titulo || "")}</h3>
            ${this.o.subtitulo ? `<p>${this.o.subtitulo}</p>` : ""}
          </div>
          <div class="tabela-acoes">
            <label class="busca">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.5 4a6.5 6.5 0 0 1 5.2 10.4l4 4-1.4 1.4-4-4A6.5 6.5 0 1 1 10.5 4Zm0 2a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Z"/></svg>
              <input type="search" placeholder="Pesquisar na tabela" aria-label="Pesquisar na tabela">
            </label>
            <button type="button" class="btn btn-fantasma limpar" hidden>Limpar filtros</button>
            <button type="button" class="btn btn-excel exportar" title="Baixar o que está na tabela (com os filtros) em Excel">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v10.6l3.3-3.3 1.4 1.4L12 16.4l-4.7-4.7 1.4-1.4 3.3 3.3V3h2ZM5 19h14v2H5v-2Z"/></svg>
              Excel
            </button>
          </div>
        </div>
        <div class="tabela-chips"></div>
        <div class="tabela-rolagem"><table><thead></thead><tbody></tbody><tfoot></tfoot></table></div>
        <div class="tabela-rodape">
          <span class="contagem"></span>
          <div class="paginacao"></div>
        </div>`;
      this.elBusca = this.el.querySelector("input[type=search]");
      this.elChips = this.el.querySelector(".tabela-chips");
      this.thead = this.el.querySelector("thead");
      this.tbody = this.el.querySelector("tbody");
      this.tfoot = this.el.querySelector("tfoot");
      this.elContagem = this.el.querySelector(".contagem");
      this.elPaginacao = this.el.querySelector(".paginacao");
      this.btnLimpar = this.el.querySelector(".limpar");

      let t;
      this.elBusca.addEventListener("input", () => {
        clearTimeout(t);
        t = setTimeout(() => { this.busca = simplifica(this.elBusca.value.trim()); this.pagina = 0; this.render(); }, 180);
      });
      this.btnLimpar.addEventListener("click", () => this.limparFiltros());
      this.el.querySelector(".exportar").addEventListener("click", (e) => this._exportar(e.currentTarget));

      this.thead.addEventListener("click", (e) => {
        const bf = e.target.closest(".th-filtro");
        if (bf) { e.stopPropagation(); this._abrirFiltro(bf.dataset.chave, bf); return; }
        const th = e.target.closest("th[data-chave]");
        if (th) this._ordenar(th.dataset.chave);
      });
      this.tbody.addEventListener("click", (e) => {
        if (e.target.closest("select, input, button, a, label")) return; // controles dentro da célula
        const tr = e.target.closest("tr[data-i]");
        if (tr && this.o.aoClicar) this.o.aoClicar(this._pagina[Number(tr.dataset.i)]);
      });
      this.elChips.addEventListener("click", (e) => {
        const b = e.target.closest("[data-tirar]");
        if (b) { delete this.filtros[b.dataset.tirar]; this.pagina = 0; this.render(); }
      });
      this.elPaginacao.addEventListener("click", (e) => {
        const b = e.target.closest("[data-pag]");
        if (b && !b.disabled) { this.pagina = Number(b.dataset.pag); this.render(); }
      });
      this.elPaginacao.addEventListener("change", (e) => {
        if (e.target.matches("select")) { this.porPagina = Number(e.target.value); this.pagina = 0; this.render(); }
      });
    }

    // ---------------------------------------------------------- dados
    _valor(col, l) { return col.valor ? col.valor(l) : l[col.chave]; }
    _chaveValor(v) { return v == null ? "" : String(v); }

    _passaBusca(l) {
      if (!this.busca) return true;
      let txt = this._textos.get(l);
      if (txt === undefined) {
        txt = simplifica(this.colunas.map((c) => {
          const v = this._valor(c, l);
          return c.tipo === "data" ? fmtData(v) : c.tipo === "moeda" ? `${v} ${fmtMoeda(v)}` : v;
        }).join(" | "));
        this._textos.set(l, txt);
      }
      return txt.includes(this.busca);
    }

    _passaColuna(col, l, f) {
      const v = this._valor(col, l);
      if (f.valores && !f.valores.has(this._chaveValor(v))) return false;
      if (f.min != null && f.min !== "" && (v == null || v < f.min)) return false;
      if (f.max != null && f.max !== "" && (v == null || v > f.max)) return false;
      return true;
    }

    _filtradas(ignorar) {
      const ativos = this.colunas.filter((c) => this.filtros[c.chave] && c.chave !== ignorar);
      return this.linhas.filter((l) => this._passaBusca(l) && ativos.every((c) => this._passaColuna(c, l, this.filtros[c.chave])));
    }

    _ordenadas(lista) {
      if (!this.ordem) return lista;
      const col = this.colunas.find((c) => c.chave === this.ordem.chave);
      if (!col) return lista;
      const dir = this.ordem.dir === "asc" ? 1 : -1;
      const num = NUMERICOS.has(col.tipo);
      return [...lista].sort((a, b) => {
        const va = this._valor(col, a), vb = this._valor(col, b);
        if (va == null || va === "") return 1;
        if (vb == null || vb === "") return -1;
        if (num) return (va - vb) * dir;
        return String(va).localeCompare(String(vb), "pt-BR", { numeric: true }) * dir;
      });
    }

    _ordenar(chave) {
      const col = this.colunas.find((c) => c.chave === chave);
      if (this.ordem && this.ordem.chave === chave) this.ordem.dir = this.ordem.dir === "asc" ? "desc" : "asc";
      else this.ordem = { chave, dir: NUMERICOS.has(col.tipo) ? "desc" : "asc" };
      this.render();
    }

    // ---------------------------------------------------------- desenho
    render() {
      const filtradas = this._ordenadas(this._filtradas());
      this.atuais = filtradas;
      const total = filtradas.length;
      const paginas = Math.max(1, Math.ceil(total / (this.porPagina || total || 1)));
      if (this.pagina >= paginas) this.pagina = paginas - 1;
      const ini = this.porPagina ? this.pagina * this.porPagina : 0;
      this._pagina = this.porPagina ? filtradas.slice(ini, ini + this.porPagina) : filtradas;

      // cabeçalho
      this.thead.innerHTML = `<tr>${this.colunas.map((c) => {
        const f = this.filtros[c.chave];
        const ord = this.ordem && this.ordem.chave === c.chave ? (this.ordem.dir === "asc" ? "▲" : "▼") : "";
        return `<th data-chave="${esc(c.chave)}" class="${NUMERICOS.has(c.tipo) ? "num" : ""} ${c.classe || ""}"
                   ${c.largura ? `style="min-width:${c.largura}px"` : ""} aria-sort="${ord ? (ord === "▲" ? "ascending" : "descending") : "none"}">
          <div class="th-conteudo">
            <span class="th-titulo">${esc(c.titulo)}<span class="th-ordem">${ord}</span></span>
            ${c.semFiltro ? "" : `<button type="button" class="th-filtro ${f ? "ativo" : ""}" data-chave="${esc(c.chave)}"
               title="Filtrar ${esc(c.titulo)}" aria-label="Filtrar ${esc(c.titulo)}">
               <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16l-6.2 7.4V19l-3.6-1.8v-4.8L4 5Z"/></svg></button>`}
          </div></th>`;
      }).join("")}</tr>`;

      // corpo
      if (!total) {
        this.tbody.innerHTML = `<tr class="vazio"><td colspan="${this.colunas.length}">${this.linhas.length ? "Nenhuma linha com esses filtros." : (this.o.vazio || "Sem dados no período.")}</td></tr>`;
      } else {
        const clicavel = this.o.aoClicar ? ` class="clicavel" title="${esc(this.o.dica || "Ver os pagamentos")}"` : "";
        this.tbody.innerHTML = this._pagina.map((l, i) => `<tr data-i="${i}"${clicavel}>${this.colunas.map((c) => {
          const v = this._valor(c, l);
          const html = c.fmt ? c.fmt(v, l) : fmtPadrao(c.tipo || "texto", v);
          return `<td class="${NUMERICOS.has(c.tipo) ? "num" : ""} ${c.tipo === "data" ? "data" : ""} ${c.classe || ""}">${html}</td>`;
        }).join("")}</tr>`).join("");
      }

      // total
      if (this.colunas.some((c) => c.soma) && total) {
        this.tfoot.innerHTML = `<tr>${this.colunas.map((c, j) => {
          if (c.soma) {
            const s = filtradas.reduce((a, l) => a + (Number(this._valor(c, l)) || 0), 0);
            return `<td class="num">${c.tipo === "numero" ? fmtNumero(s) : fmtMoeda(s)}</td>`;
          }
          if (c.totalFmt) return `<td class="num">${c.totalFmt(filtradas)}</td>`;
          return j === 0 ? `<td>Total</td>` : "<td></td>";
        }).join("")}</tr>`;
      } else this.tfoot.innerHTML = "";

      // chips dos filtros ativos
      const chips = this.colunas.filter((c) => this.filtros[c.chave]).map((c) => {
        const f = this.filtros[c.chave];
        let desc = "";
        if (f.valores) {
          const vs = [...f.valores];
          desc = vs.length === 1 ? textoValor(c.tipo, vs[0] === "" ? null : (NUMERICOS.has(c.tipo) ? Number(vs[0]) : vs[0])) : `${vs.length} valores`;
        }
        if (f.min != null && f.min !== "") desc += `${desc ? ", " : ""}≥ ${textoValor(c.tipo, f.min)}`;
        if (f.max != null && f.max !== "") desc += `${desc ? ", " : ""}≤ ${textoValor(c.tipo, f.max)}`;
        return `<span class="chip"><b>${esc(c.titulo)}:</b> ${esc(desc)}<button type="button" data-tirar="${esc(c.chave)}" aria-label="Tirar filtro de ${esc(c.titulo)}">×</button></span>`;
      });
      this.elChips.innerHTML = chips.join("");
      this.elChips.hidden = !chips.length;
      this.btnLimpar.hidden = !chips.length && !this.busca;

      // rodapé
      this.elContagem.textContent = total === this.linhas.length
        ? `${fmtNumero(total)} linha${total === 1 ? "" : "s"}`
        : `${fmtNumero(total)} de ${fmtNumero(this.linhas.length)} linhas`;
      const opcoes = [25, 50, 100, 500, 0].map((n) => `<option value="${n}" ${n === this.porPagina ? "selected" : ""}>${n || "Todas"}</option>`).join("");
      this.elPaginacao.innerHTML = `
        <label>Linhas por página <select>${opcoes}</select></label>
        ${paginas > 1 ? `
          <button type="button" class="btn-pag" data-pag="0" ${this.pagina === 0 ? "disabled" : ""} aria-label="Primeira página">«</button>
          <button type="button" class="btn-pag" data-pag="${this.pagina - 1}" ${this.pagina === 0 ? "disabled" : ""} aria-label="Página anterior">‹</button>
          <span>${this.pagina + 1} de ${paginas}</span>
          <button type="button" class="btn-pag" data-pag="${this.pagina + 1}" ${this.pagina >= paginas - 1 ? "disabled" : ""} aria-label="Próxima página">›</button>
          <button type="button" class="btn-pag" data-pag="${paginas - 1}" ${this.pagina >= paginas - 1 ? "disabled" : ""} aria-label="Última página">»</button>` : ""}`;
    }

    // ---------------------------------------------------------- filtro da coluna (popover)
    _abrirFiltro(chave, botao) {
      const jaAberto = popoverAberto && popoverAberto.dataset.chave === chave && popoverAberto._tabela === this;
      fecharPopover();
      if (jaAberto) return;
      const col = this.colunas.find((c) => c.chave === chave);
      const tipo = col.tipo || "texto";
      const num = NUMERICOS.has(tipo);
      const atual = this.filtros[chave] || {};

      // valores possíveis considerando os outros filtros (como no Excel)
      const contagem = new Map();
      for (const l of this._filtradas(chave)) {
        const v = this._valor(col, l);
        const k = this._chaveValor(v);
        const item = contagem.get(k);
        if (item) item.n++;
        else contagem.set(k, { k, v, n: 1, txt: textoValor(tipo, v) });
      }
      const itens = [...contagem.values()].sort((a, b) => {
        if (a.k === "") return 1;
        if (b.k === "") return -1;
        if (num) return a.v - b.v;
        if (tipo === "data") return a.k < b.k ? -1 : 1;
        return a.txt.localeCompare(b.txt, "pt-BR", { numeric: true });
      });
      const marcados = new Set(atual.valores ? [...atual.valores] : itens.map((i) => i.k));

      const pop = document.createElement("div");
      pop.className = "popover-filtro";
      pop.dataset.chave = chave;
      pop._tabela = this;
      const tipoInput = tipo === "data" ? "date" : "number";
      pop.innerHTML = `
        <div class="pf-ordem">
          <button type="button" data-ord="asc">${num ? "Menor → maior" : tipo === "data" ? "Mais antiga → recente" : "Classificar A → Z"}</button>
          <button type="button" data-ord="desc">${num ? "Maior → menor" : tipo === "data" ? "Mais recente → antiga" : "Classificar Z → A"}</button>
        </div>
        ${num || tipo === "data" ? `
        <div class="pf-faixa">
          <label>De <input type="${tipoInput}" step="any" class="pf-min" value="${atual.min ?? ""}"></label>
          <label>Até <input type="${tipoInput}" step="any" class="pf-max" value="${atual.max ?? ""}"></label>
        </div>` : ""}
        <input type="search" class="pf-busca" placeholder="Pesquisar valores" aria-label="Pesquisar valores">
        <label class="pf-todos"><input type="checkbox"> <span>(Selecionar tudo)</span></label>
        <div class="pf-lista" role="group"></div>
        <div class="pf-botoes">
          <button type="button" class="btn btn-fantasma pf-limpar">Limpar</button>
          <button type="button" class="btn btn-primario pf-ok">Aplicar</button>
        </div>`;
      document.body.appendChild(pop);
      popoverAberto = pop;

      const r = botao.getBoundingClientRect();
      const larg = 300;
      pop.style.left = `${Math.max(8, Math.min(window.scrollX + r.right - larg, window.scrollX + document.documentElement.clientWidth - larg - 8))}px`;
      pop.style.top = `${window.scrollY + r.bottom + 6}px`;

      const lista = pop.querySelector(".pf-lista");
      const busca = pop.querySelector(".pf-busca");
      const todos = pop.querySelector(".pf-todos input");
      let visiveis = itens;

      const desenhar = () => {
        const termo = simplifica(busca.value.trim());
        visiveis = termo ? itens.filter((i) => simplifica(i.txt).includes(termo)) : itens;
        const mostra = visiveis.slice(0, MAX_LISTA);
        lista.innerHTML = mostra.map((i, n) => `<label><input type="checkbox" data-n="${n}" ${marcados.has(i.k) ? "checked" : ""}>
            <span class="pf-txt">${esc(i.txt)}</span><span class="pf-n">${fmtNumero(i.n)}</span></label>`).join("")
          + (visiveis.length > MAX_LISTA ? `<p class="pf-mais">+ ${fmtNumero(visiveis.length - MAX_LISTA)} valores. Refine a pesquisa.</p>` : "")
          + (!visiveis.length ? `<p class="pf-mais">Nenhum valor encontrado.</p>` : "");
        lista._mostra = mostra;
        const nMarc = visiveis.filter((i) => marcados.has(i.k)).length;
        todos.checked = nMarc === visiveis.length && nMarc > 0;
        todos.indeterminate = nMarc > 0 && nMarc < visiveis.length;
      };
      desenhar();

      busca.addEventListener("input", () => {
        // como no Excel: ao pesquisar, ficam marcados só os valores encontrados
        const termo = simplifica(busca.value.trim());
        if (termo) {
          marcados.clear();
          itens.filter((i) => simplifica(i.txt).includes(termo)).forEach((i) => marcados.add(i.k));
        } else if (!atual.valores) itens.forEach((i) => marcados.add(i.k));
        desenhar();
      });
      lista.addEventListener("change", (e) => {
        const i = lista._mostra[Number(e.target.dataset.n)];
        if (e.target.checked) marcados.add(i.k); else marcados.delete(i.k);
        const nMarc = visiveis.filter((x) => marcados.has(x.k)).length;
        todos.checked = nMarc === visiveis.length;
        todos.indeterminate = nMarc > 0 && nMarc < visiveis.length;
      });
      todos.addEventListener("change", () => {
        visiveis.forEach((i) => (todos.checked ? marcados.add(i.k) : marcados.delete(i.k)));
        desenhar();
      });
      pop.querySelectorAll("[data-ord]").forEach((b) => b.addEventListener("click", () => {
        this.ordem = { chave, dir: b.dataset.ord };
        fecharPopover();
        this.render();
      }));
      pop.querySelector(".pf-limpar").addEventListener("click", () => {
        delete this.filtros[chave];
        fecharPopover();
        this.pagina = 0;
        this.render();
      });
      const aplicar = () => {
        const f = {};
        const todosMarcados = itens.every((i) => marcados.has(i.k));
        if (!todosMarcados) f.valores = new Set(marcados);
        const mi = pop.querySelector(".pf-min"), ma = pop.querySelector(".pf-max");
        if (mi && mi.value !== "") f.min = tipo === "data" ? mi.value : Number(mi.value);
        if (ma && ma.value !== "") f.max = tipo === "data" ? ma.value : Number(ma.value);
        if (Object.keys(f).length) this.filtros[chave] = f; else delete this.filtros[chave];
        fecharPopover();
        this.pagina = 0;
        this.render();
      };
      pop.querySelector(".pf-ok").addEventListener("click", aplicar);
      pop.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); aplicar(); } });
      setTimeout(() => {
        document.addEventListener("mousedown", cliqueFora, true);
        window.addEventListener("resize", fecharPopover);
      });
      busca.focus();
    }

    // ---------------------------------------------------------- exportação
    async _exportar(botao) {
      const linhas = this.atuais || [];
      if (!linhas.length) { U.aviso("Não há linhas para exportar.", "erro"); return; }
      const cols = this.colunas.filter((c) => !c.semExportar);
      botao.disabled = true;
      botao.classList.add("carregando");
      try {
        const sub = typeof this.o.subtituloExport === "function" ? this.o.subtituloExport() : (this.o.subtituloExport || "");
        await U.exportarExcel({
          titulo: this.o.titulo,
          subtitulo: sub,
          arquivo: typeof this.o.arquivo === "function" ? this.o.arquivo() : (this.o.arquivo || this.o.titulo),
          colunas: cols.map((c) => ({ titulo: c.titulo, tipo: c.tipo || "texto", soma: !!c.soma })),
          linhas: linhas.map((l) => cols.map((c) => {
            const v = c.exportar ? c.exportar(l) : this._valor(c, l);
            return v === undefined ? null : v;
          })),
        });
        U.aviso("Planilha baixada.", "ok");
      } catch (e) {
        U.aviso(e.message, "erro");
      } finally {
        botao.disabled = false;
        botao.classList.remove("carregando");
      }
    }
  }

  window.Tabela = Tabela;
})();
