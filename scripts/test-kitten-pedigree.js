const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs/promises");
const path = require("node:path");
const { Readable } = require("node:stream");
const { PDFDocument } = require("pdf-lib");
const ejs = require("ejs");
const sharp = require("sharp");
const publicRouter = require("../modules/pedigree-public");
const { PEDIGREE_DIR, pedigreePath, resolvePedigreeFile, validatePedigree, pedigreePageCount, renderPedigreePage } = require("../utils/kittenPedigree");

function handler(router, route) {
  return router.stack.find(layer => layer.route?.path === route).route.stack.at(-1).handle;
}
function response() {
  return { code: 200, status(code) { this.code = code; return this; }, set() { return this; }, type(value) { this.contentType = value; return this; },
    render(view, data) { this.view = view; this.data = data; }, send(value) { this.body = value; return this; }, sendStatus(code) { this.code = code; },
    download(file, name) { this.file = file; this.filename = name; } };
}
async function pdfBuffer() {
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText("Pedigree de teste");
  pdf.addPage().drawText("Segunda pagina");
  return Buffer.from(await pdf.save());
}
async function fixture(t) {
  await fs.mkdir(PEDIGREE_DIR, { recursive: true });
  const name = `test-${process.pid}-${Math.random().toString(16).slice(2)}.pdf`;
  const file = path.join(PEDIGREE_DIR, name);
  await fs.writeFile(file, await pdfBuffer());
  t.after(() => fs.unlink(file));
  return { file, publicPath: `/uploads/kitten-pedigrees/${name}` };
}

test("entrada pública apresenta formulário que consulta com Enter sem exigir JavaScript ou login", async () => {
  const res = response();
  await handler(publicRouter({}), "/pedigree")({ query: {} }, res);
  assert.equal(res.code, 200);
  const html = await ejs.renderFile("views/pedigree-public.ejs", res.data);
  assert.match(html, /<form method="get" action="\/pedigree">/);
  assert.match(html, /name="microchip"/);
  assert.match(html, /type="submit"/);
  assert.ok(!html.includes("Filhote não encontrado"));
});

test("consulta remove pontos e espaços e direciona para a página do mesmo microchip", () => {
  const get = handler(publicRouter({}), "/pedigree");
  for (const value of ["901001000492643", "901.001.000.492.643", " 901.001.000.492.643 ", "901 001 000 492 643"]) {
    let location;
    get({ query: { microchip: value } }, { redirect(url) { location = url; } });
    assert.equal(location, "/pedigree/901001000492643");
  }
});

test("consulta rejeita valor vazio, letras, parâmetros múltiplos e números longos sem truncar o microchip", async () => {
  const get = handler(publicRouter({}), "/pedigree");
  for (const value of ["", "...", "abc901001000492643", "9010010004926430", ["123", "456"], { id: "123" }, "<script>"]) {
    const res = response();
    get({ query: { microchip: value } }, res);
    assert.equal(res.code, 400);
    const html = await ejs.renderFile("views/pedigree-public.ejs", res.data);
    assert.match(html, /Informe um microchip válido/);
    assert.ok(!html.includes('value="<script>"'));
  }
});

test("link usa somente dígitos e documentos ficam limitados às pastas de pedigree", async () => {
  assert.equal(pedigreePath("123.456.789.012.345"), "/pedigree/123456789012345");
  assert.equal(pedigreePath(null), null);
  assert.equal(pedigreePath("1234567890123456"), null);
  for (const value of ["/etc/passwd", "/uploads/cats/../../.env", "/uploads/cats/../file.pdf", "/uploads/contracts/a.pdf", "https://example.com/a.pdf"]) assert.equal(resolvePedigreeFile(value), null);
  await assert.rejects(validatePedigree(Buffer.from("not a pdf")), /PDF válido/);
});

test("página pendente mostra os pais sem expor caminhos, dados do usuário ou download", async (t) => {
  const doc = await fixture(t);
  const kitten = { name: "Bella", microchip: "123", ownerId: 9, pedigreeFile: null, father: { name: "Pai", pedigreeFile: doc.publicPath }, mother: null };
  const prisma = { cat: { findFirst: async ({ where }) => { assert.equal(where.microchip, "123"); assert.ok(where.OR); return kitten; } } };
  const res = response();
  await handler(publicRouter(prisma), "/pedigree/:microchip")({ params: { microchip: "123" } }, res);
  const html = await ejs.renderFile("views/pedigree-public.ejs", res.data);
  assert.match(html, /Federação Felina Brasileira \(FFB\)/);
  assert.match(html, /Visualizar pedigree/);
  assert.equal(res.data.parents[0].pages, 2);
  assert.equal(res.data.parents[1].pages, 0);
  assert.ok(!html.includes(doc.publicPath));
  assert.ok(!html.includes('href="/pedigree/123/download"'));
  assert.deepEqual(Object.keys(res.data.kitten), ["name", "microchip", "path"]);
});

