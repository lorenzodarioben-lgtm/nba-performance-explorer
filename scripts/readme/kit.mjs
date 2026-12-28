/**
 * What the drawn pictures share: the site's colours and lettering, an LED scoreboard, and small helpers for
 * animation. A picture on GitHub cannot load a font or run a script, so every word is drawn as an outline or
 * as lamps, and everything that moves is a CSS keyframe.
 */
import fs from 'node:fs';
import path from 'node:path';
import * as fontkit from 'fontkit';

const root = new URL('../../', import.meta.url);
const local = (p) =>
  decodeURIComponent(new URL(p, root).pathname).replace(/^\/(\w:)/, '$1');
const open = (name) => fontkit.openSync(local(`frontend/public/fonts/${name}.woff2`));
const FACES = {
  semi: open('saira-condensed-600'),
  bold: open('saira-condensed-700'),
  black: open('saira-condensed-800'),
  body: open('barlow-500'),
  strong: open('barlow-700'),
  mono: open('jetbrains-mono-500'),
  code: open('jetbrains-mono-700'),
};

export const INK = {
  night: '#0a0a0b',
  coal: '#111114',
  film: '#17171c',
  edge: '#2a2a31',
  mute: '#a3a1a0',
  chalk: '#f4f3f1',
  red: '#ef4444',
  deep: '#b91c1c',
  amber: '#fbbf24',
  gold: '#f5b82e',
  violet: '#9a7bea',
  maple: '#d8a468',
};

export const WORK = process.env.README_WORK ?? process.argv[2];
export const fact = (name) =>
  JSON.parse(fs.readFileSync(path.join(WORK, 'facts', `${name}.json`), 'utf8'));
export const embed = (file) =>
  `data:image/${path.extname(file).slice(1).replace('jpg', 'jpeg')};base64,${fs.readFileSync(path.join(WORK, file)).toString('base64')}`;

export const r = (v, d = 1) => String(+v.toFixed(d));
const COMMAND = {
  moveTo: 'M',
  lineTo: 'L',
  quadraticCurveTo: 'Q',
  bezierCurveTo: 'C',
  closePath: 'Z',
};

function lay(text, { size = 24, face = 'body', track = 0 } = {}) {
  const font = FACES[face];
  const run = font.layout(String(text));
  const k = size / font.unitsPerEm;
  let x = 0;
  const glyphs = run.glyphs.map((glyph, i) => {
    const at = x + run.positions[i].xOffset * k;
    x += run.positions[i].xAdvance * k + track * size;
    return [glyph, at];
  });
  return { glyphs, k, width: x - (glyphs.length ? track * size : 0) };
}
export const measure = (text, options) => lay(text, options).width;

/** One path for a whole line of lettering. */
export function line(text, x, y, options = {}) {
  const { glyphs, width, k } = lay(text, options);
  const { anchor = 'start', fill = INK.chalk, extra = '' } = options;
  const left = x - { start: 0, middle: width / 2, end: width }[anchor];
  let d = '';
  for (const [glyph, at] of glyphs)
    for (const { command, args } of glyph.path.commands) {
      const p = args.map((v, i) => r(i % 2 ? y - v * k : left + at + v * k));
      d += COMMAND[command] + p.join(' ');
    }
  return `<path d="${d}" fill="${fill}"${extra && ` ${extra}`}/>`;
}

/** Breaks a paragraph into lines no wider than `width`. */
export function paragraph(text, x, y, width, options = {}) {
  const { size = 24, lead = 1.4 } = options;
  const lines = [''];
  for (const word of text.split(' ')) {
    const longer = `${lines.at(-1)} ${word}`.trim();
    if (measure(longer, options) > width && lines.at(-1)) lines.push(word);
    else lines[lines.length - 1] = longer;
  }
  return lines.map((l, i) => line(l, x, y + i * size * lead, options)).join('');
}

// ------------------------------------------------------------------ lamps
const LAMPS = {
  0: '01110 10001 10011 10101 11001 10001 01110',
  1: '00100 01100 00100 00100 00100 00100 01110',
  2: '01110 10001 00001 00110 01000 10000 11111',
  3: '11111 00010 00100 00010 00001 10001 01110',
  4: '00010 00110 01010 10010 11111 00010 00010',
  5: '11111 10000 11110 00001 00001 10001 01110',
  6: '00110 01000 10000 11110 10001 10001 01110',
  7: '11111 00001 00010 00100 01000 01000 01000',
  8: '01110 10001 10001 01110 10001 10001 01110',
  9: '01110 10001 10001 01111 00001 00010 01100',
  A: '01110 10001 10001 11111 10001 10001 10001',
  B: '11110 10001 10001 11110 10001 10001 11110',
  C: '01110 10001 10000 10000 10000 10001 01110',
  D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111',
  F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01111',
  H: '10001 10001 10001 11111 10001 10001 10001',
  I: '01110 00100 00100 00100 00100 00100 01110',
  J: '00111 00010 00010 00010 00010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001',
  L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001',
  N: '10001 11001 10101 10011 10001 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110',
  P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101',
  R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110',
  T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110',
  V: '10001 10001 10001 10001 10001 01010 00100',
  W: '10001 10001 10001 10101 10101 11011 10001',
  X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100',
  Z: '11111 00001 00010 00100 01000 10000 11111',
  ' ': '000 000 000 000 000 000 000',
  ':': '0 0 1 0 1 0 0',
  '.': '0 0 0 0 0 0 1',
  '-': '000 000 000 111 000 000 000',
  "'": '1 1 0 0 0 0 0',
  '%': '11001 11001 00010 00100 01000 10011 10011',
  ',': '00 00 00 00 00 01 10',
  '?': '01110 10001 00001 00110 00100 00000 00100',
  '~': '00000 00000 00000 00000 00000 00000 00000',
};
/** Lit lamps for a line of text: dots drawn as round line caps, `pitch` apart. `~` is an unlit figure. */
export function lamps(text, x, y, pitch) {
  let d = '';
  let at = 0;
  for (const letter of String(text).toUpperCase()) {
    const rows = LAMPS[letter].split(' ');
    rows.forEach((row, j) =>
      [...row].forEach((lit, i) => {
        if (lit === '1') d += `M${r(x + (at + i) * pitch)} ${r(y + j * pitch)}h0`;
      }),
    );
    at += rows[0].length + 1;
  }
  return d;
}
export const lampsWide = (text, pitch) =>
  ([...String(text).toUpperCase()].reduce(
    (n, c) => n + LAMPS[c].split(' ')[0].length + 1,
    0,
  ) -
    1) *
  pitch;
