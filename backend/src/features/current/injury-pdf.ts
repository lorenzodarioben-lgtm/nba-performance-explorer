// Reads the table cells of an NBA injury report PDF. The league's reports are generated: every
// table cell is a clip rectangle followed by its text, so a cell's words and position can be read
// exactly, without a general PDF library. Anything that is not such a document is refused.
import { inflateSync } from 'node:zlib';

export interface PdfCell {
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
}
export interface PdfPage {
  /** Text drawn outside the table: the report title and the page number. */
  loose: string[];
  cells: PdfCell[];
}

const MAX_PAGES = 60;
const MAX_PAGE_BYTES = 4_000_000;
/** WinAnsi differs from Latin-1 only here. */
const WIN_ANSI: Record<number, string> = {
  0x80: '€',
  0x82: '‚',
  0x84: '„',
  0x85: '…',
  0x8a: 'Š',
  0x8c: 'Œ',
  0x8e: 'Ž',
  0x91: '‘',
  0x92: '’',
  0x93: '“',
  0x94: '”',
  0x96: '–',
  0x97: '—',
  0x9a: 'š',
  0x9c: 'œ',
  0x9e: 'ž',
  0x9f: 'Ÿ',
};
const winAnsi = (code: number) => WIN_ANSI[code] ?? String.fromCharCode(code);

/** The text of a PDF literal string (the part between its outer parentheses). */
function literal(raw: string) {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]!;
    if (c !== '\\') {
      out += winAnsi(c.charCodeAt(0));
      continue;
    }
    const octal = /^[0-7]{1,3}/.exec(raw.slice(i + 1, i + 4));
    if (octal) {
      out += winAnsi(Number.parseInt(octal[0], 8) & 255);
      i += octal[0].length;
      continue;
    }
    const next = raw[++i] ?? '';
    out += { n: '\n', r: '\r', t: '\t', b: '', f: '' }[next] ?? next;
  }
  return out;
}

const NUMBER = '(-?[\\d.]+)';
const TOKEN = new RegExp(
  [
    `${NUMBER} ${NUMBER} ${NUMBER} ${NUMBER} re\\s+W\\*? n`, // a clip rectangle opens a cell
    `${NUMBER} ${NUMBER} T[dD]`,
    '\\(((?:\\\\.|[^\\\\()])*)\\)\\s*Tj',
    '<([0-9A-Fa-f\\s]*)>\\s*Tj',
    '\\bBT\\b',
    '\\bET\\b',
  ].join('|'),
  'g',
);

function readPage(content: string): PdfPage {
  const page: PdfPage = { loose: [], cells: [] };
  let clip: PdfCell | null = null;
  let words: string[] = [];
  const flush = () => {
    // A word broken after its hyphen ("Two-" "Way") is one word; a dash on its own is not.
    const text = words
      .reduce((all, w) => (/\S-$/.test(all) ? all + w : `${all} ${w}`), '')
      .replace(/\s+/g, ' ')
      .trim();
    words = [];
    if (!text) return;
    if (clip) {
      clip.text = !clip.text
        ? text
        : /\S-$/.test(clip.text)
          ? clip.text + text
          : `${clip.text} ${text}`;
      if (!page.cells.includes(clip)) page.cells.push(clip);
    } else page.loose.push(text);
  };
  for (const m of content.matchAll(TOKEN)) {
    if (m[1] !== undefined)
      clip = {
        x: Number(m[1]),
        y: Number(m[2]),
        width: Number(m[3]),
        height: Number(m[4]),
        text: '',
      };
    else if (m[7] !== undefined) words.push(literal(m[7]));
    else if (m[8] !== undefined)
      words.push(
        (m[8].replace(/\s/g, '').match(/../g) ?? [])
          .map((h) => winAnsi(Number.parseInt(h, 16)))
          .join(''),
      );
    else if (m[0] === 'ET') flush();
  }
  return page;
}

/** Every page that carries text, in document order. */
export function readPdfPages(file: Uint8Array): PdfPage[] {
  const bytes = Buffer.from(file.buffer, file.byteOffset, file.byteLength);
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-')
    throw new Error('The injury report is not a PDF.');
  const pages: PdfPage[] = [];
  let at = 0;
  for (;;) {
    const open = bytes.indexOf('stream', at);
    if (open < 0) break;
    const start = open + 6 + (bytes[open + 6] === 13 ? 2 : 1);
    const end = bytes.indexOf('endstream', start);
    if (end < 0) break;
    at = end + 9;
    let content: string;
    try {
      content = inflateSync(bytes.subarray(start, end), {
        maxOutputLength: MAX_PAGE_BYTES,
      }).toString('latin1');
    } catch {
      continue; // An image or a font.
    }
    if (!/\bBT\b/.test(content) || !/\bTj\b/.test(content)) continue;
    pages.push(readPage(content));
    if (pages.length > MAX_PAGES)
      throw new Error('The injury report has too many pages.');
  }
  if (!pages.length) throw new Error('The injury report has no readable text.');
  return pages;
}