test("pedigree liberado permite baixar somente o PDF do filhote e encerra acesso aos pais", async (t) => {
  const doc = await fixture(t);
  const kitten = { name: "Bella", microchip: "123", pedigreeFile: doc.publicPath };
  const router = publicRouter({ cat: { findFirst: async () => kitten } });
  const res = response();
  await handler(router, "/pedigree/:microchip")({ params: { microchip: "123" } }, res);
  assert.equal(res.data.ready, true);
  assert.deepEqual(res.data.parents, []);
  const html = await ejs.renderFile("views/pedigree-public.ejs", res.data);
  assert.match(html, /Baixar pedigree do filhote/);
  assert.ok(!html.includes(doc.publicPath));
  await handler(router, "/pedigree/:microchip/download")({ params: { microchip: "123" } }, res);
  assert.equal(res.file, doc.file);
  assert.equal(res.filename, "pedigree-123.pdf");
  await handler(router, "/pedigree/:microchip/:side/pagina/:page")({ params: { microchip: "123", side: "pai", page: "1" } }, res);
  assert.equal(res.code, 404);
});

test("pais sem vínculo direto são buscados pelo microchip da ninhada dentro do mesmo usuário", async () => {
  const calls = [];
  const kitten = { name: "Bella", microchip: "123", ownerId: 9, litterKitten: { litter: { maleMicrochip: "987.654", femaleMicrochip: "456.789" } } };
  const router = publicRouter({ cat: { findFirst: async (query) => { calls.push(query); return query.where.OR ? kitten : null; } } });
  await handler(router, "/pedigree/:microchip")({ params: { microchip: "123" } }, response());
  assert.deepEqual(calls.slice(1).map(query => query.where), [{ microchip: "987654", ownerId: 9 }, { microchip: "456789", ownerId: 9 }]);
});

test("microchip inválido ou ausente não permite download nem enumera os cadastros", async () => {
  let queries = 0;
  const router = publicRouter({ cat: { findFirst: async () => { queries++; return null; } } });
  for (const microchip of ["abc", "123.456", "1234567890123456"]) {
    const res = response();
    await handler(router, "/pedigree/:microchip")({ params: { microchip } }, res);
    assert.equal(res.code, 404);
  }
  assert.equal(queries, 0);
  const res = response();
  await handler(router, "/pedigree/:microchip/download")({ params: { microchip: "999" } }, res);
  assert.equal(res.code, 404);
});

test("visualização converte páginas em PNG e rejeita páginas inexistentes", async (t) => {
  const doc = await fixture(t);
  const png = await renderPedigreePage(doc.file, 1);
  const meta = await sharp(png).metadata();
  assert.equal(meta.format, "png");
  assert.ok(meta.width <= 1600 && meta.height <= 2200);
  await assert.rejects(renderPedigreePage(doc.file, 3), error => error.status === 404);
  const router = publicRouter({ cat: { findFirst: async () => ({ father: { pedigreeFile: doc.publicPath } }) } });
  const res = response();
  await handler(router, "/pedigree/:microchip/:side/pagina/:page")({ params: { microchip: "123", side: "pai", page: "2" } }, res);
  assert.equal(res.contentType, "png");
  assert.equal((await sharp(res.body).metadata()).format, "png");
});

