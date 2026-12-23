import type { getDocumentProxy } from "unpdf";
import { HttpError } from "./http";

export type Ocr = (image: Buffer, mime: string) => Promise<string>;
export type Progress = (processed: number, total: number) => Promise<void>;

type Pdf = Awaited<ReturnType<typeof getDocumentProxy>>;
type Page = Awaited<ReturnType<Pdf["getPage"]>>;

const imageEdge = 2048;
const maxScanPages = 30;
const canvasImport = () => import("@napi-rs/canvas");

// Decode only local image bytes. Re-encoding applies phone rotation and strips location metadata.
export async function prepareImage(bytes: Uint8Array, mime: string) {
  const format = mime === "image/png" ? "png" : "jpeg";
  const magic = format === "png" ? "89504e470d0a1a0a" : "ffd8ff";
  const invalid = () => new HttpError(422, "Choose a valid PNG or JPEG image under 36 megapixels.");
  if (Buffer.from(bytes.subarray(0, magic.length / 2)).toString("hex") !== magic) throw invalid();
  const { default: sharp } = await import("sharp");
  try {
    const image = sharp(bytes, { limitInputPixels: 36_000_000, failOn: "error" });
    const info = await image.metadata();
    if (info.format !== format || (info.pages ?? 1) > 1) throw invalid();
    image.autoOrient().resize(imageEdge, imageEdge, { fit: "inside", withoutEnlargement: true });
    return await (format === "png" ? image.png() : image.jpeg({ quality: 94 })).toBuffer();
  } catch {
    throw invalid();
  }
}

// Scans can have a selectable page number, header or watermark but no selectable body.
async function hasScan(page: Page, native: string) {
  if (!native.trim()) return true;
  if (native.length > 256) return false;
  const { getResolvedPDFJS } = await import("unpdf");
  const { OPS } = await getResolvedPDFJS();
  const { fnArray, argsArray } = await page.getOperatorList();
  return fnArray.some((op, index) => {
    const args = argsArray[index];
    if (op === OPS.paintImageXObject) return args[1] * args[2] >= 20_000;
    if (op === OPS.paintInlineImageXObject) return args[0].width * args[0].height >= 20_000;
    return false;
  });
}

async function renderScan(pdf: Pdf, page: Page) {
  const { renderPageAsImage } = await import("unpdf");
  const { width, height } = page.getViewport({ scale: 1 });
  const scale = Math.min(3, imageEdge / Math.max(width, height));
  if (!Number.isFinite(scale) || !(Math.min(width, height) * scale >= 1)) throw new Error("Invalid page size.");
  return Buffer.from(await renderPageAsImage(pdf, page.pageNumber, { canvasImport, scale }));
}

export async function readPdf(
  bytes: Uint8Array, ocr: Ocr | undefined, progress: Progress | undefined,
  append: (text: string, source: string) => void, warnings: string[],
) {
  const { getDocumentProxy, createIsomorphicCanvasFactory } = await import("unpdf");
  const CanvasFactory = ocr ? await createIsomorphicCanvasFactory(canvasImport) : undefined;
  const pdf = await getDocumentProxy(Uint8Array.from(bytes), {
    CanvasFactory, verbosity: 0, useWorkerFetch: false, enableXfa: false,
    maxImageSize: 16_000_000, canvasMaxAreaInBytes: 64_000_000, stopAtErrors: true,
  }).catch(() => { throw new HttpError(422, "Unable to read the PDF. Check for corruption or password protection."); });
  let scans = 0;
  try {
    if (pdf.numPages > 300) throw new HttpError(413, "The PDF exceeds 300 pages. Split it into smaller files.");
    // Process one page at a time to bound raster memory and check cancellation between pages.
    for (let number = 1; number <= pdf.numPages; number++) {
      const source = `Page ${number}`;
      let page: Page | undefined;
      let text = "";
      let raster: Buffer | undefined;
      try {
        page = await pdf.getPage(number);
        const content = await page.getTextContent({ disableNormalization: true });
        text = content.items.map(item => "str" in item ? item.str.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, " ") + (item.hasEOL ? "\n" : "") : "").join("");
        if (await hasScan(page, text)) {
          if (!ocr) warnings.push(`${source}: OCR unavailable. Scanned text could not be extracted.`);
          else if (scans >= maxScanPages) warnings.push(`${source}: OCR limit reached. Split scans into files of ${maxScanPages} pages or fewer.`);
          else raster = await renderScan(pdf, page);
        }
      } catch {
        warnings.push(`${source}: could not read the entire page. Check the original PDF.`);
      } finally {
        page?.cleanup();
      }
      if (raster && ocr) {
        scans++;
        const scanned = await ocr(raster, "image/png");
        if (!scanned.trim()) warnings.push(`${source}: OCR found no readable text.`);
        else if (!text.trim()) text = scanned;
        else {
          const nativeLines = new Set(text.split(/\r?\n/).map(line => line.trim()));
          const extra = scanned.split(/\r?\n/).filter(line => !nativeLines.has(line.trim())).join("\n");
          if (extra.trim()) text += `\n${extra}`;
        }
      }
      append(text, source);
      await progress?.(number, pdf.numPages);
    }
  } finally {
    await pdf.loadingTask.destroy();
  }
}
