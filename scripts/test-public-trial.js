const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");
const ejs = require("ejs");
const { TRIAL_COUNTRIES, BRAZIL_STATES, parseTrialRequest, trialRequestHtml } = require("../utils/trialRequest");

const sent = [];
let deliveryError = null;
require("../utils/mailer").sendStatusEmail = async message => {
  if (deliveryError) throw deliveryError;
  sent.push(message);
};
const trialHandler = require("../modules/public-trial");

function fixture(overrides = {}) {
  return { name: "Maria Silva", email: "MARIA@example.com", phone: "+55 (48) 99999-9999", country: "BR", state: "SC", city: "Florianópolis", catteryName: "Gatil Maria", breed: "Bengal", needs: "Controle de ninhadas\nE financeiro", ...overrides };
}

test("solicitação brasileira preserva todos os campos para a equipe e normaliza o e-mail", () => {
  const data = parseTrialRequest(fixture());
  assert.equal(data.email, "maria@example.com");
  for (const value of ["Brasil", "Santa Catarina", "Florianópolis", "Gatil Maria", "Bengal", "Controle de ninhadas\nE financeiro"]) assert.ok(data.message.includes(value));
  assert.equal(BRAZIL_STATES.length, 27);
  assert.ok(TRIAL_COUNTRIES.length > 200);
});

test("outros países não exigem nem armazenam estado e município e aceitam telefone internacional", () => {
  const data = parseTrialRequest(fixture({ country: "PT", state: "SC", city: "Florianópolis", phone: "+351 912345678", catteryName: "", breed: "", needs: "" }));
  assert.ok(data.message.includes("Portugal"));
  assert.ok(!data.message.includes("Santa Catarina"));
  assert.ok(!data.message.includes("Florianópolis"));
  assert.ok(parseTrialRequest(fixture({ country: "AR", state: undefined, city: undefined })));
});

test("servidor rejeita ausência dos campos obrigatórios, localização brasileira inválida e valores excessivos", () => {
  for (const field of ["name", "email", "phone", "country", "state", "city"]) assert.throws(() => parseTrialRequest(fixture({ [field]: "" })));
  for (const changes of [{ email: "inválido" }, { phone: "123" }, { country: "ZZ" }, { state: "XX" }, { email: ["maria@example.com"] }, { needs: "x".repeat(3001) }]) assert.throws(() => parseTrialRequest(fixture(changes)));
});

test("mensagem de e-mail escapa HTML e preserva quebras de linha", () => {
  const html = trialRequestHtml(parseTrialRequest(fixture({ name: "<script>alert(1)</script>", needs: "<img src=x>\nTexto" })));
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("<img src=x>"));
  assert.ok(html.includes("&lt;img src=x&gt;<br>Texto"));
});

test("envio registra a solicitação e encaminha todos os dados para contato@gatarina.com.br sem ativar usuário", async () => {
  let stored;
  const prisma = { petgusPublicLead: { create: async args => { stored = args.data; } } };
  let result;
  await trialHandler(prisma)({ body: fixture() }, { json(value) { result = value; } });
  assert.equal(stored.name, "Maria Silva");
  assert.ok(stored.message.includes("Florianópolis"));
  const email = sent.at(-1);
  assert.equal(email.to, "contato@gatarina.com.br");
  assert.equal(email.replyTo, "maria@example.com");
  for (const value of ["Gatil Maria", "Bengal", "Santa Catarina", "Florianópolis", "+55 (48) 99999-9999"]) assert.ok(email.html.includes(value));
  assert.match(result.message, /Solicitação enviada/);
  let code;
  await trialHandler({})({ body: {} }, { status(value) { code = value; return this; }, json(value) { result = value; } });
  assert.equal(code, 422);
  assert.ok(result.error);
});

