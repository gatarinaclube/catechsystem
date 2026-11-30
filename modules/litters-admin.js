const express = require("express");
const { canViewAllData, dataOwnerScope, isAdminRole } = require("../utils/access");
const { getCreationLimits, yearlyRange } = require("../utils/planLimits");
const { selectedBreedsFromSettings } = require("../utils/userPreferences");
const { ensureMicrochipWhenRequired } = require("../utils/microchipRules");
const { mergeLitterSpacingHistory } = require("../utils/litterSpacingHistory");

const DEATH_CAUSES_AT_BIRTH = [
  "Fenda Palatina",
  "Deformidade",
  "Eviceração",
  "Prematuro",
  "Indefinido",
  "Baixo Peso",
];

const DEATH_CAUSES_AFTER_BIRTH = [
  "Fenda Palatina",
  "Deformidade",
  "Eviceração",
  "Prematuro",
  "Indefinido",
  "Trauma",
  "Inapetência",
  "Baixo Peso",
];

function calculateAgeLabel(date) {
  if (!date) return "-";
  const birth = new Date(date);
  if (Number.isNaN(birth.getTime())) return "-";

  const now = new Date();
  let years = now.getFullYear() - birth.getFullYear();
  let months = now.getMonth() - birth.getMonth();

  if (now.getDate() < birth.getDate()) months -= 1;
  if (months < 0) {
    years -= 1;
    months += 12;
  }

  return `${years} ${years === 1 ? "ano" : "anos"} e ${months} ${months === 1 ? "mês" : "meses"}`;
}

function normalizeMicrochip(value) {
  return value ? String(value).replace(/\D/g, "").slice(0, 15) : null;
}

function cleanLongText(value) {
  const text = String(value || "").trim();
  return text || null;
}

function formatDateForInput(date) {
  if (!date) return "";
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return "";
  const day = String(parsed.getDate()).padStart(2, "0");
  const month = String(parsed.getMonth() + 1).padStart(2, "0");
  return `${day}/${month}/${parsed.getFullYear()}`;
}

function shortStoredCatName(value, catteryName = "") {
  let name = String(value || "").replace(/\s+/g, " ").trim().replace(/^[A-Z]{2}\*\s*/i, "").trim();
  const cattery = String(catteryName || "").replace(/\s+/g, " ").trim();
  if (cattery) {
    const candidates = [
      cattery,
      cattery.replace(/^gatil\s+/i, "").trim(),
      cattery.replace(/^gatil\s+/i, "").trim().split(/\s+/)[0],
    ].filter(Boolean).sort((a, b) => b.length - a.length);
    candidates.forEach((candidate) => {
      const lowerName = name.toLocaleLowerCase("pt-BR");
      const lowerCandidate = candidate.toLocaleLowerCase("pt-BR");
      if (lowerName.startsWith(`${lowerCandidate} `)) {
        name = name.slice(candidate.length).trim();
      }
    });
  }
  return name;
}

function parseDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

function addMonths(date, months) {
  const copy = new Date(date);
  copy.setUTCMonth(copy.getUTCMonth() + months);
  return copy;
}

function isCatFromLitter(cat) {
  return Boolean(cat.kittenNumber || cat.litterKitten);
}

function canAppearAsLitterParent(cat) {
  if (!isCatFromLitter(cat)) {
    return true;
  }

  return cat.breedingProspect === true;
}

function getFullCatName(cat, catteryName = "") {
  const cleanCatteryName = String(catteryName || "").trim();
  const baseName = String(cat.name || "").trim();
  const displayBaseName =
    cleanCatteryName &&
    isCatFromLitter(cat) &&
    !baseName.toLowerCase().startsWith(`${cleanCatteryName.toLowerCase()} `)
      ? `${cleanCatteryName} ${baseName}`
      : baseName;

  return [
    cat.country ? `${cat.country}*` : null,
    displayBaseName,
  ].filter(Boolean).join(" ");
}

function buildLitterLabel(litter) {
  return `${litter.litterNumber || String(litter.id).padStart(3, "0")} - ${shortStoredCatName(litter.femaleName, litter.catteryName) || "Fêmea"} X ${shortStoredCatName(litter.maleName, litter.catteryName) || "Macho"} - ${formatDateForInput(litter.litterBirthDate) || "-"}`;
}

function buildLitterParentsLabel(litter) {
  return [
    shortStoredCatName(litter?.femaleName, litter?.catteryName) || "Mãe",
    shortStoredCatName(litter?.maleName, litter?.catteryName) || "Pai",
  ].join(" X ");
}

