const express = require("express");
const { configureMobileSession } = require("../utils/prismaSessionStore");

module.exports = () => {
  const router = express.Router();
  router.get("/instalar", (req, res) => res.render("install-app"));
  router.get("/app", (req, res) => {
    res.set("Cache-Control", "no-store");
    configureMobileSession(req.session);
    res.redirect(req.session.userId ? "/dashboard" : "/login");
  });
  router.get("/app.webmanifest", (req, res) => {
    res.type("application/manifest+json").send({
      id: "/app", name: "PetGus - Meu Gatil", short_name: "PetGus",
      description: "Acesso ao sistema de gestão do seu gatil.",
      lang: "pt-BR", start_url: "/app", scope: "/", display: "standalone",
      background_color: "#fafafa", theme_color: "#f39c12",
      icons: [192, 512].map((size) => ({ src: `/logos/petgus-app-${size}.png`, sizes: `${size}x${size}`, type: "image/png", purpose: "any" })),
    });
  });
  return router;
};