test("ambos os botões abrem o formulário com países, estados e campos obrigatórios e opcionais", async () => {
  const html = await ejs.renderFile("views/public-home.ejs", { seo: {}, structuredData: null, trialCountries: TRIAL_COUNTRIES, brazilStates: BRAZIL_STATES });
  assert.equal((html.match(/data-trial-open/g) || []).length, 2);
  assert.match(html, /<dialog[^>]+id="publicTrialDialog"/);
  assert.match(html, /value="BR">Brasil/);
  assert.match(html, /value="SC">Santa Catarina/);
  for (const field of ["name", "email", "phone", "country", "state", "city", "catteryName", "breed", "needs"]) assert.ok(html.includes(`name="${field}"`));
});

test("falha no e-mail informa que a solicitação está salva e não confirma entrega", async () => {
  let writes = 0;
  let code;
  let result;
  deliveryError = Object.assign(new Error("SMTP não configurado corretamente"), { code: "SMTP_NOT_CONFIGURED" });
  const prisma = { petgusPublicLead: { create: async () => { writes++; return { id: 42 }; } } };
  try {
    await trialHandler(prisma)({ body: fixture() }, { status(value) { code = value; return this; }, json(value) { result = value; } });
    assert.equal(writes, 1);
    assert.equal(code, 502);
    assert.equal(result.saved, true);
    assert.ok(result.error.includes("Não é necessário preencher novamente"));
    assert.equal(result.message, undefined);
  } finally {
    deliveryError = null;
  }
});

test("falha no banco não tenta enviar e-mail nem informa que a solicitação foi registrada", async () => {
  const count = sent.length;
  let code;
  let result;
  const prisma = { petgusPublicLead: { create: async () => { throw Object.assign(new Error("Banco indisponível"), { code: "P1001" }); } } };
  await trialHandler(prisma)({ body: fixture() }, { status(value) { code = value; return this; }, json(value) { result = value; } });
  assert.equal(code, 500);
  assert.equal(sent.length, count);
  assert.equal(result.saved, undefined);
  assert.equal(result.message, undefined);
});

test("país estrangeiro oculta localização e respostas atrasadas de municípios não contaminam a seleção", async () => {
  function element() { return { value: "", hidden: true, disabled: true, required: false, events: {}, classList: { remove() {}, add() {} }, addEventListener(name, fn) { this.events[name] = fn; }, replaceChildren(...children) { this.children = children; this.value = ""; } }; }
  const country = element(), state = element(), city = element();
  const nodes = Object.fromEntries(["data-trial-fields", "data-trial-state-field", "data-trial-city-field", "data-trial-city-error", "data-trial-city-retry", "data-trial-submit", "data-trial-status", "data-trial-close"].map(key => [`[${key}]`, element()]));
  const form = { ...element(), elements: { country, state, city }, querySelector: key => nodes[key] };
  let opened = false;
  const dialog = { ...element(), querySelector: key => key === "[data-trial-form]" ? form : nodes[key], showModal() { opened = true; }, close() { opened = false; } };
  const button = element();
  const pending = [];
  const document = { getElementById: () => dialog, querySelectorAll: () => [button] };
  vm.runInNewContext(fs.readFileSync("public/js/public-trial.js", "utf8"), { document, AbortController, Map, Option: function(text, value) { this.text = text; this.value = value; }, fetch: () => new Promise(resolve => pending.push(resolve)) });
  button.events.click();
  assert.equal(opened, true);
  country.value = "BR";
  country.events.change();
  assert.equal(state.required, true);
  assert.equal(nodes["[data-trial-state-field]"].hidden, false);
  state.value = "SC";
  const loading = state.events.change();
  country.value = "PT";
  country.events.change();
  pending[0]({ ok: true, json: async () => [{ nome: "Florianópolis" }] });
  await loading;
  assert.equal(state.required, false);
  assert.equal(state.disabled, true);
  assert.equal(city.disabled, true);
  assert.equal(city.required, false);
  assert.equal(nodes["[data-trial-city-field]"].hidden, true);
  assert.ok(!city.children.some(option => option.value === "Florianópolis"));
});
