import mammoth from "mammoth";
import { marked } from "marked";
import sanitizeHtml from "sanitize-html";

/**
 * Documents are stored as HTML restricted to exactly what the editor can
 * produce. Everything written to the database goes through `cleanHtml`, so a
 * hand-crafted API call or a hostile .docx cannot store script or styling.
 */
const ALLOWED_TAGS = [
  "p", "br", "strong", "em", "u", "s", "code", "pre", "blockquote",
  "h1", "h2", "h3", "ul", "ol", "li", "hr", "a",
];

export function cleanHtml(dirty: string): string {
  return sanitizeHtml(dirty, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: { a: ["href"] },
    allowedSchemes: ["http", "https", "mailto"],
    transformTags: { b: "strong", i: "em", h4: "h3", h5: "h3", h6: "h3" },
    // Drop the content of these entirely instead of keeping their text.
    nonTextTags: ["script", "style", "textarea", "option", "noscript", "title"],
  }).trim();
}

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
export const SUPPORTED_EXTENSIONS = [".txt", ".md", ".docx"] as const;

export class ImportError extends Error {}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function decodeText(buf: Buffer): string {
  if (buf.includes(0)) throw new ImportError("This file does not look like plain text.");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf).replace(/^﻿/, "");
  } catch {
    throw new ImportError("Text files must be UTF-8 encoded.");
  }
}

/** Turn an uploaded file into a document title + editor-safe HTML. */
export async function importFile(filename: string, buf: Buffer): Promise<{ title: string; html: string }> {
  const dot = filename.lastIndexOf(".");
  const ext = dot === -1 ? "" : filename.slice(dot).toLowerCase();
  const title = (dot === -1 ? filename : filename.slice(0, dot)).trim().slice(0, 200) || "Imported document";
  if (buf.length === 0) throw new ImportError("The file is empty.");

  let html: string;
  if (ext === ".txt") {
    // Blank lines separate paragraphs; single newlines become line breaks.
    html = decodeText(buf)
      .split(/\r?\n\s*\r?\n/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => `<p>${escapeHtml(p).replace(/\r?\n/g, "<br>")}</p>`)
      .join("");
  } else if (ext === ".md") {
    html = await marked.parse(decodeText(buf), { gfm: true });
  } else if (ext === ".docx") {
    // A .docx is a zip archive; check the magic bytes before handing it to the parser.
    if (buf[0] !== 0x50 || buf[1] !== 0x4b) throw new ImportError("This is not a valid .docx file.");
    try {
      html = (await mammoth.convertToHtml({ buffer: buf })).value;
    } catch {
      throw new ImportError("This .docx file could not be read.");
    }
  } else {
    throw new ImportError(`Unsupported file type. Supported: ${SUPPORTED_EXTENSIONS.join(", ")}.`);
  }
  return { title, html: cleanHtml(html) };
}
