const nodemailer = require("nodemailer");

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
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
    auth: { user, pass },
  });
}

async function sendStatusEmail({ to, subject, html, smtpConfig = null, from = null, attachments = [], replyTo = null }) {
  const transporter = getTransporter(smtpConfig);
  const smtpUser = String(smtpConfig?.user || envValue("PETGUS_SMTP_USER", "SMTP_USER")).trim();
  const authenticatedSender = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(smtpUser) ? `PetGus <${smtpUser}>` : null;
  // The contact recipient and the authenticated sender may use different domains.
  // Preserve configured/authorized senders instead of rewriting their addresses.
  const sender = from || smtpConfig?.from || envValue("PETGUS_MAIL_FROM") || authenticatedSender;
  if (!sender) {
    const error = new Error("Configure PETGUS_MAIL_FROM com um remetente autorizado pelo provedor SMTP.");
    error.code = "SMTP_FROM_NOT_CONFIGURED";
    throw error;
  }

  await transporter.sendMail({
    from: sender,
    to,
    subject,
    html,
    attachments,
    ...(replyTo ? { replyTo } : {}),
  });
}

async function verifyStatusEmail() {
  const transporter = getTransporter();
  try {
    await transporter.verify();
  } finally {
    transporter.close();
  }
}

module.exports = { sendStatusEmail, verifyStatusEmail };
