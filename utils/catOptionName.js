function compact(value) { return String(value || "").replace(/\s+/g, " ").trim(); }
function escaped(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

// Selection labels only: never alter the registered name used in documents.
function catOptionName(cat, fallbackCattery = "") {
  if (!cat) return "Sem nome";
  let name = compact(cat.name || cat.selectName || cat.displayName || cat.label);
  const catteries = [...new Set([
    cat.catteryName, cat.litter?.catteryName, cat.litterKitten?.litter?.catteryName,
    cat.owner?.settings?.catteryName, cat.owner?.fifeCatteryName, fallbackCattery,
  ].flatMap((value) => [compact(value), compact(value).replace(/^gatil\s+/i, "")]).filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  for (let pass = 0; pass < 3; pass++) {
    if (cat.titleBeforeName) name = name.replace(new RegExp(`^${escaped(compact(cat.titleBeforeName))}\\s+`, "i"), "");
    if (cat.titleAfterName) name = name.replace(new RegExp(`\\s+${escaped(compact(cat.titleAfterName))}$`, "i"), "");
    name = name.replace(/^[A-Z]{2}\*\s*/i, "");
    for (const cattery of catteries) {
      name = name.replace(new RegExp(`^${escaped(cattery)}\\s+`, "i"), "");
      name = name.replace(new RegExp(`\\s+(?:(?:of|de|do|da|dos|das)\\s+)?${escaped(cattery)}$`, "i"), "");
    }
    name = compact(name);
  }
  return name || "Sem nome";
}

module.exports = { catOptionName };
