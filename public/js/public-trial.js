(function () {
  const dialog = document.getElementById("publicTrialDialog");
  if (!dialog) return;
  const form = dialog.querySelector("[data-trial-form]");
  const fields = form.querySelector("[data-trial-fields]");
  const country = form.elements.country;
  const state = form.elements.state;
  const city = form.elements.city;
  const stateField = form.querySelector("[data-trial-state-field]");
  const cityField = form.querySelector("[data-trial-city-field]");
  const cityError = form.querySelector("[data-trial-city-error]");
  const status = dialog.querySelector("[data-trial-status]");
  const submit = form.querySelector("[data-trial-submit]");
  let cityRequest;
  let sending = false;
  const cityCache = new Map();

  document.querySelectorAll("[data-trial-open]").forEach(button => button.addEventListener("click", () => dialog.showModal()));
  dialog.querySelector("[data-trial-close]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });

  function resetCity() {
    cityRequest?.abort();
    city.replaceChildren(new Option("Selecione o município", ""));
    city.disabled = true;
    city.required = false;
    cityField.hidden = true;
    cityError.hidden = true;
  }

  country.addEventListener("change", () => {
    resetCity();
    const brazil = country.value === "BR";
    stateField.hidden = !brazil;
    state.disabled = !brazil;
    state.required = brazil;
    state.value = "";
  });

  async function loadCities() {
    resetCity();
    const uf = state.value;
    if (country.value !== "BR" || !uf) return;
    const request = new AbortController();
    cityRequest = request;
    cityField.hidden = false;
    city.replaceChildren(new Option("Carregando municípios…", ""));
    city.required = true;
    try {
      let cities = cityCache.get(uf);
      if (!cities) {
        const response = await fetch(`https://servicodados.ibge.gov.br/api/v1/localidades/estados/${encodeURIComponent(uf)}/municipios?orderBy=nome`, { signal: request.signal });
        if (!response.ok) throw new Error("Municípios indisponíveis");
        cities = await response.json();
        if (!Array.isArray(cities) || !cities.length || cities.some(item => typeof item.nome !== "string")) throw new Error("Lista inválida");
        cityCache.set(uf, cities);
      }
      if (request.signal.aborted || country.value !== "BR" || state.value !== uf) return;
      city.replaceChildren(new Option("Selecione o município", ""), ...cities.map(item => new Option(item.nome, item.nome)));
      city.disabled = false;
    } catch (error) {
      if (request.signal.aborted) return;
      city.replaceChildren(new Option("Não foi possível carregar", ""));
      cityError.hidden = false;
    }
  }
  state.addEventListener("change", loadCities);
  form.querySelector("[data-trial-city-retry]").addEventListener("click", loadCities);

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (sending || !form.reportValidity()) return;
    status.classList.remove("error", "success");
    if (country.value === "BR" && !city.value) {
      status.textContent = "Selecione o estado e aguarde a lista para escolher o município.";
      status.classList.add("error");
      return;
    }
    const body = Object.fromEntries(new FormData(form));
    sending = true;
    fields.disabled = true;
    submit.textContent = "Enviando…";
    status.textContent = "Enviando sua solicitação…";
    try {
      const response = await fetch(form.action, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) {
        if (result.saved) form.hidden = true;
        throw new Error(result.error || "Não foi possível enviar sua solicitação.");
      }
      status.textContent = result.message;
      status.classList.add("success");
      form.hidden = true;
    } catch (error) {
      status.textContent = error.message === "Failed to fetch" ? "Falha de conexão. Tente novamente ou escreva para contato@gatarina.com.br." : error.message;
      status.classList.add("error");
    } finally {
      sending = false;
      fields.disabled = false;
      submit.textContent = "Enviar solicitação";
    }
  });
})();
