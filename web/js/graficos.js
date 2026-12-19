/* Gráficos em SVG/HTML puro: barras verticais (simples ou empilhadas) e barras horizontais.
   Cada marca tem dica (tooltip) ao passar o mouse. Sem bibliotecas externas. */
(function () {
  const { esc, fmtMoeda, fmtCompacto, fmtPct } = window.U;
  const NS = "http://www.w3.org/2000/svg";

  // ---------------------------------------------------------- dica (tooltip)
  let dica;
  function mostrarDica(html, x, y) {
    if (!dica) {
      dica = document.createElement("div");
      dica.className = "dica-grafico";
      dica.setAttribute("role", "tooltip");
      document.body.appendChild(dica);
    }
    dica.innerHTML = html;
    dica.classList.add("visivel");
    const w = dica.offsetWidth, h = dica.offsetHeight;
    const vw = document.documentElement.clientWidth;
    let left = x + 14, top = y - h - 12;
    if (left + w > vw - 8) left = x - w - 14;
    if (top < 8) top = y + 16;
    dica.style.left = `${left + window.scrollX}px`;
    dica.style.top = `${top + window.scrollY}px`;
  }
  function esconderDica() { if (dica) dica.classList.remove("visivel"); }

  function svg(tag, attrs = {}) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    return e;
  }

  /** Escala "redonda" para o eixo Y. */
  function escala(max, n = 4) {
    if (max <= 0) return { max: 1, passos: [0, 1] };
    const bruto = max / n;
    const mag = 10 ** Math.floor(Math.log10(bruto));
    const passo = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((p) => p >= bruto);
    const topo = Math.ceil(max / passo) * passo;
    const passos = [];
    for (let v = 0; v <= topo + passo / 2; v += passo) passos.push(v);
    return { max: topo, passos };
  }

  /** Retângulo com cantos de cima arredondados (ponta da barra), base reta. */
  function barraPath(x, y, w, h, r) {
    r = Math.min(r, w / 2, h);
    if (h <= 0) return "";
    return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
  }

  function legenda(series) {
    if (series.length < 2) return "";
    return `<div class="legenda">${series.map((s) => `<span><i style="background:${s.cor}"></i>${esc(s.nome)}</span>`).join("")}</div>`;
  }

  /**
   * Barras verticais.
   * opts: { categorias: [rotulo], series: [{nome, cor, valores: []}], empilhado: true,
   *         rotuloTopo(i, total) -> html|"", parcial: Set(i), dica(i) -> html, aoClicar(i), altura }
   */
  function barras(el, opts) {
    el._opts = opts;
    if (!el._obs) {
      el._obs = new ResizeObserver(() => {
        if (el._largura !== el.clientWidth) desenharBarras(el);
      });
      el._obs.observe(el);
    }
    desenharBarras(el);
  }

  function desenharBarras(el) {
    const o = el._opts;
    const largura = el.clientWidth || 600;
    el._largura = largura;
    const altura = o.altura || 280;
    const m = { t: 34, r: 8, b: 30, l: 62 };
    const n = o.categorias.length;
    const totais = o.categorias.map((_, i) => o.series.reduce((a, s) => a + Math.max(0, s.valores[i] || 0), 0));
    const { max, passos } = escala(Math.max(...totais, 0));
    const ih = altura - m.t - m.b, iw = largura - m.l - m.r;
    const banda = iw / Math.max(n, 1);
    const bw = Math.max(6, Math.min(64, banda * 0.62));
    const y = (v) => m.t + ih - (v / max) * ih;

    el.innerHTML = legenda(o.series);
    if (!n || !totais.some((t) => t > 0)) {
      el.insertAdjacentHTML("beforeend", `<div class="grafico-vazio" style="height:${altura}px">Sem pagamentos no período.</div>`);
      return;
    }
    const s = svg("svg", { viewBox: `0 0 ${largura} ${altura}`, width: largura, height: altura, class: "grafico-svg", role: "img",
      "aria-label": o.rotuloAcessivel || "Gráfico de barras" });

    // grade e eixo Y
    for (const p of passos) {
      s.appendChild(svg("line", { x1: m.l, x2: largura - m.r, y1: y(p), y2: y(p), class: p === 0 ? "eixo" : "grade" }));
      const t = svg("text", { x: m.l - 8, y: y(p) + 4, "text-anchor": "end", class: "rotulo-eixo" });
      t.textContent = fmtCompacto(p).replace("R$ ", "");
      s.appendChild(t);
    }

    const passoRotulo = Math.ceil(n / Math.max(1, Math.floor(iw / 64))); // evita rótulos encavalados
    o.categorias.forEach((cat, i) => {
      const cx = m.l + banda * i + banda / 2;
      const x = cx - bw / 2;
      const g = svg("g", { class: `barra-grupo${o.parcial && o.parcial.has(i) ? " parcial" : ""}` });
      let base = 0;
      const visiveis = o.series.map((se) => Math.max(0, se.valores[i] || 0));
      const ultima = visiveis.map((v, k) => (v > 0 ? k : -1)).reduce((a, b) => Math.max(a, b), -1);
      o.series.forEach((se, k) => {
        const v = visiveis[k];
        if (v <= 0) return;
        const y0 = y(base + v), y1 = y(base);
        const gap = base > 0 ? 2 : 0; // espaço de 2px entre segmentos
        const h = Math.max(0, y1 - y0 - gap);
        const d = k === ultima ? barraPath(x, y0, bw, h, 4) : `M${x},${y0} H${x + bw} V${y0 + h} H${x} Z`;
        if (d) g.appendChild(svg("path", { d, fill: se.cor, class: "barra" }));
        base += v;
      });
      if (o.rotuloTopo) {
        const html = o.rotuloTopo(i, totais[i]);
        if (html) {
          const fo = svg("foreignObject", { x: cx - 60, y: y(totais[i]) - 32, width: 120, height: 30 });
          fo.innerHTML = `<div xmlns="http://www.w3.org/1999/xhtml" class="rotulo-topo">${html}</div>`;
          g.appendChild(fo);
        }
      }
      if (i % passoRotulo === 0) {
        const t = svg("text", { x: cx, y: altura - 10, "text-anchor": "middle", class: "rotulo-eixo" });
        t.textContent = cat;
        g.appendChild(t);
      }
      // área de toque maior que a barra
      const alvo = svg("rect", { x: m.l + banda * i, y: m.t, width: banda, height: ih, class: "alvo" });
      alvo.addEventListener("mousemove", (e) => {
        g.classList.add("hover");
        mostrarDica(o.dica ? o.dica(i) : `<b>${esc(cat)}</b><br>${fmtMoeda(totais[i])}`, e.clientX, e.clientY);
      });
      alvo.addEventListener("mouseleave", () => { g.classList.remove("hover"); esconderDica(); });
      if (o.aoClicar) {
        alvo.style.cursor = "pointer";
        alvo.addEventListener("click", () => { esconderDica(); o.aoClicar(i); });
      }
      g.appendChild(alvo);
      s.appendChild(g);
    });
    el.appendChild(s);
  }

  /**
   * Barras horizontais (ranking). itens: [{rotulo, valor, cor, sub}], aoClicar(item)
   */
  function ranking(el, itens, { aoClicar, total, vazio = "Sem pagamentos no período." } = {}) {
    if (!itens.length) { el.innerHTML = `<div class="grafico-vazio">${vazio}</div>`; return; }
    const max = Math.max(...itens.map((i) => i.valor), 1);
    el.innerHTML = `<ol class="ranking">${itens.map((it, k) => `
      <li data-k="${k}" ${aoClicar ? `class="clicavel" tabindex="0" title="Ver os pagamentos"` : ""}>
        <div class="rk-linha">
          <span class="rk-rotulo">${esc(it.rotulo)}</span>
          <span class="rk-valor">${fmtCompacto(it.valor)}${total ? `<small>${fmtPct(it.valor / total)}</small>` : ""}</span>
        </div>
        <div class="rk-trilho"><div class="rk-barra" style="width:${Math.max(0.5, (it.valor / max) * 100)}%;background:${it.cor}"></div></div>
      </li>`).join("")}</ol>`;
    el.querySelectorAll("li").forEach((li) => {
      const it = itens[Number(li.dataset.k)];
      li.addEventListener("mousemove", (e) => mostrarDica(
        `<b>${esc(it.rotulo)}</b><br>${fmtMoeda(it.valor)}${total ? ` · ${fmtPct(it.valor / total)} do total` : ""}${it.sub ? `<br><span class="dica-sub">${esc(it.sub)}</span>` : ""}`,
        e.clientX, e.clientY));
      li.addEventListener("mouseleave", esconderDica);
      if (aoClicar) {
        li.addEventListener("click", () => { esconderDica(); aoClicar(it); });
        li.addEventListener("keydown", (e) => { if (e.key === "Enter") aoClicar(it); });
      }
    });
  }

  /** Barra única 100% dividida (composição). partes: [{nome, valor, cor, chave}] */
  function composicao(el, partes, { aoClicar, selecionada } = {}) {
    const total = partes.reduce((a, p) => a + p.valor, 0) || 1;
    el.innerHTML = `
      <div class="composicao-barra">${partes.filter((p) => p.valor > 0).map((p) => `
        <button type="button" data-chave="${esc(p.chave)}" class="${selecionada && selecionada !== p.chave ? "apagada" : ""}"
          style="flex:${p.valor / total};background:${p.cor}" aria-label="${esc(p.nome)}: ${fmtPct(p.valor / total)}"></button>`).join("")}
      </div>
      <div class="composicao-legenda">${partes.map((p) => `
        <button type="button" data-chave="${esc(p.chave)}" class="${selecionada === p.chave ? "ativo" : ""}">
          <i style="background:${p.cor}"></i>
          <span class="cl-nome">${esc(p.nome)}</span>
          <span class="cl-valor">${fmtCompacto(p.valor)}</span>
          <span class="cl-pct">${fmtPct(p.valor / total)}</span>
        </button>`).join("")}
      </div>`;
    el.querySelectorAll(".composicao-barra button").forEach((b) => {
      const p = partes.find((x) => x.chave === b.dataset.chave);
      b.addEventListener("mousemove", (e) => mostrarDica(`<b>${esc(p.nome)}</b><br>${fmtMoeda(p.valor)} · ${fmtPct(p.valor / total)}`, e.clientX, e.clientY));
      b.addEventListener("mouseleave", esconderDica);
    });
    if (aoClicar) el.querySelectorAll("button[data-chave]").forEach((b) => b.addEventListener("click", () => { esconderDica(); aoClicar(b.dataset.chave); }));
  }

  window.Graficos = { barras, ranking, composicao, esconderDica };
})();
