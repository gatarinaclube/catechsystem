const nodemailer = require("nodemailer");
const { normalizePetgusContact } = require("./petgusContact");

const DEFAULT_PETGUS_FROM = "PetGus <contato@gatarina.com.br>";

function envValue(...names) {
  for (const name of names) {
    const value = process.env[name];
    if (value !== undefined && String(value).trim()) return value;
  }
  return "";
}

function getTransporter(customConfig = null) {
  const host = customConfig?.host || envValue("PETGUS_SMTP_HOST", "SMTP_HOST");
  const port = Number(customConfig?.port || envValue("PETGUS_SMTP_PORT", "SMTP_PORT") || 587);
  const user = customConfig?.user || envValue("PETGUS_SMTP_USER", "SMTP_USER");
  const pass = customConfig?.pass || envValue("PETGUS_SMTP_PASS", "SMTP_PASS");

  if (!host || !user || !pass) {
    const error = new Error("SMTP não configurado corretamente");
    error.code = "SMTP_NOT_CONFIGURED";
    throw error;
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: typeof customConfig?.secure === "boolean" ? customConfig.secure : port === 465,
    auth: { user, pass },
  });
}

async function sendStatusEmail({ to, subject, html, smtpConfig = null, from = null, attachments = [], replyTo = null }) {
  const transporter = getTransporter(smtpConfig);
  const sender = from || smtpConfig?.from || normalizePetgusContact(envValue("PETGUS_MAIL_FROM")) || DEFAULT_PETGUS_FROM;

  await transporter.sendMail({
    from: sender,
    to,
    subject,
    html,
    attachments,
    ...(replyTo ? { replyTo } : {}),
  });
}

module.exports = { sendStatusEmail };
