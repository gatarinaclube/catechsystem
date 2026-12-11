const assert = require("node:assert/strict");
const { test } = require("node:test");
const nodemailer = require("nodemailer");
const { sendStatusEmail } = require("../utils/mailer");

async function withSmtpEnv(from, callback) {
  const keys = ["PETGUS_SMTP_HOST", "PETGUS_SMTP_PORT", "PETGUS_SMTP_USER", "PETGUS_SMTP_PASS", "PETGUS_MAIL_FROM"];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  Object.assign(process.env, { PETGUS_SMTP_HOST: "smtp.example.com", PETGUS_SMTP_PORT: "587", PETGUS_SMTP_USER: "petgus@gatofilia.com.br", PETGUS_SMTP_PASS: "test-only" });
  if (from) process.env.PETGUS_MAIL_FROM = from;
  else delete process.env.PETGUS_MAIL_FROM;
  try { await callback(); } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

test("preserva o remetente SMTP autorizado e entrega ao contato Gatarina sem reescrever o endereço", async (t) => {
  let message;
  let config;
  t.mock.method(nodemailer, "createTransport", options => {
    config = options;
    return { sendMail: async value => { message = value; } };
  });
  await withSmtpEnv("PetGus <petgus@gatofilia.com.br>", async () => {
    await sendStatusEmail({ to: "contato@gatarina.com.br", subject: "Solicitação", html: "Dados", replyTo: "solicitante@example.com" });
    assert.equal(message.from, "PetGus <petgus@gatofilia.com.br>");
    assert.equal(message.to, "contato@gatarina.com.br");
    assert.equal(message.replyTo, "solicitante@example.com");
    assert.equal(config.auth.user, "petgus@gatofilia.com.br");
  });
});

test("sem remetente explícito usa o e-mail autenticado, e preserva remetentes próprios e aliases configurados", async (t) => {
  let message;
  t.mock.method(nodemailer, "createTransport", () => ({ sendMail: async value => { message = value; } }));
  await withSmtpEnv(null, async () => {
    await sendStatusEmail({ to: "contato@gatarina.com.br", subject: "Solicitação", html: "Dados" });
    assert.equal(message.from, "PetGus <petgus@gatofilia.com.br>");
    await sendStatusEmail({ to: "contato@gatarina.com.br", subject: "Solicitação", html: "Dados", smtpConfig: { user: "gatil@example.com", from: "Gatil <gatil@example.com>" } });
    assert.equal(message.from, "Gatil <gatil@example.com>");
  });
  await withSmtpEnv("Alias <autorizado@example.com>", async () => {
    await sendStatusEmail({ to: "contato@gatarina.com.br", subject: "Solicitação", html: "Dados" });
    assert.equal(message.from, "Alias <autorizado@example.com>");
  });
});