test("pedigrees antigos em JPG, JPEG, PNG ou WebP aparecem como uma página sem expor o original", async (t) => {
  await fs.mkdir(PEDIGREE_DIR, { recursive: true });
  for (const extension of ["jpg", "jpeg", "png", "webp"]) {
    const name = `test-image-${process.pid}-${extension}.${extension}`;
    const file = path.join(PEDIGREE_DIR, name);
    const publicPath = `/uploads/kitten-pedigrees/${name}`;
    await sharp({ create: { width: 600, height: 400, channels: 3, background: "white" } }).toFormat(extension === "jpg" ? "jpeg" : extension).toFile(file);
    t.after(() => fs.unlink(file));
    assert.equal(resolvePedigreeFile(publicPath), file);
    assert.equal(await pedigreePageCount(file), 1);
    const png = await renderPedigreePage(file, 1);
    assert.equal((await sharp(png).metadata()).format, "png");
    await assert.rejects(renderPedigreePage(file, 2), error => error.status === 404);
    const router = publicRouter({ cat: { findFirst: async () => ({ name: "Brad", microchip: "901001000492643", father: { name: "KungsgardenCats Piece of Pie", pedigreeFile: publicPath } }) } });
    const res = response();
    await handler(router, "/pedigree/:microchip")({ params: { microchip: "901001000492643" } }, res);
    assert.equal(res.data.parents[0].pages, 1);
    const html = await ejs.renderFile("views/pedigree-public.ejs", res.data);
    assert.match(html, /Visualizar pedigree/);
    assert.ok(!html.includes(publicPath));
  }
});

test("download de pedigree antigo do filhote mantém a extensão do arquivo", async (t) => {
  await fs.mkdir(PEDIGREE_DIR, { recursive: true });
  const name = `test-download-${process.pid}.jpg`;
  const file = path.join(PEDIGREE_DIR, name);
  await sharp({ create: { width: 10, height: 10, channels: 3, background: "white" } }).jpeg().toFile(file);
  t.after(() => fs.unlink(file));
  const router = publicRouter({ cat: { findFirst: async () => ({ microchip: "123", pedigreeFile: `/uploads/kitten-pedigrees/${name}` }) } });
  const res = response();
  await handler(router, "/pedigree/:microchip/download")({ params: { microchip: "123" } }, res);
  assert.equal(res.filename, "pedigree-123.jpg");
  assert.equal(res.file, file);
});

function uploadRequest(buffer, fields = {}) {
  const boundary = "petgus-test-boundary";
  const pieces = Object.entries(fields).map(([key, value]) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`));
  if (buffer) pieces.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="pedigreeFile"; filename="pedigree.pdf"\r\nContent-Type: application/pdf\r\n\r\n`), buffer, Buffer.from("\r\n"));
  pieces.push(Buffer.from(`--${boundary}--\r\n`));
  const body = Buffer.concat(pieces);
  const req = Readable.from([body]);
  Object.assign(req, { params: { id: "12" }, session: { userId: 9, userRole: "PREMIUM" }, headers: { "content-type": `multipart/form-data; boundary=${boundary}`, "content-length": String(body.length) } });
  return req;
}

test("envio exige acesso ao filhote, valida o PDF, aplica limite e permite remoção", async (t) => {
  const auth = () => {};
  const permission = () => {};
  let stored = null;
  let access = true;
  const prisma = { cat: {
    findFirst: async ({ where }) => { assert.equal(where.id, 12); assert.equal(where.ownerId, 9); return access ? { id: 12, pedigreeFile: stored } : null; },
    update: async ({ data }) => { stored = data.pedigreeFile; },
  } };
  const router = require("../modules/kittens-admin")(prisma, auth, () => permission);
  const route = router.stack.find(layer => layer.route?.path === "/admin/kittens/:id/pedigree").route;
  assert.equal(route.stack[0].handle, auth);
  assert.equal(route.stack[1].handle, permission);
  const post = route.stack.at(-1).handle;
  const run = req => new Promise((resolve, reject) => {
    const res = response();
    res.redirect = url => resolve({ ...res, url });
    res.send = value => resolve({ ...res, body: value });
    Promise.resolve(post(req, res)).catch(reject);
  });
  t.after(async () => { const file = resolvePedigreeFile(stored); if (file) await fs.unlink(file); });
  let result = await run(uploadRequest(await pdfBuffer()));
  assert.equal(result.url, "/admin/kittens/12?saved=1");
  assert.ok(resolvePedigreeFile(stored));
  const firstFile = stored;
  result = await run(uploadRequest(Buffer.from("invalid pdf")));
  assert.match(result.url, /pedigreeError=/);
  assert.equal(stored, firstFile);
  result = await run(uploadRequest(Buffer.alloc(3 * 1024 * 1024)));
  assert.match(result.url, /pedigreeError=/);
  assert.equal(stored, firstFile);
  access = false;
  result = await run(uploadRequest(await pdfBuffer()));
  assert.equal(result.code, 404);
  assert.equal(stored, firstFile);
  access = true;
  result = await run(uploadRequest(null, { removePedigree: "1" }));
  assert.equal(result.url, "/admin/kittens/12?saved=1");
  assert.equal(stored, null);
  assert.equal(resolvePedigreeFile(firstFile), null);
});
