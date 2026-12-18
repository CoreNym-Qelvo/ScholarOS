import { XMLParser } from "fast-xml-parser";
import { strFromU8, Unzip, UnzipInflate } from "fflate";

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
    let xml = "";
    const decoder = new TextDecoder();
    file.ondata = (error, data, final) => {
      if (error) throw error;
      // Bound actual decompressed bytes, including files without size headers.
      expanded += data.byteLength;
      if (expanded > maxXmlBytes) throw new Error("Document exceeds text limit.");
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
        if (name === "br" || name === "tab") value += " ";
        if (!Array.isArray(child)) continue;
        if (name === "p") paragraphs.push(visit(child));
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

export function splitPassages(parts: string[], kind = "Paragraph") {
  const passages: Passage[] = [];
  for (const [index, part] of parts.entries()) {
    const content = part.replace(/\s+/g, " ").trim();
    for (let offset = 0; offset < content.length; offset += 1200) {
      if (passages.length >= maxPassages) throw new Error("Document exceeds text limit.");
      passages.push({ source: `${kind} ${index + 1}`, text: content.slice(offset, offset + 1200) });
    }
  }
  return passages;
}

export async function extractPassages(bytes: Uint8Array, mime: string): Promise<Passage[]> {
  if (mime === "text/plain") return splitPassages(paragraphs(strFromU8(bytes)));
  if (mime === "application/pdf") {
    const { getDocumentProxy, extractText } = await import("unpdf");
    const pdf = await getDocumentProxy(Uint8Array.from(bytes));
    try {
      if (pdf.numPages > 300) throw new Error("Document exceeds page limit.");
      const { text } = await extractText(pdf, { mergePages: false });
      return splitPassages(text, "Page");
    } finally {
      await pdf.loadingTask.destroy();
    }
  }
  if (mime.endsWith("wordprocessingml.document")) {
    const xml = officeParts(bytes, false).get("word/document.xml");
    return xml ? splitPassages(officeParagraphs(xml)) : [];
  }
  if (mime.endsWith("presentationml.presentation")) {
    const parts = officeParts(bytes, true);
    return splitPassages(orderedSlides(parts).map(name => officeParagraphs(parts.get(name) || "").join(" ")), "Slide");
  }
  return [];
}

export function relevantPassages(passages: Passage[], question: string, limit = 12) {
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
