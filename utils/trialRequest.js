const COUNTRY_CODES = [
    "AF", "ZA", "AL", "DE", "AD", "AO", "AI", "AQ", "AG", "SA", "DZ", "AR", "AM", "AW", "AU", "AT", "AZ",
    "BS", "BH", "BD", "BB", "BE", "BZ", "BJ", "BM", "BY", "BO", "BA", "BW", "BR", "BN", "BG", "BF", "BI", "BT",
    "CV", "CM", "KH", "CA", "QA", "KZ", "TD", "CL", "CN", "CY", "CO", "KM", "CG", "CD", "KP", "KR", "CI", "CR",
    "HR", "CU", "CW", "DK", "DJ", "DM", "EG", "SV", "AE", "EC", "ER", "SK", "SI", "ES", "US", "EE", "SZ", "ET",
    "FJ", "PH", "FI", "FR", "GA", "GM", "GH", "GE", "GI", "GD", "GR", "GL", "GP", "GU", "GT", "GG", "GY", "GF",
    "GN", "GQ", "GW", "HT", "HN", "HK", "HU", "YE", "BV", "CX", "IM", "NF", "AX", "KY", "CC", "CK", "FO", "GS",
    "HM", "FK", "MP", "MH", "UM", "PN", "SB", "TC", "VG", "VI", "IN", "ID", "IR", "IQ", "IE", "IS", "IL", "IT",
    "JM", "JP", "JE", "JO", "KI", "XK", "KW", "LA", "LS", "LV", "LB", "LR", "LY", "LI", "LT", "LU", "MO", "MG",
    "MY", "MW", "MV", "ML", "MT", "MA", "MQ", "MU", "MR", "YT", "MX", "MM", "FM", "MZ", "MD", "MC", "MN", "ME",
    "MS", "NA", "NR", "NP", "NI", "NE", "NG", "NU", "NO", "NC", "NZ", "OM", "NL", "BQ", "PW", "PA", "PG", "PK",
    "PY", "PE", "PF", "PL", "PR", "PT", "KE", "KG", "GB", "CF", "MK", "CZ", "DO", "RE", "RO", "RW", "RU", "EH",
    "BL", "KN", "SM", "MF", "PM", "VC", "SH", "LC", "ST", "SN", "SL", "RS", "SC", "SG", "SX", "SY", "SO", "LK",
    "SD", "SS", "SE", "CH", "SR", "SJ", "TH", "TW", "TJ", "TZ", "IO", "PS", "TF", "TL", "TG", "TK", "TO", "TT",
    "TN", "TM", "TR", "TV", "UA", "UG", "UY", "UZ", "VU", "VA", "VE", "VN", "WF", "ZM", "ZW"
];

const names = new Intl.DisplayNames(["pt-BR"], { type: "region" });
const TRIAL_COUNTRIES = COUNTRY_CODES.map(code => ({ code, name: names.of(code) })).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
const BRAZIL_STATES = Object.entries({ AC:"Acre", AL:"Alagoas", AP:"Amapá", AM:"Amazonas", BA:"Bahia", CE:"Ceará", DF:"Distrito Federal", ES:"Espírito Santo", GO:"Goiás", MA:"Maranhão", MT:"Mato Grosso", MS:"Mato Grosso do Sul", MG:"Minas Gerais", PA:"Pará", PB:"Paraíba", PR:"Paraná", PE:"Pernambuco", PI:"Piauí", RJ:"Rio de Janeiro", RN:"Rio Grande do Norte", RS:"Rio Grande do Sul", RO:"Rondônia", RR:"Roraima", SC:"Santa Catarina", SP:"São Paulo", SE:"Sergipe", TO:"Tocantins" }).map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

function parseTrialRequest(body) {
  function text(key, max, required = false) {
    const value = typeof body[key] === "string" ? body[key].trim() : "";
    if ((required && !value) || value.length > max) throw new Error("Confira os campos obrigatórios e os limites de tamanho do formulário.");
    return value;
  }
  const name = text("name", 160, true);
  const email = text("email", 254, true).toLowerCase();
  const phone = text("phone", 40, true);
  const country = TRIAL_COUNTRIES.find(item => item.code === text("country", 2, true));
  if (!country) throw new Error("Selecione um país da lista.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Informe um e-mail válido.");
  if (!/^[+()\d\s.-]+$/.test(phone) || !/^\d{7,16}$/.test(phone.replace(/\D/g, ""))) throw new Error("Informe um telefone válido, incluindo o código de área.");
  let state = null;
  let city = "";
  if (country.code === "BR") {
    state = BRAZIL_STATES.find(item => item.code === text("state", 2, true));
    city = text("city", 120, true);
    if (!state) throw new Error("Selecione um estado brasileiro.");
  }
  const catteryName = text("catteryName", 160);
  const breed = text("breed", 160);
  const needs = text("needs", 3000);
  const details = [["País", country.name], ...(state ? [["Estado", state.name], ["Município", city]] : []), ["Nome do gatil", catteryName || "Não informado"], ["Raça que cria", breed || "Não informada"], ["Necessidades", needs || "Não informadas"]];
  return { name, email, phone, details, message: "Solicitação de teste gratuito de 7 dias\n" + details.map(([label, value]) => `${label}: ${value}`).join("\n") };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[char]));
}

function trialRequestHtml(data) {
  return `<div style="font-family:Arial,sans-serif;line-height:1.6"><h2>Solicitação de teste gratuito de 7 dias — PetGus</h2>${[["Nome completo", data.name], ["E-mail", data.email], ["Telefone", data.phone], ...data.details].map(([label, value]) => `<p><strong>${label}:</strong> ${escapeHtml(value).replace(/\n/g, "<br>")}</p>`).join("")}</div>`;
}

module.exports = { TRIAL_COUNTRIES, BRAZIL_STATES, parseTrialRequest, trialRequestHtml };