export const lit = (d, pitch, colour, extra = '') =>
  `<path d="${d}" stroke="${colour}" stroke-width="${r(pitch * 0.9, 2)}" stroke-linecap="round" fill="none"${extra && ` ${extra}`}/>`;
/** the dark lamps behind a figure */
export function unlit(x, y, columns, rows, pitch) {
  let d = '';
  for (let j = 0; j < rows; j += 1)
    d += `M${r(x)} ${r(y + j * pitch)}h${r((columns - 1) * pitch)}`;
  return `<path d="${d}" stroke="#fff" stroke-opacity=".055" stroke-width="${r(pitch * 0.72, 2)}" stroke-linecap="round" stroke-dasharray="0 ${r(pitch, 2)}" fill="none"/>`;
}

// ------------------------------------------------------------------ time
/** seconds into a loop, as a percentage of it */
export const pc = (t, total) =>
  `${r(Math.min(100, Math.max(0, (t / total) * 100)), 2)}%`;

/**
 * A lamp figure that changes at given moments. The states hang one above another in a window and the strip
 * jumps; without animation the window shows the last one. `states` is [[seconds, text], …].
 */
export function ticker(
  id,
  states,
  x,
  y,
  pitch,
  total,
  colour,
  { anchor = 'start' } = {},
) {
  const wide = Math.max(...states.map(([, text]) => lampsWide(text, pitch)));
  const step = pitch * 9;
  const left = x - { start: 0, middle: wide / 2, end: wide }[anchor];
  const d = states.map(([, text], i) => {
    const w = lampsWide(text, pitch);
    return lamps(
      text,
      pitch + { start: 0, middle: (wide - w) / 2, end: wide - w }[anchor],
      pitch + i * step,
      pitch,
    );
  });
  const last = -(states.length - 1) * step;
  const keys = states
    .map(
      ([t], i) => `${i ? pc(t, total) : '0%'}{transform:translateY(${r(-i * step)}px)}`,
    )
    .join('');
  return {
    css: `@keyframes ${id}{${keys}}#${id}{transform:translateY(${r(last)}px);animation:${id} ${total}s step-end infinite}`,
    svg: `<svg x="${r(left - pitch)}" y="${r(y - pitch)}" width="${r(wide + pitch * 2)}" height="${r(pitch * 8)}" overflow="hidden"><g id="${id}">${lit(d.join(''), pitch, colour)}</g></svg>`,
  };
}

/**
 * A moving drawing is painted again on every refresh of the screen, even where nothing changes, and a page full
 * of them scrolls badly. One at rest costs nothing. So a drawing plays, rests on its finished state, and plays
 * again after a pause that grows. Its clock starts with the page, not when somebody reaches it, which is why it
 * has to come back: fourteen plays last about a quarter of an hour.
 */
const PLAYS = 14;
function resting(css, cycle, wait) {
  const starts = [];
  for (let k = 0, t = wait; k < PLAYS; k += 1) {
    starts.push(t);
    t += cycle + 8 * 1.25 ** k;
  }
  const from = (late) => starts.map((t) => `${r(t + late)}s`).join();
  const played = css.replace(/animation:(\w+) ([^;}]*)/g, (_, name, how) => {
    const [, late] = [...how.matchAll(/(?:^| )(-?[\d.]+)s\b/g)];
    const rest = how.replace(late?.[0] ?? ' infinite', '').replace(' infinite', '');
    const delay = late ? from(Number(late[1])) : 'var(--d)';
    return `animation:${rest};animation-name:${Array(PLAYS).fill(name).join()};animation-delay:${delay}`;
  });
  return `:root{--d:${from(0)}}${played}`;
}

/** Writes a picture with its description, and holds it still for visitors who ask for less motion. */
export function write(name, w, h, label, css, body, { cycle, wait = 2.5, defs = '' }) {
  const text = label
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${text}"><title>${text}</title>` +
    `<style>${resting(css, cycle, wait)}@media(prefers-reduced-motion:reduce){*{animation:none!important}}</style>` +
    `${defs && `<defs>${defs}</defs>`}${body}</svg>`;
  const folder = local('docs/media/');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, name), svg);
  console.log(name.padEnd(24), `${(svg.length / 1024).toFixed(0).padStart(5)} kB`);
}
