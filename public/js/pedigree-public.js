document.querySelectorAll("[data-preview]").forEach((viewer) => {
  let page = 1;
  let loaded = false;
  const image = viewer.querySelector("[data-image]");
  const status = viewer.querySelector("[data-status]");
  const previous = viewer.querySelector("[data-previous]");
  const next = viewer.querySelector("[data-next]");
  const retry = viewer.querySelector("[data-retry]");
  const pages = Number(viewer.dataset.pages);
  function load() {
    loaded = true;
    image.hidden = true;
    retry.hidden = true;
    status.textContent = "Carregando página…";
    status.className = "muted";
    previous.disabled = page === 1;
    next.disabled = page === pages;
    viewer.querySelector("[data-page-label]").textContent = `Página ${page} de ${pages}`;
    image.src = `${viewer.dataset.preview}${page}`;
  }
  viewer.addEventListener("toggle", () => { if (viewer.open && !loaded) load(); });
  previous.addEventListener("click", () => { if (page > 1) { page -= 1; load(); } });
  next.addEventListener("click", () => { if (page < pages) { page += 1; load(); } });
  retry.addEventListener("click", load);
  image.addEventListener("load", () => { image.hidden = false; status.textContent = "Apenas visualização."; });
  image.addEventListener("error", () => {
    status.textContent = "Não foi possível carregar a página. Tente novamente em instantes.";
    status.className = "error";
    retry.hidden = false;
  });
  viewer.addEventListener("contextmenu", (event) => event.preventDefault());
  image.addEventListener("dragstart", (event) => event.preventDefault());
});
