import assert from "node:assert/strict";
import test from "node:test";
import { createCanvas, PDFDocument, type SKRSContext2D } from "@napi-rs/canvas";
import { strToU8, zipSync } from "fflate";
import sharp from "sharp";
import { extractMaterial, extractPassages } from "../src/server/extract";
import { fileType } from "../src/server/files";

test("Markdown accepts UTF-8 only and preserves original line references, spacing and headings", async () => {
  const source = Buffer.from("# Chapter 1\r\n\r\n    x  =  y  \r\n## Section A");
  for (const name of ["notes.MD", "class.MARKDOWN"]) {
    assert.equal(fileType(name, source), "text/markdown");
    assert.throws(() => fileType(name, Buffer.from([0xc3, 0x28])));
    assert.throws(() => fileType(name, Buffer.from([0])));
    assert.throws(() => fileType(`../${name}`, source));
    assert.throws(() => fileType(`bad\r\n${name}`, source));
    assert.throws(() => fileType(`${name}.html`, source));
  }
  assert.deepEqual(await extractPassages(source, "text/markdown"), [
    { source: "Line 1", text: "# Chapter 1" },
    { source: "Line 3", text: "    x  =  y  " },
    { source: "Line 4", text: "## Section A" },
  ]);
});

test("text extraction preserves Unicode across chunks and rejects oversized or malformed documents", async () => {
  const text = "a".repeat(1199) + "\u{1d400}  x";
  const { passages } = await extractMaterial(Buffer.from(text), "text/plain");
  assert.equal(passages.length, 2);
  assert.ok(passages.every(row => row.text.isWellFormed() && row.source === "Paragraph 1"));
  assert.equal(passages.map(p => p.text).join(""), text);
  await assert.rejects(extractMaterial(Buffer.from([0xff]), "text/plain"), /UTF-8/);
  await assert.rejects(extractMaterial(Buffer.alloc(720001, "x"), "text/markdown"), /text limit/);
  await assert.rejects(extractMaterial(Buffer.from("%PDF-1.7\ninvalid"), "application/pdf"), /PDF/);
  const office = zipSync({ "word/document.xml": strToU8("<!DOCTYPE example><w:document/>") });
  await assert.rejects(extractMaterial(office, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"), /XML/);
});

test("JPEG and PNG OCR receives a size-bounded, metadata-free image and reports progress", async () => {
  for (const format of ["jpeg", "png"] as const) {
    const input = await sharp({ create: { width: 3000, height: 900, channels: 3, background: "white" } })
      .withExif({ IFD0: { Artist: "Student" } }).toFormat(format).toBuffer();
    const mime = `image/${format}`;
    const progress: number[][] = [];
    const output = await extractMaterial(input, mime, async (pixels, type) => {
      const info = await sharp(pixels).metadata();
      assert.equal(type, mime);
      assert.equal(info.format, format);
      assert.equal(info.width, 2048);
      assert.equal(info.exif, undefined);
      return "Original  formula\nx = 10";
    }, async (done, total) => { progress.push([done, total]); });
    assert.deepEqual(output, { passages: [{ source: "Image 1", text: "Original  formula\nx = 10" }], warnings: [] });
    assert.deepEqual(progress, [[1, 1]]);
    assert.match((await extractMaterial(input, mime)).warnings[0], /Image 1.*OCR/);
    await assert.rejects(extractMaterial(input.subarray(0, 16), mime, async () => assert.fail()), /valid PNG or JPEG/);
  }
});

function mixedPdf() {
  const document = new PDFDocument();
  const page = document.beginPage(320, 180);
  page.fillText("Original text", 20, 40);
  document.endPage();
  const scan = createCanvas(320, 180);
  const context = scan.getContext("2d");
  context.fillStyle = "white";
  context.fillRect(0, 0, 320, 180);
  context.fillStyle = "black";
  context.fillRect(0, 0, 80, 80);
  context.fillText("Image text", 100, 70);
  for (const footer of ["", "3"]) {
    const sheet = document.beginPage(320, 180) as SKRSContext2D;
    sheet.drawImage(scan, 0, 0);
    if (footer) sheet.fillText(footer, 20, 170);
    document.endPage();
  }
  return document.close();
}

test("mixed PDF renders only scans, including a scan with a text footer, and preserves page order", async () => {
  const progress: number[][] = [];
  const input = mixedPdf();
  let calls = 0;
  const result = await extractMaterial(input, "application/pdf", async (bytes, mime) => {
    assert.equal(mime, "image/png");
    const { data, info } = await sharp(bytes).greyscale().raw().toBuffer({ resolveWithObject: true });
    assert.ok(info.width > 0 && info.width <= 2048);
    assert.ok(data[0] < 20 && data[info.width - 1] > 240);
    return ++calls === 1 ? "Image text" : "Image text\n3";
  }, async (done, total) => { progress.push([done, total]); });
  assert.equal(calls, 2);
  assert.deepEqual(progress, [[1, 3], [2, 3], [3, 3]]);
  assert.deepEqual(result.passages, [
    { source: "Page 1", text: "Original text" },
    { source: "Page 2", text: "Image text" },
    { source: "Page 3", text: "3\nImage text" },
  ]);
  assert.deepEqual(result.warnings, []);
});

test("missing or inconclusive OCR reports the original page numbers without inventing text", async () => {
  const input = mixedPdf();
  for (const ocr of [undefined, async () => ""]) {
    const result = await extractMaterial(input, "application/pdf", ocr);
    assert.deepEqual(result.passages.map(p => p.source), ["Page 1", "Page 3"]);
    assert.equal(result.warnings.length, 2);
    assert.match(result.warnings[0], /Page 2.*OCR/);
    assert.match(result.warnings[1], /Page 3.*OCR/);
  }
  await assert.rejects(extractMaterial(input, "application/pdf", async () => { throw new Error("Access denied"); }), /Access denied/);
  await assert.rejects(extractMaterial(input, "application/pdf", async () => assert.fail(),
    async () => { throw new Error("Cancelled"); }), /Cancelled/);
});
