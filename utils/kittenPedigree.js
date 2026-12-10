const fs = require("node:fs");
const path = require("node:path");
const { PDFDocument } = require("pdf-lib");
const sharp = require("sharp");

const UPLOADS_ROOT = process.env.UPLOADS_DIR || path.join(__dirname, "..", "public", "uploads");
const PEDIGREE_DIR = path.join(UPLOADS_ROOT, "kitten-pedigrees");

function pedigreePath(microchip) {
  const digits = String(microchip || "").replace(/\D/g, "");
  return /^\d{1,15}$/.test(digits) ? `/pedigree/${digits}` : null;
}

// Never accept URLs, arbitrary uploads, or paths outside the document folders.
function resolvePedigreeFile(value) {
  if (typeof value !== "string" || !/^\/uploads\/(cats|kitten-pedigrees)\/[^/\\]+\.(pdf|jpe?g|png|webp)$/i.test(value)) return null;
  const file = path.join(UPLOADS_ROOT, value.slice("/uploads/".length));
  try {
    return fs.statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

async function validatePedigree(buffer) {
  if (!buffer.subarray(0, 1024).includes(Buffer.from("%PDF-"))) throw new Error("Envie um pedigree em PDF válido.");
  try {
    const pdf = await PDFDocument.load(buffer);
    if (!pdf.getPageCount()) throw new Error("PDF sem páginas.");
    return pdf.getPageCount();
  } catch {
    throw new Error("Não foi possível abrir o PDF. Envie um arquivo válido e sem senha.");
  }
}

async function pedigreePageCount(file) {
  if (path.extname(file).toLowerCase() === ".pdf") {
    return validatePedigree(await fs.promises.readFile(file));
  }
  const metadata = await sharp(file).metadata();
  if (!["jpeg", "png", "webp"].includes(metadata.format)) throw new Error("Imagem de pedigree inválida.");
  return 1;
}

function pageNotFound() {
  const error = new Error("Página não encontrada.");
  error.status = 404;
  return error;
}

let activePreviews = 0;
async function renderPedigreePage(file, pageNumber) {
  if (activePreviews >= 2) {
    const error = new Error("Visualizador ocupado. Tente novamente em instantes.");
    error.status = 503;
    throw error;
  }
  activePreviews += 1;
  let task;
  try {
    if (path.extname(file).toLowerCase() !== ".pdf") {
      if (pageNumber !== 1) throw pageNotFound();
      await pedigreePageCount(file);
      return await sharp(file).rotate().resize({ width: 1600, height: 2200, fit: "inside", withoutEnlargement: true }).png().toBuffer();
    }
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const assets = path.dirname(require.resolve("pdfjs-dist/package.json"));
    task = getDocument({
      data: new Uint8Array(await fs.promises.readFile(file)),
      cMapUrl: path.join(assets, "cmaps") + path.sep,
      cMapPacked: true,
      standardFontDataUrl: path.join(assets, "standard_fonts") + path.sep,
      wasmUrl: path.join(assets, "wasm") + path.sep,
      isEvalSupported: false,
    });
    const pdf = await task.promise;
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > pdf.numPages) {
      throw pageNotFound();
    }
    const page = await pdf.getPage(pageNumber);
    const original = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(1600 / original.width, 2200 / original.height, 2) });
    const canvas = pdf.canvasFactory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
    try {
      await page.render({ canvasContext: canvas.context, viewport }).promise;
      return canvas.canvas.toBuffer("image/png");
    } finally {
      pdf.canvasFactory.destroy(canvas);
    }
  } finally {
    try { if (task) await task.destroy(); } finally { activePreviews -= 1; }
  }
}

module.exports = { PEDIGREE_DIR, pedigreePath, resolvePedigreeFile, validatePedigree, pedigreePageCount, renderPedigreePage };
