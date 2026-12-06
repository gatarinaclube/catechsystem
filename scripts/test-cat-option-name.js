const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");
const ejs = require("ejs");
const { catOptionName } = require("../utils/catOptionName");

test("seleção mostra apenas nome, removendo títulos, país e gatil conhecido", () => {
  for (const name of ["IC BR* Loyal Cats Farley JW", "BR* Farley of Loyal Cats", "Farley do Loyal Cats", "Loyal Cats Farley"]) {
    const cat = { id: 10, name, titleBeforeName: "IC", titleAfterName: "JW" };
    assert.equal(catOptionName(cat, "Loyal Cats"), "Farley");
    assert.equal(cat.name, name);
    assert.equal(cat.id, 10);
  }
});

test("considera o gatil de origem e preserva palavras que apenas começam com o mesmo trecho", () => {
  assert.equal(catOptionName({ name: "BR* Solar Bella", litterKitten: { litter: { catteryName: "Solar" } } }), "Bella");
  assert.equal(catOptionName({ name: "Bella Solar", owner: { settings: { catteryName: "Gatil Solar" } } }), "Bella");
  assert.equal(catOptionName({ name: "Solange", owner: { settings: { catteryName: "Sol" } } }), "Solange");
  assert.equal(catOptionName({ name: "Loyal Star" }, "Loyal Cats"), "Loyal Star");
  assert.equal(catOptionName({ name: "Bella Cattery (BR)", catteryName: "Cattery (BR)" }), "Bella");
});

test("rótulos curtos preservam os IDs, escapam HTML e não alteram o nome registrado", () => {
  const cats = [{ id: 10, name: "Gatil A Bella", catteryName: "Gatil A" }, { id: 11, name: "Gatil B Bella", catteryName: "Gatil B" }];
  const html = ejs.render('<% cats.forEach(cat => { %><option value="<%= cat.id %>"><%= catOptionName(cat) %></option><% }) %>', { cats, catOptionName });
  assert.equal(html, '<option value="10">Bella</option><option value="11">Bella</option>');
  assert.equal(cats[0].name, "Gatil A Bella");
  assert.equal(ejs.render('<%= catOptionName(cat) %>', { cat: { name: "<Bella>" }, catOptionName }), "&lt;Bella&gt;");
});

test("lista de matrizes e padreadores em Ninhadas usa o nome individual", () => {
  const source = fs.readFileSync(require.resolve("../modules/litters-admin"), "utf8");
  const context = { catOptionName };
  vm.runInNewContext(source.slice(source.indexOf("function getFullCatName"), source.indexOf("function buildLitterLabel")), context);
  assert.equal(context.getFullCatName({ name: "Loyal Cats Farley", country: "BR", titleBeforeName: "IC" }, "Loyal Cats"), "Farley");
});
