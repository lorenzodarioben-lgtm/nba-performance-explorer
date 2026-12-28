/**
 * The eight strips of floor between the sections: one game, 22 January 2006, six minutes at a time. A mark stands
 * where each scoring play happened, the ball passes it, and the board counts. node dividers.mjs <work>
 */
import {
  INK,
  embed,
  fact,
  lamps,
  lit,
  line,
  pc,
  r,
  ticker,
  unlit,
  write,
} from './kit.mjs';

const plays = fact('eightyone');
const floor = embed('pieces/edge.webp');
const ball = embed('pieces/ball.webp');
const LONG = 13; // seconds in the loop
const ENTER = 0.6; // seconds before it reaches the first line
const RUN = 10.4; // seconds the ball takes over six minutes
const [LEFT, RIGHT, TOP] = [54, 1130, 142];
const at = (s) => LEFT + (s / 360) * (RIGHT - LEFT);
const words = ['first', 'second', 'third', 'fourth'];
let bryant = 0;
let score = [0, 0];

for (let part = 0; part < 8; part += 1) {
  const from = part * 360;
  const mine = plays.filter((p) => p.at >= from && (p.at < from + 360 || part === 7));
  const quarter = Math.floor(part / 2);
  const early = part % 2 === 0;
  const before = { bryant, score };
  const states = [
    [0, before.score[0], before.score[1], bryant, early ? '12:00' : '6:00'],
  ];
  let css = '';
  let marks = '';
  let previous = -99;
  mine.forEach((p, i) => {
    const seconds = Math.min(p.at - from, 360);
    const x = Math.max(at(seconds), previous + 15);
    previous = x;
    const t = ENTER + (seconds / 360) * RUN;
    const tall = p.points * 17;
    const colour = p.bryant ? INK.gold : p.side === 'LAL' ? INK.violet : INK.red;
    css += `@keyframes m${i}{0%,${pc(t, LONG)}{transform:scaleY(0)}${pc(t + 0.12, LONG)}{transform:scaleY(1.35)}${pc(t + 0.3, LONG)},100%{transform:scaleY(1)}}#m${i}{transform-origin:0 ${TOP}px;animation:m${i} ${LONG}s ease-out infinite}`;
    marks += `<g id="m${i}"><rect x="${r(x - 5)}" y="${TOP - tall}" width="10" height="${tall}" rx="3" fill="${colour}"/>${p.bryant ? `<circle cx="${r(x)}" cy="${TOP - tall - 9}" r="4.500" fill="${colour}"/>` : ''}</g>`;
    if (p.bryant) bryant += p.points;
    score = p.score;
    states.push([t, ...score, bryant, p.clock]);
  });
  const show = (id, pick, x, y, pitch, colour, options) => {
    const seen = states
      .map(([t, ...s]) => [t, String(pick(s))])
      .filter(([, v], i, all) => !i || v !== all[i - 1][1]);
    const made = ticker(id, seen, x, y, pitch, LONG, colour, options);
    css += made.css;
    return made.svg;
  };

  // the board
  const board =
    `<path d="M1250 128V${TOP + 4}M1530 128V${TOP + 4}" stroke="#3a3a42" stroke-width="10"/>` +
    `<rect x="1176" y="6" width="418" height="126" rx="10" fill="${INK.edge}"/><rect x="1181" y="11" width="408" height="116" rx="7" fill="${INK.night}"/>` +
    unlit(1198, 27, 37, 7, 5) +
    unlit(1198, 81, 37, 7, 5) +
    unlit(1406, 46, 33, 14, 5.4) +
    lit(lamps('LAL', 1198, 27, 5), 5, INK.chalk) +
    lit(lamps('TOR', 1198, 81, 5), 5, INK.chalk) +
    show('l', (s) => s[0], 1378, 27, 5, INK.red, { anchor: 'end' }) +
    show('t', (s) => s[1], 1378, 81, 5, INK.red, { anchor: 'end' }) +
    line('BRYANT', 1492, 36, {
      size: 22,
      face: 'bold',
      track: 0.16,
      anchor: 'middle',
      fill: INK.mute,
    }) +
    show('b', (s) => s[2], 1493, 52, 9.6, INK.gold, { anchor: 'middle' });

  // the ball: it dribbles along the floor, takes two small bounces and stops beside the board
  const end = ENTER + RUN;
  const hops = Array.from({ length: 14 }, (_, i) => [(i * end) / 14, end / 14, 74]);
  hops.push([end, 0.42, 22], [end + 0.42, 0.22, 6]);
  const rise = 'animation-timing-function:cubic-bezier(.33,.67,.67,1)'; // a parabola, up and down
  const fall = 'animation-timing-function:cubic-bezier(.33,0,.67,.33)';
  let y = '';
  let s = '';
  for (const [t, long, high] of hops) {
    const [low, top] = [pc(t, LONG), pc(t + long / 2, LONG)];
    y += `${low}{transform:translateY(0);${rise}}${top}{transform:translateY(-${high}px);${fall}}`;
    s += `${low}{transform:scale(1);opacity:.5;${rise}}${top}{transform:scale(${r(1 - high * 0.006, 2)});opacity:${r(0.5 - high * 0.0046, 2)};${fall}}`;
  }
  const still = pc(end + 0.64, LONG);
  let q = '';
  const turns = 10;
  for (let i = 0; i < turns; i += 1)
    q += `${pc((i * end) / turns, LONG)}{transform:translateX(0);animation-timing-function:steps(16)}${pc(((i + 1) * end) / turns - 0.004, LONG)}{transform:translateX(-896px);animation-timing-function:step-end}`;
  css +=
    `@keyframes x{0%{transform:translateX(${r(at(0) - 90)}px)}${pc(ENTER, LONG)}{transform:translateX(${r(at(0))}px)}${pc(end, LONG)}{transform:translateX(${r(at(360) - 30)}px);animation-timing-function:ease-out}${still},100%{transform:translateX(${r(at(360) - 8)}px)}}#x{transform:translateX(${r(at(360) - 8)}px);animation:x ${LONG}s linear infinite}` +
    `@keyframes y{${y}${still},100%{transform:translateY(0)}}#y{animation:y ${LONG}s infinite}` +
    `@keyframes s{${s}${still},100%{transform:scale(1);opacity:.5}}#s{animation:s ${LONG}s infinite}` +
    `@keyframes q{${q}${pc(end, LONG)},100%{transform:translateX(0)}}#q{animation:q ${LONG}s infinite}`;
  const dribble =
    `<g id="x"><ellipse id="s" cy="${TOP + 7}" rx="24" ry="5" fill="#1a0d05" opacity=".5"/>` +
    `<g id="y"><svg x="-28" y="${TOP - 54}" width="56" height="56" overflow="hidden"><image id="q" href="${ball}" width="896" height="56"/></svg></g></g>`;

  const span = `${words[quarter].toUpperCase()} QUARTER   ${early ? '12:00 – 6:00' : '6:00 – 0:00'}`;
  const ground =
    `<clipPath id="c"><rect y="${TOP}" width="1600" height="46" rx="6"/></clipPath><g clip-path="url(#c)"><image href="${floor}" y="${TOP}" width="1600" height="52" preserveAspectRatio="none"/>` +
    `<rect y="${TOP}" width="1600" height="3" fill="#fff" opacity=".45"/><rect y="${TOP + 36}" width="1600" height="10" fill="#4a2a10" opacity=".55"/>` +
    [0, 60, 120, 180, 240, 300, 360]
      .map(
        (s) =>
          `<rect x="${r(at(s) - 1.5)}" y="${TOP}" width="3" height="${s % 180 ? 10 : 18}" fill="#5a1408" opacity=".7"/>`,
      )
      .join('') +
    '</g>';
  const label =
    `The ${words[quarter]} quarter, ${early ? 'first' : 'last'} six minutes, Lakers against Raptors, 22 January 2006: ` +
    `from ${before.score.join('–')} to ${score.join('–')}. Kobe Bryant goes from ${before.bryant} points to ${bryant}.`;
  write(
    `q${part + 1}.svg`,
    1600,
    190,
    label,
    css,
    ground +
      marks +
      dribble +
      board +
      line(span, LEFT + 12, TOP + 28, {
        size: 19,
        face: 'bold',
        track: 0.14,
        fill: '#3d1c08',
      }),
    { cycle: LONG, wait: 0.4 },
  );
}
