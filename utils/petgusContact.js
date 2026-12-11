const PETGUS_CONTACT_EMAIL = "contato@gatarina.com.br";

// Migrate the former platform address even when it remains in server settings.
function normalizePetgusContact(value) {
  return String(value || "").replace(/petgus@gatofilia\.com\.br/gi, PETGUS_CONTACT_EMAIL);
}

module.exports = { PETGUS_CONTACT_EMAIL, normalizePetgusContact };