function parseJsonArray(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function hasExcessLitterForDate(litterHistoryDates, candidateDate) {
  const candidate = parseDate(candidateDate);
  if (!candidate) return false;

  const uniqueDates = new Map();
  [...litterHistoryDates, candidate]
    .map(parseDate)
    .filter(Boolean)
    .forEach((date) => uniqueDates.set(date.toISOString().slice(0, 10), date));
  const dates = Array.from(uniqueDates.values()).filter((date) => date <= candidate);
  const twelveMonthStart = addMonths(candidate, -12);
  const twentyFourMonthStart = addMonths(candidate, -24);
  const littersInTwelveMonths = dates.filter((date) => date >= twelveMonthStart).length;
  const littersInTwentyFourMonths = dates.filter((date) => date >= twentyFourMonthStart).length;

  return littersInTwelveMonths > 2 || littersInTwentyFourMonths > 3;
}

function parseDeathCauses(body, fieldName, count, allowedCauses) {
  const selected = []
    .concat(body[fieldName] || [])
    .map((value) => String(value || "").trim())
    .filter(Boolean)
    .slice(0, count);

  if (selected.length < count) {
    throw new Error("Informe a causa de morte para cada filhote registrado em óbito.");
  }

  return selected.map((cause, index) => {
    if (!allowedCauses.includes(cause)) {
      throw new Error(`Informe uma causa válida para o óbito ${index + 1}.`);
    }
    return cause;
  });
}

module.exports = (prisma, requireAuth, requirePermission) => {
  const router = express.Router();

  function ownerScope(req) {
    return dataOwnerScope(req);
  }

  async function ensureLitterCreationLimits(req, newKittenCount = 0) {
    if (canViewAllData(req.session?.userRole)) return;

    const limits = getCreationLimits(req.session?.userRole);
    const { start, end } = yearlyRange();

    if (limits.littersPerYear !== null) {
      const litterCount = await prisma.litter.count({
        where: {
          ownerId: req.session.userId,
          createdAt: { gte: start, lt: end },
        },
      });

      if (litterCount >= limits.littersPerYear) {
        throw new Error(`Seu perfil permite até ${limits.littersPerYear} cadastros de ninhadas por ano.`);
      }
    }

    if (limits.kittensPerYear !== null && newKittenCount > 0) {
      await ensureKittenCreationLimit(req, newKittenCount);
    }
  }

  async function ensureKittenCreationLimit(req, newKittenCount = 0) {
    if (canViewAllData(req.session?.userRole)) return;

    const limit = getCreationLimits(req.session?.userRole).kittensPerYear;
    if (limit === null || newKittenCount <= 0) return;
    const { start, end } = yearlyRange();

    const kittenCount = await prisma.cat.count({
      where: {
        ownerId: req.session.userId,
        OR: [
          { kittenNumber: { not: null } },
          { litterKitten: { isNot: null } },
        ],
        createdAt: { gte: start, lt: end },
      },
    });

    if (kittenCount + newKittenCount > limit) {
      throw new Error(`Seu perfil permite até ${limit} cadastros de filhotes por ano.`);
    }
  }

  async function ensureLitterAccess(req, litterId) {
    const litter = await prisma.litter.findFirst({
      where: { id: litterId, ...ownerScope(req) },
      select: { id: true },
    });
    return Boolean(litter);
  }

  async function ensureCatAccess(req, catId) {
    if (!catId) return true;
    const cat = await prisma.cat.findFirst({
      where: { id: catId, ...ownerScope(req) },
      select: { id: true },
    });
    return Boolean(cat);
  }

  async function canTransferLitterKittens(req) {
    if (isAdminRole(req.session?.userRole)) return true;
    const settings = await prisma.userSettings.findUnique({
      where: { userId: req.session.userId },
      select: { litterKittenTransferEnabled: true },
    });
    return Boolean(settings?.litterKittenTransferEnabled);
  }

  async function findLitterMother(req, femaleCatId) {
    if (!femaleCatId) return null;
    return prisma.cat.findFirst({
      where: { id: femaleCatId, ...ownerScope(req), gender: "F" },
      select: { id: true, name: true, microchip: true },
    });
  }

  async function loadMotherLitterHistory(req, motherCat, currentLitterId = null) {
    if (!motherCat) return [];

    const filters = [];
    if (motherCat.microchip) filters.push({ femaleMicrochip: motherCat.microchip });
    if (motherCat.name) filters.push({ femaleName: motherCat.name });
    if (!filters.length) return [];

    const [litters, matingPlan] = await Promise.all([
      prisma.litter.findMany({
        where: {
          ...ownerScope(req),
          ...(currentLitterId ? { NOT: { id: currentLitterId } } : {}),
          litterBirthDate: { not: null },
          OR: filters,
        },
        select: { litterBirthDate: true, _count: { select: { kittens: true } } },
      }),
      prisma.matingPlan.findUnique({
        where: { femaleCatId: motherCat.id },
        select: { litterHistoryJson: true },
      }),
    ]);

    return mergeLitterSpacingHistory(litters, parseJsonArray(matingPlan?.litterHistoryJson));
  }

  async function ensureValidLitterBirthSpacing(req, femaleCatId, litterBirthDate, currentLitterId = null) {
    if (!litterBirthDate) return;
    const motherCat = await findLitterMother(req, femaleCatId);
    if (!motherCat) return;

    const litterHistory = await loadMotherLitterHistory(req, motherCat, currentLitterId);
    if (hasExcessLitterForDate(litterHistory, litterBirthDate)) {
      throw new Error("Excesso de Ninhada. Informe uma nova data válida dentro das regras.");
    }
  }

  async function getCatteryNameForUser(userId, litter = null) {
    const settingsRows = await prisma.$queryRaw`
      SELECT "catteryName"
      FROM "UserSettings"
      WHERE "userId" = ${userId}
      LIMIT 1
    `;

    return (settingsRows[0]?.catteryName || litter?.catteryName || "").trim();
  }

  function getKittenNameMaxLength(catteryName) {
    return Math.max(1, 30 - (catteryName ? catteryName.length + 1 : 0));
  }

  async function buildFormContext(req, litter = null, error = null) {
    const ownerIdForSettings = litter?.ownerId || req.session.userId;
    const catteryName = await getCatteryNameForUser(
      ownerIdForSettings,
      litter
    );
    const kittenNameMaxLength = getKittenNameMaxLength(catteryName);
    const ownerSettings = await prisma.userSettings.findUnique({
      where: { userId: ownerIdForSettings },
      select: { breedsJson: true },
    });

    const scopedOwner = ownerScope(req);
    const females = await prisma.cat.findMany({
      where: {
        ...scopedOwner,
        gender: "F",
      },
      include: {
        litterKitten: true,
      },
      orderBy: { name: "asc" },
    });

    const males = await prisma.cat.findMany({
      where: {
        ...scopedOwner,
        gender: "M",
      },
      include: {
        litterKitten: true,
      },
      orderBy: { name: "asc" },
    });

    const currentLitterId = litter?.id ? Number(litter.id) : null;
    const femaleMicrochips = females.map((cat) => cat.microchip).filter(Boolean);
    const femaleNames = females.map((cat) => cat.name).filter(Boolean);
    const [litterHistoryRows, matingPlans] = await Promise.all([
      femaleMicrochips.length || femaleNames.length
        ? prisma.litter.findMany({
            where: {
              ...scopedOwner,
              ...(currentLitterId ? { NOT: { id: currentLitterId } } : {}),
              litterBirthDate: { not: null },
              OR: [
                ...(femaleMicrochips.length ? [{ femaleMicrochip: { in: femaleMicrochips } }] : []),
                ...(femaleNames.length ? [{ femaleName: { in: femaleNames } }] : []),
              ],
            },
            select: { femaleMicrochip: true, femaleName: true, litterBirthDate: true, _count: { select: { kittens: true } } },
          })
        : [],
      females.length
        ? prisma.matingPlan.findMany({
            where: { femaleCatId: { in: females.map((cat) => cat.id) } },
            select: { femaleCatId: true, litterHistoryJson: true },
          })
        : [],
    ]);
    const matingPlanByFemaleId = new Map(matingPlans.map((plan) => [plan.femaleCatId, plan]));
    const litterHistoryByFemaleId = Object.fromEntries(
      females.map((cat) => {
        const dates = mergeLitterSpacingHistory(
          litterHistoryRows
            .filter((row) =>
              (cat.microchip && row.femaleMicrochip === cat.microchip) ||
              (cat.name && row.femaleName === cat.name)
            ),
          parseJsonArray(matingPlanByFemaleId.get(cat.id)?.litterHistoryJson)
        );
        const uniqueDates = Array.from(new Set(
          dates.map((value) => {
            const date = parseDate(value);
            return date ? date.toISOString().slice(0, 10) : null;
          }).filter(Boolean)));
        return [cat.id, uniqueDates];
      })
    );

    const catOwnerIds = Array.from(
      new Set([...females, ...males].map((cat) => cat.ownerId).filter(Boolean))
    );
    const settingsRows = catOwnerIds.length
      ? await prisma.userSettings.findMany({
          where: { userId: { in: catOwnerIds } },
          select: { userId: true, catteryName: true },
        })
      : [];
    const catteryNameByUserId = new Map(
      settingsRows.map((settings) => [settings.userId, settings.catteryName || ""])
    );

    const kittens = litter?.kittens?.length
      ? litter.kittens
      : [];
    const microchipInventoryRows = await prisma.$queryRaw`
      SELECT "microchip", "linkedCatId", "linkedKittenId"
      FROM "UserMicrochipInventory"
      WHERE "userId" = ${ownerIdForSettings}
        AND "deletedAt" IS NULL
      ORDER BY "microchip" ASC
    `;
    const availableMicrochips = microchipInventoryRows
      .filter((row) => !row.linkedCatId)
      .map((row) => row.microchip);
    const selectedBreeds = selectedBreedsFromSettings(ownerSettings, [
      litter?.litterBreed,
      ...kittens.map((kitten) => kitten.breed),
    ]);
    const canTransferKittens = await canTransferLitterKittens(req);
    const transferLitterOptions = litter?.id && canTransferKittens
      ? await prisma.litter.findMany({
          where: {
            ...scopedOwner,
            NOT: { id: litter.id },
          },
          orderBy: [{ litterBirthDate: "desc" }, { litterNumber: "desc" }, { id: "desc" }],
        })
      : [];

    return {
      user: req.user,
      currentPath: req.path,
      females: females.filter(canAppearAsLitterParent).map((cat) => ({
        ...cat,
        displayName: getFullCatName(cat, catteryNameByUserId.get(cat.ownerId) || catteryName),
      })),
      males: males.filter(canAppearAsLitterParent).map((cat) => ({
        ...cat,
        displayName: getFullCatName(cat, catteryNameByUserId.get(cat.ownerId) || catteryName),
      })),
      breeds: selectedBreeds,
      deathCausesAtBirth: DEATH_CAUSES_AT_BIRTH,
      deathCausesAfterBirth: DEATH_CAUSES_AFTER_BIRTH,
      deadAtBirthCauses: parseJsonArray(litter?.deadAtBirthCausesJson),
      deadAfterBirthCauses: parseJsonArray(litter?.deadAfterBirthCausesJson),
      litter,
      kittens,
      availableMicrochips,
      litterHistoryByFemaleId,
      transferLitterOptions: transferLitterOptions.map((item) => ({
        id: item.id,
        label: buildLitterLabel(item),
      })),
      canTransferKittens,
      catteryName,
      kittenNameMaxLength,
      error,
      success: false,
    };
  }

  async function ensureUniqueMicrochips(kittens, currentLitterId = null, ownerId = null) {
    const seen = new Set();
    for (const kitten of kittens) {
      const mc = normalizeMicrochip(kitten.microchip);
      if (!mc) continue;

      if (seen.has(mc)) {
        const error = new Error("Existe microchip repetido entre os filhotes desta ninhada.");
        error.code = "DUPLICATE_KITTEN_MICROCHIP";
        throw error;
      }
      seen.add(mc);

      const existingCat = await prisma.cat.findUnique({
        where: { microchip: mc },
      });
      if (existingCat && !kitten.kittenCatId) {
        const error = new Error(`O microchip ${mc} já está cadastrado em outro gato.`);
        error.code = "DUPLICATE_CAT_MICROCHIP";
        throw error;
      }
      if (existingCat && kitten.kittenCatId && existingCat.id !== kitten.kittenCatId) {
        const error = new Error(`O microchip ${mc} já está cadastrado em outro gato.`);
        error.code = "DUPLICATE_CAT_MICROCHIP";
        throw error;
      }

      const publicRegistration = await prisma.publicMicrochipRegistration.findUnique({
        where: { microchip: mc },
        select: { id: true },
      });
      if (publicRegistration) {
        const error = new Error(`O microchip ${mc} já está cadastrado no sistema público.`);
        error.code = "DUPLICATE_PUBLIC_MICROCHIP";
        throw error;
      }

      if (ownerId) {
        const inventoryRows = await prisma.$queryRaw`
          SELECT "userId"
          FROM "UserMicrochipInventory"
          WHERE "microchip" = ${mc}
            AND "deletedAt" IS NULL
        `;
        if (inventoryRows.some((row) => Number(row.userId) !== Number(ownerId))) {
          const error = new Error(`O microchip ${mc} já está reservado por outro usuário.`);
          error.code = "DUPLICATE_INVENTORY_MICROCHIP";
          throw error;
        }
      }
    }

    const filters = seen.size ? Array.from(seen) : [];
    if (!filters.length) return;

    const existingKittens = await prisma.litterKitten.findMany({
      where: {
        microchip: { in: filters },
        ...(currentLitterId ? { NOT: { litterId: currentLitterId } } : {}),
      },
    });

    if (existingKittens.length) {
      const error = new Error("Um dos microchips já está vinculado a outro filhote.");
      error.code = "DUPLICATE_KITTEN_MICROCHIP";
      throw error;
    }
  }

  function parseKittenRows(body, existingKittens = [], kittenNameMaxLength = 30) {
    const femaleCount = Number(body.femaleCount || 0);
    const maleCount = Number(body.maleCount || 0);
    const litterCount = femaleCount + maleCount;
    const kittens = [];

    for (let i = 0; i < litterCount; i += 1) {
      const existing = existingKittens[i] || null;
      kittens.push({
        existingId: body[`kitten_id_${i}`] ? Number(body[`kitten_id_${i}`]) : existing?.id || null,
        kittenCatId: body[`kitten_cat_id_${i}`] ? Number(body[`kitten_cat_id_${i}`]) : existing?.kittenCatId || null,
        index: i + 1,
        kittenNumber: body[`kitten_number_${i}`] || null,
        name: body[`kitten_name_${i}`]
          ? body[`kitten_name_${i}`].trim().slice(0, kittenNameMaxLength)
          : null,
        sex: body[`kitten_sex_${i}`] || null,
        breed: body[`kitten_breed_${i}`] || null,
        emsEyes: body[`kitten_ems_${i}`] || null,
        microchip: normalizeMicrochip(body[`kitten_microchip_${i}`]),
        breeding: body[`kitten_breeding_${i}`] || null,
        breedingRole: null,
        individualNotes: cleanLongText(body[`kitten_individual_notes_${i}`]),
        deceased: body[`kitten_deceased_${i}`] === "on",
      });
    }

    return { femaleCount, maleCount, litterCount, kittens };
  }

  function ensureKittensMicrochipRules(kittens, litterBirthDate) {
    kittens.forEach((kitten) => {
      ensureMicrochipWhenRequired({
        microchip: kitten.microchip,
        birthDate: litterBirthDate,
        deceased: kitten.deceased === true,
        label: `Filhote ${kitten.index}`,
        allowUnderFourMonths: true,
      });
    });
  }

  async function syncKittenCat(tx, litter, kitten, motherCat, fatherCat) {
    const catPayload = {
      ownerId: litter.ownerId,
      country: motherCat?.country || fatherCat?.country || null,
      titleBeforeName: null,
      titleAfterName: null,
      name: kitten.name || "",
      kittenNumber: kitten.kittenNumber || null,
      microchip: kitten.microchip,
      birthDate: litter.litterBirthDate || null,
      gender: kitten.sex || null,
      neutered: kitten.breeding === "NOT_FOR_BREEDING",
      breed: kitten.breed || litter.litterBreed || null,
      emsCode: kitten.emsEyes || null,
      pedigreeType: null,
      pedigreeNumber: null,
      breederType: "Eu Mesmo",
      breederName: null,
      ownershipType: "OWNER",
      currentOwnerId: litter.ownerId,
      delivered: false,
      fatherId: fatherCat?.id || null,
      fatherName: fatherCat?.name || litter.maleName || null,
      fatherBreed: fatherCat?.breed || litter.maleBreed || null,
      fatherEmsCode: fatherCat?.emsCode || litter.maleEms || null,
      motherId: motherCat?.id || null,
      motherName: motherCat?.name || litter.femaleName || null,
      motherBreed: motherCat?.breed || litter.femaleBreed || null,
      motherEmsCode: motherCat?.emsCode || litter.femaleEms || null,
      historyNotes: kitten.individualNotes || null,
      deceased: kitten.deceased,
      status: "APROVADO",
    };

    if (kitten.kittenCatId) {
      await tx.cat.update({
        where: { id: kitten.kittenCatId },
        data: {
          ...catPayload,
          ...(kitten.deceased ? { kittenAvailabilityStatus: "DECEASED" } : {}),
        },
      });
      return kitten.kittenCatId;
    }

    const created = await tx.cat.create({
      data: {
        ...catPayload,
        kittenAvailabilityStatus: kitten.deceased ? "DECEASED" : "UNAVAILABLE",
      },
    });
    return created.id;
  }

  async function syncMicrochipInventoryForLitter(tx, ownerId, persistedKittens, removedKittens = []) {
    for (const kitten of [...persistedKittens, ...removedKittens]) {
      if (kitten.id) {
        await tx.$executeRaw`
          UPDATE "UserMicrochipInventory"
          SET "linkedCatId" = NULL,
              "linkedKittenId" = NULL,
              "updatedAt" = CURRENT_TIMESTAMP
          WHERE "userId" = ${ownerId}
            AND "linkedKittenId" = ${kitten.id}
            AND "deletedAt" IS NULL
        `;
      }
      if (kitten.kittenCatId) {
        await tx.$executeRaw`
          UPDATE "UserMicrochipInventory"
          SET "linkedCatId" = NULL,
              "linkedKittenId" = NULL,
              "updatedAt" = CURRENT_TIMESTAMP
          WHERE "userId" = ${ownerId}
            AND "linkedCatId" = ${kitten.kittenCatId}
            AND "deletedAt" IS NULL
        `;
      }
    }

    for (const kitten of persistedKittens) {
      const microchip = normalizeMicrochip(kitten.microchip);
      if (!microchip) continue;
      await tx.$executeRaw`
        UPDATE "UserMicrochipInventory"
        SET "linkedCatId" = ${kitten.kittenCatId || null},
            "linkedKittenId" = ${kitten.id || null},
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "userId" = ${ownerId}
          AND "microchip" = ${microchip}
          AND "deletedAt" IS NULL
      `;
    }
  }

  async function deleteGeneratedKittenCat(tx, catId) {
    await tx.revenueEntry.updateMany({ where: { kittenId: catId }, data: { kittenId: null } });
    await tx.catteryDocument.updateMany({ where: { catId }, data: { catId: null } });
    await tx.cat.updateMany({ where: { fatherId: catId }, data: { fatherId: null } });
    await tx.cat.updateMany({ where: { motherId: catId }, data: { motherId: null } });
    await tx.matingPlan.deleteMany({
      where: {
        OR: [{ femaleCatId: catId }, { maleCatId: catId }],
      },
    });
    await tx.transferRequest.deleteMany({ where: { catId } });
    await tx.litterKitten.updateMany({ where: { kittenCatId: catId }, data: { kittenCatId: null } });
    await tx.$executeRaw`DELETE FROM "CatHistoryEntry" WHERE "catId" = ${catId}`;
    await tx.$executeRaw`DELETE FROM "VaccinationPlan" WHERE "catId" = ${catId}`;
    await tx.$executeRaw`DELETE FROM "DewormingPlan" WHERE "catId" = ${catId}`;
    await tx.$executeRaw`DELETE FROM "WeighingPlan" WHERE "catId" = ${catId}`;
    await tx.$executeRaw`DELETE FROM "ExamPlan" WHERE "catId" = ${catId}`;
    await tx.$executeRaw`DELETE FROM "SecondCopyRequest" WHERE "catId" = ${catId}`;
    await tx.catTreatment.deleteMany({ where: { catId } });
    await tx.cat.delete({ where: { id: catId } });
  }

  async function updateLitterCountsFromKittens(tx, litterId) {
    const kittens = await tx.litterKitten.findMany({
      where: { litterId },
      select: { sex: true },
    });
    const femaleCount = kittens.filter((kitten) => kitten.sex === "F").length;
    const maleCount = kittens.filter((kitten) => kitten.sex === "M").length;
    await tx.litter.update({
      where: { id: litterId },
      data: {
        femaleCount,
        maleCount,
        litterCount: kittens.length,
      },
    });
  }

  async function deleteLitterCascade(tx, litter) {
    const kittens = litter.kittens || [];
    await syncMicrochipInventoryForLitter(
      tx,
      litter.ownerId,
      [],
      kittens.map((kitten) => ({
        id: kitten.id,
        kittenCatId: kitten.kittenCatId || null,
      }))
    );

    for (const kitten of kittens) {
      if (kitten.kittenCatId) {
        await deleteGeneratedKittenCat(tx, kitten.kittenCatId);
      }
    }

    await tx.litterKitten.deleteMany({ where: { litterId: litter.id } });
    await tx.serviceRequest.updateMany({
      where: { litterId: litter.id },
      data: { litterId: null },
    });
    await tx.litter.delete({ where: { id: litter.id } });
  }

  async function updateKittenCatForTransferredLitter(tx, kitten, targetLitter) {
    if (!kitten.kittenCatId) return;
    const motherCat = targetLitter.femaleMicrochip
      ? await tx.cat.findFirst({
          where: {
            ownerId: targetLitter.ownerId || undefined,
            microchip: targetLitter.femaleMicrochip,
          },
        })
      : null;
    const fatherCat = targetLitter.maleMicrochip
      ? await tx.cat.findFirst({
          where: {
            ownerId: targetLitter.ownerId || undefined,
            microchip: targetLitter.maleMicrochip,
          },
        })
      : null;

    await tx.cat.update({
      where: { id: kitten.kittenCatId },
      data: {
        birthDate: targetLitter.litterBirthDate || null,
        fatherId: fatherCat?.id || null,
        fatherName: fatherCat?.name || targetLitter.maleName || null,
        fatherBreed: fatherCat?.breed || targetLitter.maleBreed || null,
        fatherEmsCode: fatherCat?.emsCode || targetLitter.maleEms || null,
        motherId: motherCat?.id || null,
        motherName: motherCat?.name || targetLitter.femaleName || null,
        motherBreed: motherCat?.breed || targetLitter.femaleBreed || null,
        motherEmsCode: motherCat?.emsCode || targetLitter.femaleEms || null,
      },
    });
  }

  async function persistLitter(tx, payload, existingLitter = null) {
    const motherCat = payload.femaleCatId
      ? await tx.cat.findUnique({ where: { id: payload.femaleCatId } })
      : null;
    const fatherCat = payload.maleCatId
      ? await tx.cat.findUnique({ where: { id: payload.maleCatId } })
      : null;

    const litterData = {
      ownerId: payload.ownerId || existingLitter?.ownerId || null,
      litterNumber: payload.litterNumber,
      femaleName: motherCat?.name || null,
      femaleBreed: motherCat?.breed || null,
      femaleEms: motherCat?.emsCode || null,
      femaleMicrochip: motherCat?.microchip || null,
      maleName: fatherCat?.name || null,
      maleBreed: fatherCat?.breed || null,
      maleEms: fatherCat?.emsCode || null,
      maleMicrochip: fatherCat?.microchip || null,
      litterBirthDate: payload.litterBirthDate,
      femaleCount: payload.femaleCount,
      maleCount: payload.maleCount,
      litterCount: payload.litterCount,
      deadCount: payload.deadCount,
      deadAtBirthCount: payload.deadAtBirthCount,
      deadAtBirthMaleCount: payload.deadAtBirthMaleCount,
      deadAtBirthFemaleCount: payload.deadAtBirthFemaleCount,
      deadAtBirthCausesJson: JSON.stringify(payload.deadAtBirthCauses || []),
      deadAfterBirthCount: payload.deadAfterBirthCount,
      deadAfterBirthMaleCount: payload.deadAfterBirthMaleCount,
      deadAfterBirthFemaleCount: payload.deadAfterBirthFemaleCount,
      deadAfterBirthCausesJson: JSON.stringify(payload.deadAfterBirthCauses || []),
      historyNotes: payload.historyNotes || null,
      litterBreed: payload.kittens[0]?.breed || existingLitter?.litterBreed || null,
      catteryName: payload.catteryName || existingLitter?.catteryName || null,
    };

    const litter = existingLitter
      ? await tx.litter.update({ where: { id: existingLitter.id }, data: litterData })
      : await tx.litter.create({ data: litterData });

    const existingIds = new Set((existingLitter?.kittens || []).map((kitten) => kitten.id));
    const keptIds = new Set();
    const persistedKittens = [];
    const removedKittens = [];

    for (const kitten of payload.kittens) {
      const kittenCatId = await syncKittenCat(tx, litter, kitten, motherCat, fatherCat);
      const kittenData = {
        index: kitten.index,
        kittenNumber: kitten.kittenNumber,
        name: kitten.name,
        breed: kitten.breed,
        emsEyes: kitten.emsEyes,
        sex: kitten.sex,
        microchip: kitten.microchip,
        breeding: kitten.breeding,
        breedingRole: kitten.breedingRole,
        individualNotes: kitten.individualNotes,
        deceased: kitten.deceased,
        kittenCatId,
      };

      if (kitten.existingId) {
        keptIds.add(kitten.existingId);
        await tx.litterKitten.update({
          where: { id: kitten.existingId },
          data: kittenData,
        });
        persistedKittens.push({ id: kitten.existingId, kittenCatId, microchip: kitten.microchip });
      } else {
        const created = await tx.litterKitten.create({
          data: {
            litterId: litter.id,
            ...kittenData,
          },
        });
        keptIds.add(created.id);
        persistedKittens.push({ id: created.id, kittenCatId, microchip: kitten.microchip });
      }
    }

    for (const existingId of existingIds) {
      if (!keptIds.has(existingId)) {
        const kitten = existingLitter.kittens.find((item) => item.id === existingId);
        removedKittens.push({ id: existingId, kittenCatId: kitten?.kittenCatId || null });
        if (kitten?.kittenCatId) {
          await deleteGeneratedKittenCat(tx, kitten.kittenCatId);
        }
        await tx.litterKitten.delete({ where: { id: existingId } });
      }
    }

    await syncMicrochipInventoryForLitter(tx, litter.ownerId, persistedKittens, removedKittens);

    return litter;
  }

  router.get(
    "/admin/litters",
    requireAuth,
    requirePermission("admin.litters"),
    async (req, res) => {
      const selectedOwnerId = null;
      const users = [];
      const litters = await prisma.litter.findMany({
        where: ownerScope(req),
        include: { _count: { select: { kittens: true } } },
        orderBy: [{ litterBirthDate: "desc" }, { litterNumber: "desc" }, { id: "desc" }],
      });

      res.render("admin-litters/list", {
        user: req.user,
        currentPath: req.path,
        users,
        selectedOwnerId,
        deleted: req.query.deleted === "1",
        litters: litters.map((litter) => ({
          ...litter,
          label: buildLitterLabel(litter),
        })),
      });
    }
  );

  router.get(
    "/admin/litters/new",
    requireAuth,
    requirePermission("admin.litters"),
    async (req, res) => {
      res.render("admin-litters/form", {
        ...(await buildFormContext(req, null)),
        formTitle: "Nova Ninhada",
        formAction: "/admin/litters",
        cancelPath: "/admin/litters",
      });
    }
  );

  router.post(
    "/admin/litters",
    requireAuth,
    requirePermission("admin.litters"),
    async (req, res) => {
      try {
        const catteryName = await getCatteryNameForUser(req.session.userId);
        const kittenNameMaxLength = getKittenNameMaxLength(catteryName);
        const { femaleCount, maleCount, litterCount, kittens } = parseKittenRows(
          req.body,
          [],
          kittenNameMaxLength
        );
        await ensureLitterCreationLimits(req, kittens.length);
        await ensureUniqueMicrochips(kittens, null, req.session.userId);
        const deadAtBirthCount = Number(req.body.deadAtBirthCount || 0);
        const deadAfterBirthCount = Number(req.body.deadAfterBirthCount || 0);
        const deadAtBirthCauses = parseDeathCauses(
          req.body,
          "deadAtBirthCause",
          deadAtBirthCount,
          DEATH_CAUSES_AT_BIRTH
        );
        const deadAfterBirthCauses = parseDeathCauses(
          req.body,
          "deadAfterBirthCause",
          deadAfterBirthCount,
          DEATH_CAUSES_AFTER_BIRTH
        );
        const litterBirthDate = req.body.litterBirthDate ? new Date(req.body.litterBirthDate) : null;
        ensureKittensMicrochipRules(kittens, litterBirthDate);
        if (kittens.length) await ensureValidLitterBirthSpacing(
          req,
          req.body.femaleCatId ? Number(req.body.femaleCatId) : null,
          litterBirthDate
        );

        const payload = {
          ownerId: req.session.userId,
          catteryName,
          litterNumber: req.body.litterNumber?.trim().slice(0, 5).padStart(3, "0") || null,
          femaleCatId: req.body.femaleCatId ? Number(req.body.femaleCatId) : null,
          maleCatId: req.body.maleCatId ? Number(req.body.maleCatId) : null,
          litterBirthDate,
          femaleCount,
          maleCount,
          litterCount,
          kittens,
          deadCount: deadAtBirthCount + deadAfterBirthCount,
          deadAtBirthCount,
          deadAtBirthMaleCount: Number(req.body.deadAtBirthMaleCount || 0),
          deadAtBirthFemaleCount: Number(req.body.deadAtBirthFemaleCount || 0),
          deadAtBirthCauses,
          deadAfterBirthCount,
          deadAfterBirthMaleCount: Number(req.body.deadAfterBirthMaleCount || 0),
          deadAfterBirthFemaleCount: Number(req.body.deadAfterBirthFemaleCount || 0),
          deadAfterBirthCauses,
          historyNotes: req.body.historyNotes || null,
        };

        if (
          !(await ensureCatAccess(req, payload.femaleCatId)) ||
          !(await ensureCatAccess(req, payload.maleCatId))
        ) {
          return res.status(403).send("Você não pode usar gatos de outro cadastro.");
        }

        const litter = await prisma.$transaction(async (tx) =>
          persistLitter(tx, payload, null)
        );

        res.redirect(`/admin/litters/${litter.id}?saved=1`);
      } catch (err) {
        const litter = {
          ...req.body,
          deadAtBirthCausesJson: JSON.stringify([].concat(req.body.deadAtBirthCause || []).filter(Boolean)),
          deadAfterBirthCausesJson: JSON.stringify([].concat(req.body.deadAfterBirthCause || []).filter(Boolean)),
          kittens: parseKittenRows(req.body).kittens,
        };

        res.status(400).render("admin-litters/form", {
          ...(await buildFormContext(req, litter, err.message || "Erro ao salvar a ninhada.")),
          formTitle: "Nova Ninhada",
          formAction: "/admin/litters",
          cancelPath: "/admin/litters",
        });
      }
    }
  );

  router.post(
    "/admin/litters/:id/delete",
    requireAuth,
    requirePermission("admin.litters"),
    async (req, res) => {
      const litter = await prisma.litter.findUnique({
        where: { id: Number(req.params.id) },
        include: { kittens: true },
      });

      if (!litter) {
        return res.status(404).send("Ninhada não encontrada.");
      }

      if (!(await ensureLitterAccess(req, litter.id))) {
        return res.status(403).send("Você não pode excluir esta ninhada.");
      }

      try {
        await prisma.$transaction(
          async (tx) => {
            await deleteLitterCascade(tx, litter);
          },
          {
            maxWait: 10000,
            timeout: 60000,
          }
        );
        res.redirect("/admin/litters?deleted=1");
      } catch (err) {
        console.error("Erro ao excluir ninhada:", err);
        const message = /transaction|transa[cç][aã]o/i.test(err.message || "")
          ? "A exclusão demorou mais que o esperado. Tente novamente; se persistir, entre em contato com o suporte."
          : err.message || "Erro ao excluir a ninhada.";
        res.status(400).send(message);
      }
    }
  );

  router.post(
    "/admin/litters/:id/kittens/:kittenId/transfer",
    requireAuth,
    requirePermission("admin.litters"),
    async (req, res) => {
      const sourceLitterId = Number(req.params.id);
      const kittenId = Number(req.params.kittenId);
      const targetLitterId = Number(req.body.targetLitterId || "");

      if (!Number.isFinite(targetLitterId) || targetLitterId <= 0 || targetLitterId === sourceLitterId) {
        return res.status(400).send("Selecione uma ninhada de destino válida.");
      }

      const [sourceLitter, targetLitter, kitten] = await Promise.all([
        prisma.litter.findUnique({ where: { id: sourceLitterId } }),
        prisma.litter.findUnique({ where: { id: targetLitterId } }),
        prisma.litterKitten.findUnique({ where: { id: kittenId } }),
      ]);

      if (!sourceLitter || !targetLitter || !kitten || kitten.litterId !== sourceLitterId) {
        return res.status(404).send("Filhote ou ninhada não encontrados.");
      }

      if (
        !(await ensureLitterAccess(req, sourceLitterId)) ||
        !(await ensureLitterAccess(req, targetLitterId))
      ) {
        return res.status(403).send("Você não tem acesso às ninhadas informadas.");
      }

      if (!(await canTransferLitterKittens(req))) {
        return res.status(403).send("Você não tem autorização para transferir filhotes entre ninhadas.");
      }

      try {
        await prisma.$transaction(async (tx) => {
          const lastTargetKitten = await tx.litterKitten.findFirst({
            where: { litterId: targetLitterId },
            orderBy: { index: "desc" },
            select: { index: true },
          });
          const nextIndex = Number(lastTargetKitten?.index || 0) + 1;

          await tx.litterKitten.update({
            where: { id: kitten.id },
            data: {
              litterId: targetLitterId,
              index: nextIndex,
              transferOriginParents: kitten.transferOriginParents || buildLitterParentsLabel(sourceLitter),
              transferOriginBirthDate: kitten.transferOriginBirthDate || sourceLitter.litterBirthDate || null,
            },
          });

          await updateKittenCatForTransferredLitter(tx, kitten, targetLitter);
          await updateLitterCountsFromKittens(tx, sourceLitterId);
          await updateLitterCountsFromKittens(tx, targetLitterId);
        });

        res.redirect(`/admin/litters/${sourceLitterId}?saved=1`);
      } catch (err) {
        console.error("Erro ao transferir filhote:", err);
        res.status(400).send(err.message || "Erro ao transferir o filhote.");
      }
    }
  );

  router.post(
    "/admin/litters/:id/kittens/:kittenId/delete",
    requireAuth,
    requirePermission("admin.litters"),
    async (req, res) => {
      const litterId = Number(req.params.id);
      const kittenId = Number(req.params.kittenId);

      const [litter, kitten] = await Promise.all([
        prisma.litter.findUnique({ where: { id: litterId }, select: { id: true, ownerId: true } }),
        prisma.litterKitten.findUnique({ where: { id: kittenId } }),
      ]);

      if (!litter || !kitten || kitten.litterId !== litterId) {
        return res.status(404).send("Filhote ou ninhada não encontrados.");
      }

      if (!(await ensureLitterAccess(req, litterId))) {
        return res.status(403).send("Você não tem acesso a esta ninhada.");
      }

      if (!(await canTransferLitterKittens(req))) {
        return res.status(403).send("Você não tem autorização para excluir filhotes da ninhada.");
      }

      try {
        await prisma.$transaction(
          async (tx) => {
            await syncMicrochipInventoryForLitter(
              tx,
              litter.ownerId,
              [],
              [{
                id: kitten.id,
                kittenCatId: kitten.kittenCatId || null,
              }]
            );

            if (kitten.kittenCatId) {
              await deleteGeneratedKittenCat(tx, kitten.kittenCatId);
            }

            await tx.litterKitten.delete({ where: { id: kitten.id } });
            await updateLitterCountsFromKittens(tx, litterId);
          },
          {
            maxWait: 10000,
            timeout: 60000,
          }
        );

        res.redirect(`/admin/litters/${litterId}?saved=1`);
      } catch (err) {
        console.error("Erro ao excluir filhote:", err);
        res.status(400).send(err.message || "Erro ao excluir o filhote.");
      }
    }
  );

  router.get(
    "/admin/litters/:id",
    requireAuth,
    requirePermission("admin.litters"),
    async (req, res) => {
      const litter = await prisma.litter.findUnique({
        where: { id: Number(req.params.id) },
        include: {
          kittens: { orderBy: { index: "asc" } },
        },
      });

      if (!litter) {
        return res.status(404).send("Ninhada não encontrada.");
      }

      if (!(await ensureLitterAccess(req, litter.id))) {
        return res.status(403).send("Você não tem acesso a esta ninhada.");
      }

      res.render("admin-litters/form", {
        ...(await buildFormContext(req, litter)),
        formTitle: "Editar Ninhada",
        formAction: `/admin/litters/${litter.id}`,
        cancelPath: "/admin/litters",
        success: req.query.saved === "1",
      });
    }
  );

  router.post(
    "/admin/litters/:id",
    requireAuth,
    requirePermission("admin.litters"),
    async (req, res) => {
      const existingLitter = await prisma.litter.findUnique({
        where: { id: Number(req.params.id) },
        include: { kittens: { orderBy: { index: "asc" } } },
      });

      if (!existingLitter) {
        return res.status(404).send("Ninhada não encontrada.");
      }

      if (!(await ensureLitterAccess(req, existingLitter.id))) {
        return res.status(403).send("Você não pode editar esta ninhada.");
      }

      try {
        const catteryName = await getCatteryNameForUser(
          existingLitter.ownerId || req.session.userId,
          existingLitter
        );
        const kittenNameMaxLength = getKittenNameMaxLength(catteryName);
        const { femaleCount, maleCount, litterCount, kittens } = parseKittenRows(
          req.body,
          existingLitter.kittens,
          kittenNameMaxLength
        );
        await ensureKittenCreationLimit(
          req,
          Math.max(0, kittens.length - existingLitter.kittens.length)
        );
        await ensureUniqueMicrochips(kittens, existingLitter.id, existingLitter.ownerId || req.session.userId);
        const deadAtBirthCount = Number(req.body.deadAtBirthCount || 0);
        const deadAfterBirthCount = Number(req.body.deadAfterBirthCount || 0);
        const deadAtBirthCauses = parseDeathCauses(
          req.body,
          "deadAtBirthCause",
          deadAtBirthCount,
          DEATH_CAUSES_AT_BIRTH
        );
        const deadAfterBirthCauses = parseDeathCauses(
          req.body,
          "deadAfterBirthCause",
          deadAfterBirthCount,
          DEATH_CAUSES_AFTER_BIRTH
        );
        const litterBirthDate = req.body.litterBirthDate ? new Date(req.body.litterBirthDate) : null;
        ensureKittensMicrochipRules(kittens, litterBirthDate);
        if (kittens.length) await ensureValidLitterBirthSpacing(
          req,
          req.body.femaleCatId ? Number(req.body.femaleCatId) : null,
          litterBirthDate,
          existingLitter.id
        );

        const payload = {
          ownerId: existingLitter.ownerId || req.session.userId,
          catteryName,
          litterNumber: req.body.litterNumber?.trim().slice(0, 5).padStart(3, "0") || null,
          femaleCatId: req.body.femaleCatId ? Number(req.body.femaleCatId) : null,
          maleCatId: req.body.maleCatId ? Number(req.body.maleCatId) : null,
          litterBirthDate,
          femaleCount,
          maleCount,
          litterCount,
          kittens,
          deadCount: deadAtBirthCount + deadAfterBirthCount,
          deadAtBirthCount,
          deadAtBirthMaleCount: Number(req.body.deadAtBirthMaleCount || 0),
          deadAtBirthFemaleCount: Number(req.body.deadAtBirthFemaleCount || 0),
          deadAtBirthCauses,
          deadAfterBirthCount,
          deadAfterBirthMaleCount: Number(req.body.deadAfterBirthMaleCount || 0),
          deadAfterBirthFemaleCount: Number(req.body.deadAfterBirthFemaleCount || 0),
          deadAfterBirthCauses,
          historyNotes: req.body.historyNotes || null,
        };

        if (
          !(await ensureCatAccess(req, payload.femaleCatId)) ||
          !(await ensureCatAccess(req, payload.maleCatId))
        ) {
          return res.status(403).send("Você não pode usar gatos de outro cadastro.");
        }

        await prisma.$transaction(async (tx) =>
          persistLitter(tx, payload, existingLitter)
        );

        res.redirect(`/admin/litters/${existingLitter.id}?saved=1`);
      } catch (err) {
        const litter = {
          ...existingLitter,
          ...req.body,
          deadAtBirthCausesJson: JSON.stringify([].concat(req.body.deadAtBirthCause || []).filter(Boolean)),
          deadAfterBirthCausesJson: JSON.stringify([].concat(req.body.deadAfterBirthCause || []).filter(Boolean)),
          kittens: parseKittenRows(req.body, existingLitter.kittens).kittens,
        };
        res.status(400).render("admin-litters/form", {
          ...(await buildFormContext(req, litter, err.message || "Erro ao atualizar a ninhada.")),
          formTitle: "Editar Ninhada",
          formAction: `/admin/litters/${existingLitter.id}`,
          cancelPath: "/admin/litters",
        });
      }
    }
  );

  return router;
};
