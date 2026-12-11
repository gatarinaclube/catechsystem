require("dotenv").config({ quiet: true });
const { verifyStatusEmail } = require("../utils/mailer");

async function main() {
  console.log("Diagnóstico do envio de e-mails PetGus (nenhuma mensagem será enviada).");
  const missing = [];
  for (const suffix of ["HOST", "USER", "PASS"]) {
    const configured = [process.env[`PETGUS_SMTP_${suffix}`], process.env[`SMTP_${suffix}`]].some(value => value && value.trim());
    console.log(`PETGUS_SMTP_${suffix} / SMTP_${suffix}: ${configured ? "configurado" : "ausente"}`);
    if (!configured) missing.push(`PETGUS_SMTP_${suffix}`);
  }
  if (missing.length) {
    console.error(`Configure no ambiente do servidor: ${missing.join(", ")}.`);
    console.error("Configure também PETGUS_SMTP_PORT (465 ou 587, conforme o provedor) e PETGUS_MAIL_FROM com um remetente autorizado pelo provedor.");
    console.error("O endereço de destino não substitui a configuração do serviço de envio.");
    process.exitCode = 1;
    return;
  }
  try {
    await verifyStatusEmail();
    console.log("Conexão SMTP e autenticação verificadas. Nenhum e-mail foi enviado; a entrega ainda depende da autorização do remetente e da aceitação do provedor.");
  } catch (error) {
    const hints = {
      EAUTH: "Autenticação recusada: confira o usuário e a senha SMTP ou senha de aplicativo diretamente no painel do servidor.",
      ETIMEDOUT: "Tempo de conexão esgotado: confira a porta, o host e as restrições de saída da hospedagem.",
      ESOCKET: "Conexão SMTP interrompida: confira host, porta e configuração TLS.",
      ECONNECTION: "Não foi possível conectar ao servidor SMTP.",
      EDNS: "Não foi possível localizar o host SMTP. Confira o endereço fornecido pelo provedor.",
      SMTP_NOT_CONFIGURED: "A configuração SMTP está incompleta.",
    };
    console.error(hints[error.code] || "Não foi possível verificar o serviço de envio. Confira a configuração SMTP no servidor.");
    console.error("Diagnóstico:", { code: error.code || "UNKNOWN", responseCode: error.responseCode, command: error.command });
    process.exitCode = 1;
  }
}

main();
