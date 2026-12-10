const express = require("express");
const path = require("node:path");
const { pedigreePath, resolvePedigreeFile, pedigreePageCount, renderPedigreePage } = require("../utils/kittenPedigree");

const parentSelect = { name: true, pedigreeFile: true };

module.exports = (prisma) => {
  const router = express.Router();
  router.use("/pedigree", (_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
    next();
  });

  router.get("/pedigree", (req, res) => {
    const submitted = Object.prototype.hasOwnProperty.call(req.query, "microchip");
    const value = typeof req.query.microchip === "string" ? req.query.microchip.trim() : "";
    const digits = value.replace(/[.\s]/g, "");
    if (submitted && /^[\d.\s]+$/.test(value) && /^\d{1,15}$/.test(digits)) {
      return res.redirect(`/pedigree/${digits}`);
    }
    return res.status(submitted ? 400 : 200).render("pedigree-public", {
      kitten: null, ready: false, parents: [], searchMode: true,
      microchipValue: value.slice(0, 40),
      searchError: submitted ? "Informe um microchip válido, com até 15 números. Você pode usar pontos ou somente números." : null,
    });
  });

  async function findKitten(req) {
    if (!/^\d{1,15}$/.test(req.params.microchip)) return null;
    return prisma.cat.findFirst({
      where: {
        microchip: req.params.microchip,
        OR: [{ kittenNumber: { not: null } }, { litterKitten: { isNot: null } }],
      },
      select: {
        name: true, microchip: true, ownerId: true, pedigreeFile: true,
        father: { select: parentSelect }, mother: { select: parentSelect },
        litterKitten: { select: { litter: { select: { maleMicrochip: true, femaleMicrochip: true } } } },
      },
    });
  }

  async function findParent(kitten, side) {
    const parent = side === "pai" ? kitten.father : kitten.mother;
    if (parent) return parent;
    const litter = kitten.litterKitten?.litter;
    const microchip = side === "pai" ? litter?.maleMicrochip : litter?.femaleMicrochip;
    if (!microchip || !kitten.ownerId) return null;
    return prisma.cat.findFirst({ where: { microchip: String(microchip).replace(/\D/g, ""), ownerId: kitten.ownerId }, select: parentSelect });
  }

  router.get("/pedigree/:microchip", async (req, res) => {
    const kitten = await findKitten(req);
    if (!kitten) return res.status(404).render("pedigree-public", { kitten: null, ready: false, parents: [] });
    const ready = Boolean(resolvePedigreeFile(kitten.pedigreeFile));
    const parents = [];
    if (!ready) {
      for (const side of ["pai", "mae"]) {
        const parent = await findParent(kitten, side);
        const file = resolvePedigreeFile(parent?.pedigreeFile);
        let pages = 0;
        if (file) {
          try { pages = await pedigreePageCount(file); } catch { /* Document unavailable. */ }
        }
        parents.push({ side, name: parent?.name || "", pages });
      }
    }
    // Only public animal identification is passed to the template.
    return res.render("pedigree-public", { kitten: { name: kitten.name, microchip: kitten.microchip, path: pedigreePath(kitten.microchip) }, ready, parents });
  });

  router.get("/pedigree/:microchip/download", async (req, res) => {
    const kitten = await findKitten(req);
    const file = resolvePedigreeFile(kitten?.pedigreeFile);
    if (!file) return res.status(404).send("O pedigree deste filhote ainda não está disponível.");
    return res.download(file, `pedigree-${kitten.microchip}${path.extname(file).toLowerCase()}`);
  });

  router.get("/pedigree/:microchip/:side/pagina/:page", async (req, res) => {
    if (!["pai", "mae"].includes(req.params.side) || !/^\d{1,5}$/.test(req.params.page)) return res.sendStatus(404);
    const kitten = await findKitten(req);
    if (!kitten || resolvePedigreeFile(kitten.pedigreeFile)) return res.sendStatus(404);
    const parent = await findParent(kitten, req.params.side);
    const file = resolvePedigreeFile(parent?.pedigreeFile);
    if (!file) return res.sendStatus(404);
    try {
      // The parent PDF stays on the server; only a rendered page is returned.
      const image = await renderPedigreePage(file, Number(req.params.page));
      return res.type("png").send(image);
    } catch (error) {
      if (error.status === 503) res.set("Retry-After", "3");
      return res.status(error.status || 422).send("Não foi possível exibir esta página. Tente novamente em instantes.");
    }
  });
  return router;
};
