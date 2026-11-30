const assert = require("node:assert/strict");
const { test } = require("node:test");

async function rowsFor({ litters = [], offspring = [], female = {} } = {}) {
  const dam = { id: 1, ownerId: 7, name: "Matriz Teste", gender: "F", birthDate: new Date("2020-01-01"), ...female };
  const queries = [];
  const prisma = {
    cat: { findMany: async (query) => {
      queries.push(query);
      if (query.where.motherId) return offspring;
      return query.where.gender === "F" ? [dam] : [];
    } },
    litter: { findMany: async (query) => { queries.push(query); return litters; } },
    matingPlan: { findMany: async () => [] },
  };
  const pass = (req, res, next) => next();
  const router = require("../modules/matings-admin")(prisma, pass, () => pass);
  const handler = router.stack.find((layer) => layer.route?.path === "/admin/matings").route.stack.at(-1).handle;
  let view;
  await handler({ session: { userId: 7 }, user: { id: 7 }, path: "/admin/matings" }, {
    render: (template, locals) => { view = locals; },
  });
  assert.ok(queries.every((query) => query.where.ownerId === 7));
  assert.equal(dam.name, "Matriz Teste");
  return { row: Object.values(view.grouped).flat()[0], view };
}

test("matriz ganha - (M) por filhote n 22 em qualquer ninhada antiga", async () => {
  const { row, view } = await rowsFor({ female: { microchip: "123.456.789" }, litters: [
    { femaleName: "Nome anterior", femaleMicrochip: "123456789", kittens: [{ emsEyes: "n 22 - black blotched tabby" }] },
  ] });
  assert.equal(row.femaleShortName, "Matriz Teste - (M)");
  assert.ok(row.femaleDisplayName.endsWith(" - (M)"));
  assert.ok(view.nextActions[0].title.endsWith(" - (M)"));
});

test("reconhece ninhadas pelo nome e filhos vinculados pela mãe, com e sem descrição EMS", async () => {
  const byName = await rowsFor({ litters: [{ femaleName: "Matriz Teste", kittens: [{ emsEyes: "n 22" }] }] });
  assert.ok(byName.row.femaleShortName.endsWith(" - (M)"));
  const byMother = await rowsFor({ offspring: [{ motherId: 1, emsCode: " N   22 – black blotched tabby" }] });
  assert.ok(byMother.row.femaleShortName.endsWith(" - (M)"));
});

test("não marca outros códigos, filhos de outra mãe ou ninhadas com microchip diferente", async () => {
  for (const ems of ["n 23 - black mackerel tabby", "ns 22 - black silver", "n 22 03 - bicolour", "n 220", ""]) {
    const { row } = await rowsFor({ offspring: [{ motherId: 1, emsCode: ems }] });
    assert.equal(row.femaleShortName, "Matriz Teste");
  }
  const { row } = await rowsFor({ female: { microchip: "123" },
    litters: [{ femaleName: "Matriz Teste", femaleMicrochip: "456", kittens: [{ emsEyes: "n 22" }] }],
    offspring: [{ motherId: 2, emsCode: "n 22" }],
  });
  assert.equal(row.femaleShortName, "Matriz Teste");
});
