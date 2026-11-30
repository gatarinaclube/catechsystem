const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");
const { parseDate, addMonths } = require("../utils/cattery-admin");
const { mergeLitterSpacingHistory, isLitterFromMother } = require("../utils/litterSpacingHistory");

function litter(date, kittens) {
  return { litterBirthDate: date, _count: { kittens } };
}

test("ninhada vazia é excluída, inclusive quando a data consta no histórico manual", () => {
  const result = mergeLitterSpacingHistory([
    litter("2026-01-05", 0), litter("2026-05-14", 3),
  ], ["2024-09-27", "2025-06-18", "2026-01-05", "2026-05-14"]);
  assert.deepEqual(result, ["2024-09-27", "2025-06-18", "2026-05-14"]);
});

test("datas manuais antigas e ninhadas com filhotes são mantidas sem duplicidade", () => {
  assert.deepEqual(mergeLitterSpacingHistory([
    litter("2026-01-05", 0), litter("2026-01-05", 1), litter("2026-05-14", 2),
  ], ["2025-06-18", "2026-05-14"]), ["2025-06-18", "2026-01-05", "2026-05-14"]);
  // Use the actual relation count, even when the old cached total was not updated.
  assert.deepEqual(mergeLitterSpacingHistory([{ ...litter("2026-01-05", 0), litterCount: 5 }]), []);
});

test("caso da ninhada 127 libera 28/11/2026 no servidor e no navegador", () => {
  const server = fs.readFileSync(require.resolve("../modules/litters-admin"), "utf8");
  const ctx = { parseDate, addMonths };
  vm.runInNewContext(server.slice(server.indexOf("function hasExcessLitterForDate"), server.indexOf("function parseDeathCauses")), ctx);
  const view = fs.readFileSync("views/admin-litters/form.ejs", "utf8");
  const browser = {};
  vm.runInNewContext(view.slice(view.indexOf("function parseDateOnly"), view.indexOf("function syncLitterExcessWarning")), browser);
  const manual = ["2024-09-27", "2025-06-18", "2026-05-14"];
  for (const count of [0, 1]) {
    const history = mergeLitterSpacingHistory([litter("2026-01-05", count), litter("2026-05-14", 3)], manual);
    assert.equal(ctx.hasExcessLitterForDate(history, "2026-11-28"), count > 0);
    assert.equal(browser.hasExcessLitterForDate(history, "2026-11-28"), count > 0);
  }
});

test("vínculo da matriz não mistura ninhadas de microchips diferentes", () => {
  const mother = { name: "Matriz", microchip: "123" };
  assert.equal(isLitterFromMother({ femaleName: "Matriz", femaleMicrochip: "456" }, mother), false);
  assert.equal(isLitterFromMother({ femaleName: "Nome antigo", femaleMicrochip: "123" }, mother), true);
  assert.equal(isLitterFromMother({ femaleName: "Matriz" }, mother), true);
});
