/* Utilitários: formatação, datas, chamadas à API e exportação para o Excel. */
(function () {
  const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  const numero = new Intl.NumberFormat("pt-BR");
  const dec1 = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const MESES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
  const MESES_LONGOS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto",
    "setembro", "outubro", "novembro", "dezembro"];

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function fmtMoeda(v) { return v == null || isNaN(v) ? "–" : moeda.format(v); }
  function fmtNumero(v) { return v == null || isNaN(v) ? "–" : numero.format(v); }

  /** R$ 1,2 mi / R$ 234,5 mil / R$ 980 */
  function fmtCompacto(v) {
    if (v == null || isNaN(v)) return "–";
    const a = Math.abs(v), s = v < 0 ? "-" : "";
    if (a >= 1e6) return `${s}R$ ${dec1.format(a / 1e6)} mi`;
    if (a >= 1e3) return `${s}R$ ${dec1.format(a / 1e3)} mil`;
    return `${s}R$ ${numero.format(Math.round(a))}`;
  }

  function fmtPct(v) { return v == null || !isFinite(v) ? "–" : `${dec1.format(v * 100)}%`; }

  /** Variação de custo: subir é ruim (vermelho), cair é bom (verde). Sempre com seta + texto. */
  function fmtVar(v, { vazio = "–" } = {}) {
    if (v == null || !isFinite(v)) return `<span class="var var-neutra">${vazio}</span>`;
    if (Math.abs(v) < 0.0005) return `<span class="var var-neutra">0,0%</span>`;
    const sobe = v > 0;
    return `<span class="var ${sobe ? "var-sobe" : "var-cai"}"><i>${sobe ? "▲" : "▼"}</i>${sobe ? "+" : ""}${dec1.format(v * 100)}%</span>`;
  }

  function variacao(atual, anterior) {
    if (!anterior) return atual ? null : 0;
    return (atual - anterior) / Math.abs(anterior);
  }

  function fmtData(iso) {
    if (!iso) return "";
    const [a, m, d] = iso.slice(0, 10).split("-");
    return `${d}/${m}/${a}`;
  }

  function dataISO(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function parseISO(iso) {
    const [a, m, d] = iso.slice(0, 10).split("-").map(Number);
    return new Date(a, m - 1, d);
  }

  function rotuloMes(chave, longo) {
    const [a, m] = chave.split("-").map(Number);
    return longo ? `${MESES_LONGOS[m - 1]} de ${a}` : `${MESES[m - 1]}/${String(a).slice(2)}`;
  }

  function somaMeses(chave, n) {
    const [a, m] = chave.split("-").map(Number);
    const t = a * 12 + (m - 1) + n;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
  }

  /** Segunda-feira da semana da data (ISO yyyy-mm-dd). */
  function inicioSemana(iso) {
    const d = parseISO(iso);
    const dia = (d.getDay() + 6) % 7; // 0 = segunda
    d.setDate(d.getDate() - dia);
    return dataISO(d);
  }

  function numeroSemana(iso) { // semana ISO-8601
    const d = parseISO(iso);
    d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
    const jan4 = new Date(d.getFullYear(), 0, 4);
    return 1 + Math.round(((d - jan4) / 864e5 - 3 + ((jan4.getDay() + 6) % 7)) / 7);
  }

  async function api(url, opcoes) {
    const r = await fetch(url, opcoes);
    let corpo = null;
    try { corpo = await r.json(); } catch { /* resposta não-JSON */ }
    if (r.status === 401 && corpo && corpo.login) irParaLogin();
    if (!r.ok) {
      const e = new Error((corpo && corpo.erro) || `Erro ${r.status} ao falar com o servidor.`);
      e.status = r.status;
      e.trocarSenha = !!(corpo && corpo.trocarSenha);
      throw e;
    }
    return corpo;
  }

  const postJSON = (url, dados) => api(url, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(dados),
  });

  /** A sessão acabou: vai para o login e depois volta para esta mesma aba. */
  function irParaLogin() {
    const volta = location.pathname + location.search + location.hash;
    location.href = `/login?volta=${encodeURIComponent(volta)}`;
  }

  /** Janela (dialog) com título, corpo e rodapé vazio. Some do DOM ao fechar. */
  function janela({ titulo, corpo, largura = 560, fixa = false }) {
    const d = document.createElement("dialog");
    d.className = "janela";
    d.style.width = `min(${largura}px, calc(100vw - 32px))`;
    d.innerHTML = `
      <form method="dialog" class="janela-form">
        <header class="janela-topo">
          <h2>${titulo}</h2>
          ${fixa ? "" : '<button type="button" class="janela-fechar" aria-label="Fechar">×</button>'}
        </header>
        <div class="janela-corpo">${corpo}</div>
        <footer class="janela-rodape"></footer>
      </form>`;
    document.body.appendChild(d);
    d.querySelector(".janela-fechar")?.addEventListener("click", () => d.close());
    d.addEventListener("close", () => d.remove());
    if (fixa) d.addEventListener("cancel", (e) => e.preventDefault()); // Esc não fecha
    else d.addEventListener("click", (e) => { if (e.target === d) d.close(); }); // clique fora
    d.showModal();
    return d;
  }

  /** Senha fácil de ditar: sem letras que se confundem (l, 1, O, 0). */
  function gerarSenha(n = 10) {
    const letras = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
    const v = new Uint32Array(n);
    crypto.getRandomValues(v);
    return [...v].map((x) => letras[x % letras.length]).join("");
  }

  /** Exporta para .xlsx (gerado no servidor). colunas: [{titulo, tipo, soma}], linhas: valores crus. */
  async function exportarExcel({ titulo, subtitulo, arquivo, colunas, linhas }) {
    const r = await fetch("/api/exportar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ titulo, subtitulo, arquivo, colunas, linhas }),
    });
    if (!r.ok) {
      let msg = `Erro ${r.status} ao exportar.`;
      try { msg = (await r.json()).erro || msg; } catch { /* */ }
      throw new Error(msg);
    }
    const blob = await r.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(arquivo || titulo || "tabela").replace(/[\\/:*?"<>|]+/g, "")}.xlsx`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  let avisoTimer;
  function aviso(texto, tipo = "info") {
    let el = document.getElementById("aviso-flutuante");
    if (!el) {
      el = document.createElement("div");
      el.id = "aviso-flutuante";
      el.setAttribute("role", "status");
      document.body.appendChild(el);
    }
    el.className = `aviso-flutuante ${tipo} visivel`;
    el.textContent = texto;
    clearTimeout(avisoTimer);
    avisoTimer = setTimeout(() => el.classList.remove("visivel"), 3500);
  }

  /** Texto para busca: minúsculas e sem acentos. */
  function simplifica(s) {
    return String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  }

  window.U = {
    esc, fmtMoeda, fmtNumero, fmtCompacto, fmtPct, fmtVar, variacao, fmtData, dataISO, parseISO,
    rotuloMes, somaMeses, inicioSemana, numeroSemana, api, postJSON, irParaLogin, janela, gerarSenha,
    exportarExcel, aviso, simplifica, MESES,
  };
})();
