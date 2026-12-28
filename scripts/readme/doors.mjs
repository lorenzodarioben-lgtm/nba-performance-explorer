/** Nine cards, one for each room worth opening first: node doors.mjs <work> */
import { INK, embed, line, paragraph, write } from './kit.mjs';

const DOORS = [
  ['shots', 'SHOT STUDIO', 'Curry’s 2015-16, all 1,598 attempts', INK.red],
  ['series', 'FILM ROOM', 'Philadelphia and Toronto, game by game', INK.violet],
  ['bracket', 'PLAYOFF BRACKET', 'Chicago’s sixth title, spring 1998', INK.red],
  ['race', 'STANDINGS RACE', 'A whole season, a line for each team', INK.chalk],
  ['record', 'RECORD BOOK', 'Who held the mark, and who took it', INK.gold],
  ['compare', 'COMPARISON', 'Two MVPs measured on one ruler', '#4d8df6'],
  ['eras', 'ERAS', 'How the league has scored since 1983', INK.red],
  ['outlook', 'SEASON OUTLOOK', 'Ten thousand finishes for your team', '#43d9a0'],
  ['track', 'TRACK RECORD', 'What the forecast got right and wrong', INK.amber],
];
DOORS.forEach(([id, title, sub, tone], i) => {
  const [w, h] = [520, 540];
  const css = `@keyframes s{0%,${8 + i * 7}%{transform:translateX(-420px) skewX(-18deg)}${26 + i * 7}%,100%{transform:translateX(700px) skewX(-18deg)}}#s{transform:translateX(-420px) skewX(-18deg);animation:s 9s cubic-bezier(.4,0,.3,1) infinite}`;
  const body =
    `<rect width="${w}" height="${h}" rx="22" fill="${tone}"/><rect x="5" y="5" width="${w - 10}" height="${h - 10}" rx="17" fill="${INK.coal}"/>` +
    `<g clip-path="url(#c)"><image href="${embed(`crops/${id}.webp`)}" x="20" y="20" width="480" height="330"/><rect x="20" y="250" width="480" height="100" fill="url(#f)"/></g>` +
    `<path d="M20 350H500" stroke="${tone}" stroke-width="5"/>` +
    line(title, 28, 420, { size: 54, face: 'black' }) +
    paragraph(sub, 28, 462, 400, { size: 26, lead: 1.3, fill: INK.mute }) +
    line(String(i + 1), 492, 506, {
      size: 62,
      face: 'black',
      anchor: 'end',
      fill: tone,
    }) +
    `<g clip-path="url(#o)"><rect id="s" width="150" height="${h}" fill="url(#g)"/></g>`;
  write(
    `door-${id}.svg`,
    w,
    h,
    `${title[0]}${title.slice(1).toLowerCase()}: ${sub}`,
    css,
    body,
    {
      cycle: 9,
      wait: 0.5,
      defs:
        `<clipPath id="c"><rect x="20" y="20" width="480" height="330" rx="7"/></clipPath><clipPath id="o"><rect width="${w}" height="${h}" rx="22"/></clipPath>` +
        `<linearGradient id="f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${INK.coal}" stop-opacity="0"/><stop offset="1" stop-color="${INK.coal}" stop-opacity=".85"/></linearGradient>` +
        `<linearGradient id="g"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".2"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>`,
    },
  );
});
