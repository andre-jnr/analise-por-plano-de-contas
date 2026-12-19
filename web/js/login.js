/* Tela de login. Depois de entrar, volta para a página pedida (parâmetro ?volta=) ou para o painel. */
(function () {
  const form = document.getElementById("form-login");
  const erro = document.getElementById("login-erro");
  const botao = form.querySelector("[type=submit]");
  const senha = document.getElementById("senha");
  const ver = form.querySelector(".senha-ver");

  ver.addEventListener("click", () => {
    const mostrar = senha.type === "password";
    senha.type = mostrar ? "text" : "password";
    ver.setAttribute("aria-pressed", String(mostrar));
    ver.setAttribute("aria-label", mostrar ? "Esconder a senha" : "Mostrar a senha");
    senha.focus();
  });

  function destino() {
    const v = new URLSearchParams(location.search).get("volta") || "/";
    // só caminhos do próprio painel (nada de //outro-site)
    const caminho = v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/\\") ? v : "/";
    // o servidor não vê o #aba: ele continua no endereço do login e é levado junto
    return caminho.includes("#") ? caminho : caminho + location.hash;
  }

  function mostrarErro(texto) {
    erro.textContent = texto;
    erro.hidden = false;
    form.classList.remove("tremer");
    void form.offsetWidth; // reinicia a animação
    form.classList.add("tremer");
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const usuario = form.usuario.value.trim();
    if (!usuario || !senha.value) {
      mostrarErro("Preencha o usuário e a senha.");
      (usuario ? senha : form.usuario).focus();
      return;
    }
    botao.disabled = true;
    botao.textContent = "Entrando…";
    erro.hidden = true;
    try {
      const r = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usuario, senha: senha.value }),
      });
      const corpo = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(corpo.erro || `Erro ${r.status}.`);
      location.replace(destino());
    } catch (err) {
      mostrarErro(err.message === "Failed to fetch" ? "Não foi possível falar com o servidor." : err.message);
      senha.select();
      botao.disabled = false;
      botao.textContent = "Entrar";
    }
  });
})();
