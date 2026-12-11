const { sendStatusEmail } = require("../utils/mailer");
const { PETGUS_CONTACT_EMAIL } = require("../utils/petgusContact");
const { parseTrialRequest, trialRequestHtml } = require("../utils/trialRequest");

module.exports = (prisma) => async (req, res) => {
  let data;
  try {
    data = parseTrialRequest(req.body || {});
  } catch (error) {
    return res.status(422).json({ error: error.message });
  }
  let lead;
  try {
    lead = await prisma.petgusPublicLead.create({ data: { name: data.name, email: data.email, phone: data.phone, message: data.message } });
  } catch (error) {
    console.error("Erro ao registrar solicitação de teste PetGus:", { code: error.code, message: error.message });
    return res.status(500).json({ error: "Não foi possível concluir o envio. Tente novamente ou escreva para contato@gatarina.com.br." });
  }
  try {
    await sendStatusEmail({ to: PETGUS_CONTACT_EMAIL, subject: "PetGus — Solicitação de teste gratuito de 7 dias", html: trialRequestHtml(data), replyTo: data.email });
    return res.json({ message: "Solicitação enviada! Nossa equipe entrará em contato por e-mail para orientar você sobre o teste gratuito de 7 dias." });
  } catch (error) {
    // Separate delivery from storage so a failed e-mail doesn't invite duplicate requests.
    console.error("Erro ao enviar e-mail de solicitação de teste PetGus:", {
      leadId: lead?.id, code: error.code, responseCode: error.responseCode, command: error.command,
    });
    return res.status(502).json({ saved: true, error: "Sua solicitação foi registrada para nossa equipe, mas não foi possível encaminhar o e-mail para contato@gatarina.com.br. Não é necessário preencher novamente. Se desejar, entre em contato diretamente por e-mail." });
  }
};
