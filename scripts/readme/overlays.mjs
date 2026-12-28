/**
 * The lettering that lies over the rendered films, one clear PNG for each different moment, and a list of which
 * moment each frame shows. node overlays.mjs <work> banner|seasons|game|film
 */
/* global document */
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { INK, WORK, fact, lamps, line, lit, r, unlit } from './kit.mjs';

const mode = process.argv[3];
const out = path.join(WORK, 'overlay', mode);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const frames = (name) =>
  JSON.parse(fs.readFileSync(path.join(WORK, name, 'frames.json'), 'utf8'));
const moments = new Map();
const order = [];
const add = (svg) => {
  if (!moments.has(svg))
    moments.set(svg, `${String(moments.size).padStart(4, '0')}.png`);
  order.push(moments.get(svg));
};
const shade = (id, stops, extra = 'x1="0" y1="0" x2="1" y2="0"') =>
  `<linearGradient id="${id}" ${extra}>${stops.map(([at, colour, o]) => `<stop offset="${at}" stop-color="${colour}" stop-opacity="${o}"/>`).join('')}</linearGradient>`;

if (mode === 'banner') {
  const shots = fact('totals').attempts.toLocaleString('en');
  for (const [theme, toronto] of [
    ['night', 90],
    ['night', 92],
    ['day', 90],
    ['day', 92],
  ]) {
    const night = theme === 'night';
    const ink = night ? INK.chalk : '#1a120c';
    const hot = night ? INK.red : '#b3200f';
    const dark = night ? '#050506' : '#ffe9c7';
    let svg = `<defs>${shade(
      'g',
      night
        ? [
            [0, dark, 0.86],
            [0.24, dark, 0.62],
            [0.44, dark, 0],
          ]
        : [
            [0, dark, 0.7],
            [0.2, dark, 0.52],
            [0.36, dark, 0.2],
            [0.52, dark, 0],
          ],
    )}</defs><rect width="1600" height="900" fill="url(#g)"/>`;
    svg += line('NBA PERFORMANCE EXPLORER', 66, 118, {
      size: 33,
      face: 'bold',
      track: 0.12,
      fill: ink,
    });
    svg += ['READ', 'THE', 'GAME.']
      .map((word, i) =>
        line(word, 58, 300 + i * 168, {
          size: 214,
          face: 'black',
          track: -0.012,
          fill: i === 2 ? hot : ink,
        }),
      )
      .join('');
    svg +=
      line(`${shots} shots.`, 66, 706, { size: 40, face: 'bold', fill: ink }) +
      line(
        toronto === 92 ? 'One of them just dropped.' : 'One of them is about to drop.',
        66,
        750,
        { size: 34, face: 'body', fill: ink },
      );
    if (night) {
      const row = (team, score, y, colour) =>
        lit(lamps(team, 84, y, 4.2), 4.2, INK.chalk) +
        lit(lamps(score, 186, y, 4.2), 4.2, colour);
      svg += `<rect x="66" y="780" width="188" height="92" rx="8" fill="#050506" stroke="${INK.edge}" stroke-width="3"/>${unlit(84, 792, 36, 7, 4.2)}${unlit(84, 835, 36, 7, 4.2)}${row('PHI', 90, 792, INK.red)}${row('TOR', toronto, 835, toronto === 92 ? INK.gold : INK.red)}`;
      svg +=
        line('GAME 7', 276, 820, { size: 28, face: 'bold', track: 0.08, fill: ink }) +
        line('12 May 2019', 276, 854, { size: 25, fill: ink });
    }
    add(svg);
  }
}

