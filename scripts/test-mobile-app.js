const assert = require("node:assert/strict");
const { test } = require("node:test");
const session = require("express-session");
const ejs = require("ejs");
const sharp = require("sharp");
const { PrismaSessionStore, configureMobileSession, MOBILE_SESSION_TTL_MS, SESSION_TTL_MS } = require("../utils/prismaSessionStore");

test("atalho abre login na primeira vez e o painel com uma sessão autenticada", () => {
  const router = require("../modules/mobile-app")();
  const handler = router.stack.find((layer) => layer.route?.path === "/app").route.stack.at(-1).handle;
  for (const userId of [null, 7]) {
    const req = { session: { userId, cookie: new session.Cookie() } };
    let redirect;
    handler(req, { set() {}, redirect(value) { redirect = value; } });
    assert.equal(redirect, userId ? "/dashboard" : "/login");
    assert.equal(req.session.mobileApp, true);
    assert.equal(Boolean(req.session.mobileAuthenticatedAt), Boolean(userId));
    assert.ok(req.session.cookie.maxAge > MOBILE_SESSION_TTL_MS - 1000);
  }
});

test("sessão mensal vence em 30 dias sem prorrogar com acessos ou touch", async () => {
  const now = Date.now();
  const data = { userId: 7, cookie: new session.Cookie() };
  configureMobileSession(data, now);
  assert.equal(data.mobileAuthenticatedAt, now);
  configureMobileSession(data, now + 20 * 86400000);
  assert.equal(data.mobileAuthenticatedAt, now);
  assert.equal(data.cookie.originalMaxAge, 10 * 86400000);
  let row;
  const prisma = { webSession: {
    upsert: async ({ create }) => { row = create; },
    updateMany: async ({ data }) => Object.assign(row, data),
    findUnique: async () => row,
    deleteMany: async () => { row = null; },
  } };
  const store = new PrismaSessionStore(prisma, { cleanupIntervalMs: 0 });
  const call = (method, ...args) => new Promise((resolve, reject) => store[method](...args, (err, value) => err ? reject(err) : resolve(value)));
  data.cookie.expires = new Date(now + 90 * 86400000);
  await call("set", "mobile", data);
  assert.equal(row.expiresAt.getTime(), now + MOBILE_SESSION_TTL_MS);
  await call("touch", "mobile", data);
  assert.equal(row.expiresAt.getTime(), now + MOBILE_SESSION_TTL_MS);
  const restarted = new PrismaSessionStore(prisma, { cleanupIntervalMs: 0 });
  assert.equal((await new Promise((resolve) => restarted.get("mobile", (err, value) => resolve(value)))).userId, 7);
  await call("set", "mobile", { ...data, mobileAuthenticatedAt: now - MOBILE_SESSION_TTL_MS - 1000 });
  assert.equal(await call("get", "mobile"), null);
  configureMobileSession(data, now + 86400000, true);
  assert.equal(data.mobileAuthenticatedAt, now + 86400000);
  await call("destroy", "mobile");
  assert.equal(await call("get", "mobile"), null);
  assert.equal(SESSION_TTL_MS, 7 * 86400000);
});

test("manifesto e página de instalação não expõem dados de usuário e usam ícones quadrados", async () => {
  const router = require("../modules/mobile-app")();
  const handler = router.stack.find((layer) => layer.route?.path === "/app.webmanifest").route.stack.at(-1).handle;
  let manifest;
  handler({}, { type() { return this; }, send(value) { manifest = value; } });
  assert.equal(manifest.start_url, "/app");
  assert.equal(manifest.id, "/app");
  assert.equal(manifest.display, "standalone");
  assert.ok(!JSON.stringify(manifest).includes("token"));
  for (const size of [192, 512]) {
    const metadata = await sharp(`public/logos/petgus-app-${size}.png`).metadata();
    assert.equal(metadata.width, size);
    assert.equal(metadata.height, size);
  }
  const html = await ejs.renderFile("views/install-app.ejs");
  assert.ok(html.includes('/app.webmanifest'));
  assert.ok(html.includes("30 dias"));
  assert.ok(html.includes("Adicionar à Tela de Início"));
  assert.ok(html.includes('href="/app"'));
});
