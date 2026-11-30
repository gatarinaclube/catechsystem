const { parseDate } = require("./cattery-admin");

function dateKey(value) {
  const parsed = parseDate(value);
  return parsed ? parsed.toISOString().slice(0, 10) : null;
}

function isLitterFromMother(litter, mother) {
  if (litter.femaleMicrochip && mother.microchip) return litter.femaleMicrochip === mother.microchip;
  return Boolean(mother.name && litter.femaleName === mother.name);
}

function mergeLitterSpacingHistory(litters, manualDates = []) {
  const occupiedDates = new Set();
  const emptyDates = new Set();
  for (const litter of litters) {
    const key = dateKey(litter.litterBirthDate);
    if (!key) continue;
    const kittenCount = litter._count?.kittens ?? litter.kittens?.length ?? 0;
    (kittenCount > 0 ? occupiedDates : emptyDates).add(key);
  }
  // An empty registered litter must not re-enter the count via the manual history.
  // Keep manual dates for older litters that have no corresponding system record.
  const history = [].concat(manualDates || []).map(dateKey).filter((key) => key && (!emptyDates.has(key) || occupiedDates.has(key)));
  return [...new Set([...occupiedDates, ...history])].sort();
}

module.exports = { mergeLitterSpacingHistory, isLitterFromMother };
