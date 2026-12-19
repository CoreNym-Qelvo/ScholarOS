import { XMLParser } from "fast-xml-parser";
import { Unzip, UnzipInflate } from "fflate";
import { HttpError } from "./http";
import { prepareImage, readPdf, type Ocr, type Progress } from "./ocr";

export type Passage = { source: string; text: string };

type XmlNode = Record<string, XmlNode[] | string>;
const maxPassages = 600;
const maxXmlBytes = 16 * 1024 * 1024;

function officeParts(bytes: Uint8Array, slides: boolean) {
  const parts = new Map<string, string>();
  const pattern = slides ? /^ppt\/(slides\/slide\d+\.xml|presentation\.xml|_rels\/presentation\.xml\.rels)$/ : /^word\/document\.xml$/;
  let expanded = 0;
  const zip = new Unzip((file) => {
    if (!pattern.test(file.name)) return;
    if (parts.size > maxPassages || parts.has(file.name)) throw new HttpError(422, "Invalid or oversized Office document.");
    let xml = "";
    const decoder = new TextDecoder("utf-8", { fatal: true });
    file.ondata = (error, data, final) => {
      if (error) throw error;
      // Bound actual decompressed bytes, including files without size headers.
      expanded += data.byteLength;
      if (expanded > maxXmlBytes) throw new HttpError(413, "Document exceeds text limit.");
      xml += decoder.decode(data, { stream: !final });
      if (final) parts.set(file.name, xml);
    };
    file.start();
  });
  zip.register(UnzipInflate);
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    zip.push(bytes.subarray(offset, offset + 8192), offset + 8192 >= bytes.length);
  }
  return parts;
}

function officeParagraphs(xml: string) {
  if (/<!DOCTYPE/i.test(xml)) throw new Error("Unsupported XML.");
  const parser = new XMLParser({
    preserveOrder: true, removeNSPrefix: true, parseTagValue: false, trimValues: false,
  });
  const paragraphs: string[] = [];
  function visit(nodes: XmlNode[], inText = false): string {
    let value = "";
    for (const node of nodes) {
      for (const [name, child] of Object.entries(node)) {
        if (name === "#text" && inText) value += child;
        if (name === "br") value += "\n";
        if (name === "tab") value += "\t";
        if (!Array.isArray(child)) continue;
        if (name === "p") {
          if (paragraphs.length >= 20_000) throw new HttpError(413, "Document exceeds paragraph limit.");
          paragraphs.push(visit(child));
        }
        else value += visit(child, name === "t");
      }
    }
    return value;
  }
  visit(parser.parse(xml));
  return paragraphs;
}

function orderedSlides(parts: Map<string, string>) {
  const presentation = parts.get("ppt/presentation.xml");
  const relations = parts.get("ppt/_rels/presentation.xml.rels");
  if (!presentation || !relations) {
    return [...parts.keys()].filter(name => name.startsWith("ppt/slides/"))
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  }
  if (/<!DOCTYPE/i.test(presentation) || /<!DOCTYPE/i.test(relations)) throw new Error("Unsupported XML.");
  // Slide file numbers do not change when the deck is reordered.
  const parser = new XMLParser({ ignoreAttributes: false, isArray: name => ["Relationship", "p:sldId"].includes(name) });
  const files = new Map<string, string>();
  for (const item of parser.parse(relations).Relationships?.Relationship || []) {
    const path = String(item["@_Target"]);
    files.set(item["@_Id"], path.startsWith("/") ? path.slice(1) : `ppt/${path}`);
  }
  const sequence = parser.parse(presentation)["p:presentation"]?.["p:sldIdLst"]?.["p:sldId"];
  if (!sequence) throw new Error("Invalid slide order.");
  return sequence.map((item: Record<string, string>) => files.get(item["@_r:id"]) ?? "") as string[];
}

export function paragraphs(text: string) {
  return text.split(/\r?\n/).filter((line) => line.trim());
}

function appendPassage(passages: Passage[], text: string, source: string) {
  if (!text.trim()) return;
  if (text.includes("\0") || !text.isWellFormed()) throw new HttpError(422, "The document contains invalid text.");
  for (let offset = 0; offset < text.length;) {
    if (passages.length >= maxPassages) throw new HttpError(413, "Document exceeds text limit. Split it into smaller files.");
    let end = Math.min(offset + 1200, text.length);
    // Keep supplementary characters intact when a large paragraph spans multiple chunks.
    if (end < text.length && /[\ud800-\udbff]/.test(text[end - 1])) end--;
    passages.push({ source, text: text.slice(offset, end) });
    offset = end;
  }
}

