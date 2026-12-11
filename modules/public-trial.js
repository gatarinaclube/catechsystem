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
  try {
    await prisma.petgusPublicLead.create({ data: { name: data.name, email: data.email, phone: data.phone, message: data.message } });
    await sendStatusEmail({ to: PETGUS_CONTACT_EMAIL, subject: "PetGus — Solicitação de teste gratuito de 7 dias", html: trialRequestHtml(data), replyTo: data.email });
    return res.json({ message: "Solicitação enviada! Nossa equipe entrará em contato por e-mail para orientar você sobre o teste gratuito de 7 dias." });
  } catch (error) {
    console.error("Erro ao receber solicitação de teste PetGus:", error.message);
    return res.status(500).json({ error: "Não foi possível concluir o envio. Tente novamente ou escreva para contato@gatarina.com.br." });
  }
};