if (mode === 'seasons') {
  const seasons = fact('seasons');
  const [L, T, W, H] = [70, 356, 430, 150];
  const x = (i) => L + (i / (seasons.length - 1)) * W;
  const y = (v) => T + H - ((v - 0.05) / 0.4) * H;
  for (const at of frames('seasons')) {
    const near = Math.round(at);
    const s = seasons[near];
    const lineTo = (key) => {
      const points = seasons
        .slice(0, Math.floor(at) + 1)
        .map((p, i) => [x(i), y(p[key])]);
      const i = Math.floor(at);
      if (at > i)
        points.push([
          x(at),
          y(seasons[i][key] + (seasons[i + 1][key] - seasons[i][key]) * (at - i)),
        ]);
      return points;
    };
    let svg = `<defs>${shade('g', [
      [0, '#050506', 0.75],
      [0.36, '#050506', 0],
    ])}</defs><rect width="1600" height="900" fill="url(#g)"/>`;
    svg += line(s.season.replace('-', '–'), 62, 156, { size: 142, face: 'black' });
    const row = (label, value, top, colour) =>
      line(label, 66, top, { size: 34, face: 'bold', track: 0.04, fill: colour }) +
      line(`${(value * 100).toFixed(1)}%`, 500, top, {
        size: 50,
        face: 'black',
        anchor: 'end',
        fill: colour,
      });
    svg +=
      row('MID-RANGE', s.mid, 232, INK.chalk) + row('THREES', s.three, 296, INK.red);
    svg += `<path d="M${L} ${T + H}h${W}" stroke="#fff" stroke-opacity=".3" stroke-width="2"/>`;
    for (const [key, colour] of [
      ['mid', INK.chalk],
      ['three', INK.red],
    ]) {
      const points = lineTo(key);
      const [ex, ey] = points.at(-1);
      svg += `<path d="M${points.map(([a, b]) => `${r(a)} ${r(b)}`).join('L')}" fill="none" stroke="${colour}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${r(ex)}" cy="${r(ey)}" r="9" fill="${colour}"/>`;
    }
    svg += line('share of all shots', L, T + H + 34, { size: 24, fill: INK.mute });
    add(svg);
  }
}

if (mode === 'game') {
  const shots = fact('kawhi');
  for (const at of frames('game')) {
    const done = Math.floor(at + 1e-6);
    const up = Math.min(Math.ceil(at), shots.length);
    const made = shots.slice(0, done).filter((s) => s.made).length;
    const now = shots[Math.max(up - 1, 0)];
    const over = done === shots.length;
    const R = 1540;
    let svg = `<defs>${shade('g', [
      [0.68, '#050506', 0],
      [1, '#050506', 0.7],
    ])}</defs><rect width="1600" height="900" fill="url(#g)"/>`;
    svg += line(over ? 'IT DROPS.' : up ? `SHOT ${up}` : 'GAME 7', R, 146, {
      size: 128,
      face: 'black',
      anchor: 'end',
      fill: over ? INK.gold : INK.chalk,
    });
    svg += line(
      over
        ? 'Toronto 92, Philadelphia 90'
        : `${['First', 'Second', 'Third', 'Fourth'][now.period - 1]} quarter, ${now.clock} left`,
      R,
      196,
      { size: 34, face: 'body', anchor: 'end', fill: INK.chalk },
    );
    svg +=
      line(`${made} made`, R, 256, {
        size: 42,
        face: 'bold',
        anchor: 'end',
        fill: INK.red,
      }) +
      line(`${done - made} missed`, R, 304, {
        size: 42,
        face: 'bold',
        anchor: 'end',
        fill: INK.mute,
      });
    add(svg);
  }
}

if (mode === 'film') {
  const names = [
    'SHOT STUDIO',
    'PLAYOFF BRACKET',
    'STANDINGS RACE',
    'FILM ROOM',
    'COMPARISON',
    'RECORD BOOK',
    'SEASON OUTLOOK',
  ];
  names.forEach((name, i) => {
    let svg = `<defs>${shade(
      'g',
      [
        [0, '#050506', 0],
        [0.5, '#050506', 0.93],
        [1, '#050506', 1],
      ],
      'x1="0" y1="0" x2="0" y2="1"',
    )}</defs><rect y="650" width="1600" height="250" fill="url(#g)"/>`;
    svg += line(name, 60, 842, { size: 92, face: 'black' });
    svg += names
      .map(
        (_, k) =>
          `<rect x="${1190 + k * 50}" y="812" width="40" height="8" rx="4" fill="${k === i ? INK.red : '#ffffff'}" fill-opacity="${k === i ? 1 : 0.28}"/>`,
      )
      .join('');
    add(svg);
  });
}

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
await page.setContent(
  '<style>html,body{margin:0;background:none}svg{display:block}</style><div></div>',
);
for (const [svg, name] of moments) {
  await page.evaluate((s) => {
    document.querySelector('div').innerHTML = s;
  }, `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900">${svg}</svg>`);
  await page.screenshot({ path: path.join(out, name), omitBackground: true });
}
await browser.close();
fs.writeFileSync(path.join(out, 'order.json'), JSON.stringify(order));
console.log(mode, moments.size, 'moments for', order.length, 'frames');