export function splitPassages(parts: string[], kind = "Paragraph") {
  const passages: Passage[] = [];
  for (const [index, part] of parts.entries()) {
    appendPassage(passages, part.trim(), `${kind} ${index + 1}`);
  }
  return passages;
}

export async function extractMaterial(
  bytes: Uint8Array, mime: string, ocr?: Ocr, progress?: Progress,
): Promise<{ passages: Passage[]; warnings: string[] }> {
  const passages: Passage[] = [];
  const warnings: string[] = [];
  const append = (text: string, source: string) => appendPassage(passages, text, source);
  if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new HttpError(413, "Choose a non-empty file up to 20 MB.");
  if (mime === "text/plain" || mime === "text/markdown") {
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new HttpError(422, "Save the text as UTF-8 and upload it again.");
    }
    if (text.length > maxPassages * 1200) throw new HttpError(413, "Document exceeds text limit.");
    const markdown = mime === "text/markdown";
    let line = 0, paragraph = 0;
    for (const [value] of text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
      line++;
      if (value.trim()) append(value.replace(/[\r\n]+$/, ""), markdown ? `Line ${line}` : `Paragraph ${++paragraph}`);
    }
  } else if (mime === "application/pdf") {
    await readPdf(bytes, ocr, progress, append, warnings);
  } else if (mime === "image/png" || mime === "image/jpeg") {
    if (!ocr) warnings.push("Image 1: OCR unavailable. Enable image recognition to extract text.");
    else {
      const text = await ocr(await prepareImage(bytes, mime), mime);
      append(text, "Image 1");
      if (!passages.length) warnings.push("Image 1: OCR found no readable text.");
    }
  } else if (mime.endsWith("wordprocessingml.document")) {
    const xml = officeParts(bytes, false).get("word/document.xml");
    if (xml) officeParagraphs(xml).forEach((text, index) => append(text, `Paragraph ${index + 1}`));
  } else if (mime.endsWith("presentationml.presentation")) {
    const parts = officeParts(bytes, true);
    const slides = orderedSlides(parts);
    if (slides.length > maxPassages) throw new HttpError(413, "Presentation exceeds slide limit.");
    slides.forEach((name, index) => {
      const source = `Slide ${index + 1}`;
      const xml = parts.get(name);
      const text = xml ? officeParagraphs(xml).join("\n") : "";
      append(text, source);
      if (!text.trim()) warnings.push(`${source}: no readable text.`);
    });
  } else {
    warnings.push("This file format is not supported for text extraction.");
  }
  if (mime !== "application/pdf") await progress?.(1, 1);
  if (!passages.length && !warnings.length) warnings.push("The document contains no readable text.");
  return { passages, warnings };
}

export async function extractPassages(bytes: Uint8Array, mime: string): Promise<Passage[]> {
  const { passages } = await extractMaterial(bytes, mime);
  return mime === "text/plain" ? passages.map(p => ({ ...p, text: p.text.trim() })) : passages;
}

export function relevantPassages<T extends Passage>(passages: T[], question: string, limit = 12): T[] {
  if (limit < 1) return [];
  if (passages.length <= limit) return passages;
  const terms = [...new Set(question.toLowerCase().match(/[\p{Script=Han}]|[\p{L}\d]{3,}/gu))].slice(0, 64);
  const ranked = passages.map((passage, index) => {
    const lower = passage.text.toLowerCase();
    const score = terms.reduce((n, term) => n + Number(lower.includes(term)), 0);
    return { index, score };
  });
  // For broad prompts, sample across the whole document rather than just its opening.
  const selected = new Set(ranked.filter((r) => r.score > 0).sort((a, b) => b.score - a.score)
    .slice(0, limit).map((r) => r.index));
  for (let i = 0; selected.size < limit; i++) {
    selected.add(Math.round(i * (passages.length - 1) / Math.max(1, limit - 1)));
  }
  return passages.filter((_, i) => selected.has(i));
}
