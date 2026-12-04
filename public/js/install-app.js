(() => {
  const button = document.getElementById("app-install-button");
  const status = document.getElementById("app-install-status");
  let pendingPrompt;
  const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  if (standalone) {
    window.location.replace("/app");
    return;
  }
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/service-worker.js").catch(() => {});
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    if (standalone) return;
    pendingPrompt = event;
    button.hidden = false;
    status.textContent = "Toque em Instalar PetGus para adicionar o ícone à tela inicial.";
  });
  button.addEventListener("click", async () => {
    if (!pendingPrompt) return;
    try {
      await pendingPrompt.prompt();
      const choice = await pendingPrompt.userChoice;
      if (choice.outcome === "accepted") status.textContent = "Instalação solicitada. Abra o PetGus pelo ícone na tela inicial.";
    } catch {
      status.textContent = "Use o menu do navegador para adicionar o PetGus à tela inicial.";
    } finally {
      pendingPrompt = null;
      button.hidden = true;
    }
  });
  window.addEventListener("appinstalled", () => {
    pendingPrompt = null;
    button.hidden = true;
    status.textContent = "PetGus instalado. Agora você pode abrir pelo ícone na tela inicial.";
  });
})();
