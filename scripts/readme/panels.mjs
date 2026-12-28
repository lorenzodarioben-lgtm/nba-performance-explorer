/** The drawn panels: node panels.mjs <work> [name …] */
import {
  INK,
  embed,
  fact,
  line,
  measure,
  paragraph,
  pc,
  r,
  ticker,
  unlit,
  write,
} from './kit.mjs';

const TEAMS = {
  BOS: '#17a05a',
  SAS: '#c9d0d6',
  HOU: '#e2324f',
  LAL: '#f9b52b',
  DET: '#3f74e0',
  OKC: '#2fa4e8',
  DEN: '#f2cf45',
  MIN: '#5fbf8a',
  ATL: '#ef6060',
  ORL: '#4aa3f0',
  NYK: '#f58426',
  MEM: '#8fa9d6',
  MIA: '#d6436b',
  PHI: '#5b86e8',
  DAL: '#6d9be0',
  CLE: '#b03a5b',
  CHA: '#3cc2c4',
  IND: '#f7c948',
  POR: '#e8484f',
  CHI: '#e0263c',
  GSW: '#f7c033',
  TOR: '#d42a4a',
  MIL: '#2d9a63',
};
const board = (w, h, fill = INK.night) =>
  `<rect width="${w}" height="${h}" rx="14" fill="${INK.edge}"/><rect x="2" y="2" width="${w - 4}" height="${h - 4}" rx="12" fill="${fill}"/>`;
// A draft passes and the cloth swings out, a little less each time.
const sway = (angle) =>
  [8, 20, 32, 44, 56, 68, 80, 90]
    .map(
      (at, i) =>
        `${at}%{transform:rotate(${r(angle * 0.74 ** i * (i % 2 ? 1 : -1), 2)}deg)}`,
    )
    .join('');
const pseudo = (seed) => {
  let q = seed;
  return () => (q = (q * 48271) % 2147483647) / 2147483647;
};

const panels = {
  // ---------------------------------------------------------------- three buttons
  buttons() {
    const make = (name, title, sub, label, states, total, colour) => {
      const clock = ticker('n', states, 84, 40, 7, total, colour, { anchor: 'middle' });
      const w = 520;
      const glow = `@keyframes g{0%,92%{opacity:0}93%,100%{opacity:1}}#g{opacity:0;animation:g ${total}s step-end infinite}@keyframes h{0%,90%,100%{transform:translateX(0)}93%,96%{transform:translateX(8px)}}#h{animation:h ${total}s ease-in-out infinite}`;
      const body =
        `<rect width="${w}" height="128" rx="14" fill="${INK.edge}"/><rect x="3" y="3" width="${w - 6}" height="122" rx="11" fill="${INK.coal}"/>` +
        `<rect id="g" x="5" y="5" width="${w - 10}" height="118" rx="10" fill="none" stroke="${INK.red}" stroke-width="5"/>` +
        `<rect x="16" y="16" width="136" height="96" rx="7" fill="#050506"/>${unlit(28, 40, 17, 7, 7)}${clock.svg}` +
        line(title, 174, 64, { size: 41, face: 'black', track: 0.005 }) +
        line(sub, 174, 95, { size: 21, face: 'body', fill: INK.mute }) +
        `<g id="h"><path d="M476 50l14 14-14 14" fill="none" stroke="${colour}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></g>`;
      write(name, w, 128, label, clock.css + glow, body, { cycle: total });
    };
    make(
      'go-site.svg',
      'OPEN THE SITE',
      'Free, with nothing to sign up for',
      'Open the site: free, with nothing to sign up for',
      Array.from({ length: 25 }, (_, i) => [i, String(24 - i)]),
      26,
      INK.red,
    );
    make(
      'go-film.svg',
      'WATCH THE FILM',
      '44 silent seconds with captions',
      'Watch the film: 44 silent seconds with captions',
      Array.from({ length: 45 }, (_, i) => [
        i * 0.5,
        `:${String(44 - i).padStart(2, '0')}`,
      ]),
      24,
      INK.amber,
    );
    make(
      'go-shots.svg',
      'FIND A SHOT',
      'Start with Curry’s 402 threes',
      'Find a shot: start with Stephen Curry’s 402 threes of 2015-16',
      Array.from({ length: 31 }, (_, i) => [
        i * 0.18,
        String(Math.round(402 * (1 - (1 - i / 30) ** 2))),
      ]),
      12,
      INK.chalk,
    );
  },

  // ---------------------------------------------------------------- one man against a team
  race() {
    const plays = fact('eightyone').filter((p) => p.at >= 1440);
    const [W, H, L, R, T, B] = [1600, 800, 84, 1180, 176, 690];
    const total = 15;
    const run = 11;
    const x = (s) => L + ((s - 1440) / 1440) * (R - L);
    const y = (v) => B - (v / 60) * (B - T);
    const when = (s) => ((Math.min(s, 2880) - 1440) / 1440) * run;
    const track = (mine) => {
      let v = 0;
      let d = `M${L} ${r(y(0))}`;
      const states = [[0, '0']];
      const dots = [];
      for (const p of plays.filter(mine)) {
        v += p.points;
        d += `H${r(x(p.at))}V${r(y(v))}`;
        dots.push([x(p.at), y(v), p.points]);
        states.push([when(p.at), String(v)]);
      }
      return { d: `${d}H${R}`, states, v, dots };
    };
    const man = track((p) => p.bryant);
    const team = track((p) => p.side === 'TOR');
    const a = ticker('a', man.states, 1392, 236, 17, total, INK.gold, {
      anchor: 'middle',
    });
    const b = ticker('b', team.states, 1392, 516, 17, total, INK.red, {
      anchor: 'middle',
    });
    const level = plays.find((p) => p.side === 'LAL' && p.score[0] === p.score[1]);
    const low = plays.reduce((m, p) =>
      p.score[0] - p.score[1] < m.score[0] - m.score[1] ? p : m,
    );
    let css = `${a.css}${b.css}@keyframes c{0%{transform:translateX(0)}${pc(run, total)},100%{transform:translateX(${R - L + 40}px)}}#c{transform:translateX(${R - L + 40}px);animation:c ${total}s linear infinite}`;
    let grid = '';
    for (const v of [0, 20, 40, 60])
      grid += `<path d="M${L} ${r(y(v))}H${R}" stroke="#fff" stroke-opacity="${v ? 0.09 : 0.3}" stroke-width="2"/>${line(v, L - 16, y(v) + 8, { size: 24, face: 'mono', anchor: 'end', fill: INK.mute })}`;
    grid += `<path d="M${x(2160)} ${T}V${B}" stroke="#fff" stroke-opacity=".2" stroke-width="2" stroke-dasharray="4 9"/>`;
    const flag = (p, text) => {
      const at = x(p.at);
      return `<path d="M${r(at)} ${B}v30" stroke="${INK.mute}" stroke-width="3"/><circle cx="${r(at)}" cy="${B}" r="7" fill="${INK.chalk}"/>${line(text, at + 10, B + 32, { size: 22, face: 'strong', fill: INK.chalk })}`;
    };
    const body =
      board(W, H) +
      line('ONE MAN AGAINST A TEAM', L, 84, { size: 58, face: 'black' }) +
      line('Points in the second half. Los Angeles, 22 January 2006.', L, 126, {
        size: 27,
        fill: INK.mute,
      }) +
      grid +
      `<path d="${team.d}" fill="none" stroke="${INK.red}" stroke-width="6" stroke-linejoin="round"/><path d="${man.d}" fill="none" stroke="${INK.gold}" stroke-width="8" stroke-linejoin="round"/>` +
      man.dots
        .map(
          ([px, py, n]) =>
            `<circle cx="${r(px)}" cy="${r(py)}" r="${n * 2.6 + 3}" fill="${INK.night}" stroke="${INK.gold}" stroke-width="4"/>`,
        )
        .join('') +
      flag(low, `Lakers down ${low.score[1] - low.score[0]}`) +
      flag(level, `Level at ${level.score[0]}`) +
      `<svg x="${L}" y="${T - 34}" width="${R - L + 24}" height="${B - T + 40}" overflow="hidden"><g id="c"><rect width="${R - L + 60}" height="${B - T + 50}" fill="${INK.night}"/><rect width="4" height="${B - T + 50}" fill="${INK.chalk}"/></g></svg>` +
      line('THIRD QUARTER', (L + x(2160)) / 2, B + 76, {
        size: 26,
        face: 'bold',
        track: 0.12,
        anchor: 'middle',
        fill: INK.mute,
      }) +
      line('FOURTH QUARTER', (R + x(2160)) / 2, B + 76, {
        size: 26,
        face: 'bold',
        track: 0.12,
        anchor: 'middle',
        fill: INK.mute,
      }) +
      [
        [178, 'KOBE BRYANT', a.svg],
        [458, 'TORONTO RAPTORS', b.svg],
      ]
        .map(
          ([top, name, svg]) =>
            `<rect x="1236" y="${top - 38}" width="312" height="252" rx="12" fill="${INK.film}"/><rect x="1250" y="${top + 24}" width="284" height="176" rx="7" fill="#050506"/>${unlit(1264, top + 41, 27, 14, 9.9)}${svg}` +
            line(name, 1392, top + 6, {
              size: 30,
              face: 'bold',
              track: 0.08,
              anchor: 'middle',
            }),
        )
        .join('');
    write(
      'race.svg',
      W,
      H,
      `Points in the second half on 22 January 2006: Kobe Bryant ${man.v}, the whole Toronto Raptors team ${team.v}. The Lakers were down ${low.score[1] - low.score[0]} early in the third quarter and level at ${level.score[0]} late in it.`,
      css,
      body,
      { cycle: total },
    );
  },

  // ---------------------------------------------------------------- ten thousand seats
  crowd() {
    const { titles, through } = fact('season');
    const won = Object.entries(titles)
      .filter(([, n]) => n)
      .sort((a, b) => b[1] - a[1]);
    const [W, H, cx, cy] = [1600, 1176, 800, 596];
    const rows = 40;
    const aisle = Math.PI / 9;
    const fill = (gap) => {
      const seats = [];
      for (let i = 0; i < rows; i += 1) {
        const [a, b] = [262 + i * 12.3, 172 + i * 8.3];
        const round = Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
        const n = Math.round(round / gap);
        // equal steps along the row, not equal angles
        let turn = 0;
        for (let k = 0; k < n; k += 1) {
          const [px, py] = [a * Math.sin(turn), -b * Math.cos(turn)];
          const angle = (Math.atan2(px, -py) + Math.PI * 2) % (Math.PI * 2);
          const off =
            Math.abs(((angle + aisle / 2) % aisle) - aisle / 2) * Math.hypot(px, py);
          if (off > 5.5) seats.push([cx + px, cy + py, angle]);
          turn += round / n / Math.hypot(a * Math.cos(turn), b * Math.sin(turn));
          if (turn > Math.PI * 2) break;
        }
      }
      return seats;
    };
    let gap = 8;
    while (fill(gap).length > 10_060) gap += 0.02;
    while (fill(gap).length < 10_000) gap -= 0.005;
    const seats = fill(gap)
      .slice(0, 10_000)
      .sort((p, q) => p[2] - q[2]);
    if (seats.length !== 10_000) throw new Error('The arena needs ten thousand seats.');
    const total = 16;
    let css = '';
    let body = board(W, H, '#08080a');
    let from = 0;
    const names = [];
    won.forEach(([team, n], i) => {
      const mine = seats.slice(from, from + n);
      const t = 0.4 + (from / 10_000) * 5;
      css += `@keyframes w${i}{0%{opacity:1}${pc(0.5, total)},${pc(t + 0.6, total)}{opacity:.07}${pc(t + 1.1, total)},100%{opacity:1}}#w${i}{animation:w${i} ${total}s linear infinite}`;
      body += `<path id="w${i}" d="${mine.map(([x, y]) => `M${r(x)} ${r(y)}h0`).join('')}" stroke="${TEAMS[team]}" stroke-width="6.800" stroke-linecap="round" fill="none"/>`;
      if (n > 250) {
        const angle = mine[Math.floor(n / 2)][2];
        names.push([team, n, angle]);
      }
      from += n;
    });
    // camera flashes
    const rand = pseudo(77);
    for (let g = 0; g < 12; g += 1) {
      let some = '';
      for (let i = 0; i < 4; i += 1) {
        const [x, y] = seats[Math.floor(rand() * 10_000)];
        some += `<circle cx="${r(x)}" cy="${r(y)}" r="5.500" fill="#fff"/>`;
      }
      const flash = [2 + g * 0.55, 9 + rand() * 6].map(
        (t) =>
          `${pc(t, total)}{opacity:0}${pc(t + 0.12, total)}{opacity:1}${pc(t + 0.5, total)}{opacity:0}`,
      );
      css += `@keyframes f${g}{0%{opacity:0}${flash.join('')}100%{opacity:0}}#f${g}{opacity:0;animation:f${g} ${total}s linear infinite}`;
      body += `<g id="f${g}">${some}</g>`;
    }
    // the floor in the middle
    body +=
      `<clipPath id="k"><rect x="${cx - 176}" y="${cy - 100}" width="352" height="200" rx="5"/></clipPath><image href="${embed('pieces/floor.webp')}" x="${cx - 200}" y="${cy - 113}" width="400" height="226" clip-path="url(#k)"/>` +
      `<g fill="none" stroke="#fff" stroke-width="3"><rect x="${cx - 164}" y="${cy - 88}" width="328" height="176"/><path d="M${cx} ${cy - 88}V${cy + 88}"/><circle cx="${cx}" cy="${cy}" r="22"/>` +
      [-1, 1]
        .map(
          (s) =>
            `<rect x="${s < 0 ? cx - 164 : cx + 164 - 66}" y="${cy - 28}" width="66" height="56" fill="${INK.deep}"/><path d="M${cx + s * 164} ${cy - 77}h${-s * 49}A83 83 0 0 ${s < 0 ? 1 : 0} ${cx + s * 115} ${cy + 77}h${s * 49}"/>`,
        )
        .join('') +
      '</g>';
    for (const [team, n, angle] of names) {
      const far = n > 2000 ? 26 : 30;
      const [px, py] = [
        cx + (262 + far * 12.3) * Math.sin(angle),
        cy - (172 + far * 8.3) * Math.cos(angle),
      ];
      const big = n > 2000;
      const text = n.toLocaleString('en');
      const wide = big ? 214 : 118;
      const tall = big ? 128 : 66;
      body +=
        `<rect x="${r(px - wide / 2)}" y="${r(py - tall / 2)}" width="${wide}" height="${tall}" rx="9" fill="#08080a" fill-opacity=".93"/>` +
        line(team, px, py - (big ? 12 : 3), {
          size: big ? 58 : 29,
          face: 'black',
          anchor: 'middle',
          fill: TEAMS[team],
        }) +
        line(text, px, py + (big ? 42 : 24), {
          size: big ? 46 : 25,
          face: 'bold',
          anchor: 'middle',
        });
    }
    body +=
      line('TEN THOUSAND SEASONS', 48, 82, { size: 58, face: 'black' }) +
      paragraph(
        'One seat for each simulated finish, colored by champion.',
        48,
        121,
        370,
        { size: 26, fill: INK.mute, lead: 1.3 },
      );
    const date = new Date(`${through}T12:00Z`).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
    body +=
      line('RESULTS KNOWN THROUGH', W - 48, 66, {
        size: 22,
        face: 'bold',
        track: 0.1,
        anchor: 'end',
        fill: INK.mute,
      }) + line(date, W - 48, 100, { size: 32, face: 'bold', anchor: 'end' });
    let x = 48;
    for (const [team, n] of won.filter(([, c]) => c <= 250)) {
      body += `<circle cx="${x + 8}" cy="${H - 44}" r="8" fill="${TEAMS[team]}"/>`;
      const text = `${team} ${n}`;
      body += line(text, x + 23, H - 35, { size: 25, face: 'bold' });
      x += 23 + measure(text, { size: 25, face: 'bold' }) + 22;
    }
    write(
      'crowd.svg',
      W,
      H,
      `Ten thousand simulated finishes to the 2026-27 season, drawn as seats in an arena and colored by champion, with results through ${date}: ${won.map(([t, n]) => `${t} ${n}`).join(', ')}.`,
      css,
      body,
      { cycle: total },
    );
  },

  // ---------------------------------------------------------------- the rafters
  rafters() {
    const all = fact('champions');
    const [W, H] = [1600, 712];
    const sizes = [
      [15, 92, 0.62],
      [14, 98, 0.8],
      [14, 104, 1],
    ];
    let css = '';
    let body = board(W, H, '#0b0b0e');
    body += `<defs><linearGradient id="l" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff3d6" stop-opacity=".20"/><stop offset="1" stop-color="#fff3d6" stop-opacity="0"/></linearGradient><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset=".35" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".38"/></linearGradient><clipPath id="o"><rect x="2" y="2" width="1596" height="708" rx="12"/></clipPath></defs>`;
    body += '<g clip-path="url(#o)">';
    // the roof: a truss, and lamps on it
    let truss = '';
    for (let x = -40; x < 1640; x += 56) truss += `M${x} 20l28 36l28-36`;
    body += `<path d="${truss}M0 20H1600M0 56H1600" stroke="#26262d" stroke-width="5" fill="none"/>`;
    for (const [i, x] of [180, 590, 1010, 1420].entries()) {
      css += `@keyframes b${i}{25%{transform:rotate(${i % 2 ? 7 : -7}deg)}75%{transform:rotate(${i % 2 ? -7 : 7}deg)}}#b${i}{transform-origin:${x}px 50px;animation:b${i} 16s ease-in-out infinite}`;
      body += `<path id="b${i}" d="M${x - 12} 50L${x - 190} 780H${x + 190}L${x + 12} 50Z" fill="url(#l)"/>`;
    }
    let from = 0;
    const rand = pseudo(1984);
    sizes.forEach(([n, step, light], row) => {
      const w = step - 12;
      const h = w * 1.86;
      const top = 84 + row * 204;
      const left = (W - n * step) / 2 + 6;
      body += `<path d="M0 ${top}H1600" stroke="#33333b" stroke-width="3"/>`;
      all.slice(from, from + n).forEach(({ season, team }, i) => {
        const x = left + i * step;
        const id = `r${row}n${i}`;
        const year = Number(season.slice(0, 4)) + 1;
        const angle = 1.8 + rand() * 1.7;
        css += `@keyframes ${id}{${sway(angle)}}#${id}{transform-origin:${r(x + w / 2)}px ${top}px;animation:${id} ${r(15 + rand() * 1.6, 2)}s ease-in-out ${r(x / 900, 2)}s infinite}`;
        const shape = `M${r(x)} ${top}h${r(w)}v${r(h - 14)}L${r(x + w / 2)} ${r(top + h)}L${r(x)} ${r(top + h - 14)}Z`;
        const dark = ['SAS', 'LAL', 'GSW', 'DEN'].includes(team);
        const ink = dark ? '#17171c' : '#fff';
        body +=
          `<g id="${id}" opacity="${light}"><path d="${shape}" fill="${TEAMS[team]}"/><path d="M${r(x + 5)} ${top + 6}h${r(w - 10)}" stroke="${ink}" stroke-opacity=".5" stroke-width="2.500"/>` +
          line(team, x + w / 2, top + h * 0.45, {
            size: w * 0.5,
            face: 'black',
            anchor: 'middle',
            fill: ink,
          }) +
          line(year, x + w / 2, top + h * 0.72, {
            size: w * 0.36,
            face: 'bold',
            anchor: 'middle',
            fill: ink,
          }) +
          `<path d="${shape}" fill="url(#s)"/></g>`;
      });
      from += n;
    });
    body += '</g>';
    const count = {};
    for (const { team } of all) count[team] = (count[team] ?? 0) + 1;
    const top = Object.entries(count).sort((a, b) => b[1] - a[1]);
    write(
      'rafters.svg',
      W,
      H,
      `Forty-three championship banners in the rafters, one for each season from 1984 to 2026. ${top.map(([t, n]) => `${t} ${n}`).join(', ')}.`,
      css,
      body,
      { cycle: 19 },
    );
  },

  // ---------------------------------------------------------------- does 70% mean 70%
  calibration() {
    const bins = fact('calibration');
    const [W, H, L, B, size] = [1600, 800, 118, 706, 540];
    const total = 14;
    const x = (v) => L + v * size * 1.24;
    const y = (v) => B - v * size;
    let css = '';
    let body =
      board(W, H) +
      line('WHEN IT SAID 70%', L - 58, 84, { size: 58, face: 'black' }) +
      line(
        'Each ball is a group of games. The line is a perfect forecast.',
        L - 58,
        124,
        { size: 26, fill: INK.mute },
      );
    for (const v of [0, 0.25, 0.5, 0.75, 1]) {
      body += `<path d="M${x(0)} ${y(v)}H${x(1)}" stroke="#fff" stroke-opacity="${v ? 0.08 : 0.3}" stroke-width="2"/>`;
      if (v)
        body += line(`${v * 100}`, x(0) - 14, y(v) + 8, {
          size: 23,
          face: 'mono',
          anchor: 'end',
          fill: INK.mute,
        });
      body += line(`${v * 100}%`, x(v), B + 34, {
        size: 23,
        face: 'mono',
        anchor: 'middle',
        fill: INK.mute,
      });
    }
    body +=
      line('forecast chance that the home team wins', x(0.5), B + 70, {
        size: 24,
        anchor: 'middle',
        fill: INK.chalk,
      }) +
      line('home teams that did win', x(0) + 14, y(1) + 8, {
        size: 24,
        fill: INK.chalk,
      });
    body += `<path d="M${x(0)} ${y(0)}L${x(1)} ${y(1)}" stroke="${INK.red}" stroke-width="3" stroke-dasharray="10 9"/>`;
    bins.forEach(([, n, predicted, seen], i) => {
      const R = 9 + Math.sqrt(n) * 0.78;
      const t = 0.5 + i * 0.32;
      css += `@keyframes d${i}{0%,${pc(t, total)}{transform:translateY(-760px);animation-timing-function:cubic-bezier(.5,0,.9,.6)}${pc(t + 0.5, total)}{transform:translateY(0);animation-timing-function:cubic-bezier(.2,.6,.5,1)}${pc(t + 0.68, total)}{transform:translateY(-34px);animation-timing-function:cubic-bezier(.5,0,.8,.5)}${pc(t + 0.86, total)},100%{transform:translateY(0)}}#d${i}{animation:d${i} ${total}s infinite}`;
      body += `<g id="d${i}"><g transform="translate(${r(x(predicted))} ${r(y(seen))}) scale(${r(R / 10, 2)})"><circle r="10" fill="#e8762b"/><path d="M-10 0H10M0-10V10M-7.200-7Q-2.500 0-7.200 7M7.200-7Q2.500 0 7.200 7" stroke="#2b1206" stroke-width="${r(14 / R, 2)}" fill="none"/><circle r="10" fill="url(#z)"/></g></g>`;
    });
    // the 222 disagreements
    const [left, foot] = [956, 690];
    body +=
      `<path d="M900 60V740" stroke="${INK.edge}" stroke-width="2"/>` +
      line('222 ARGUMENTS', left, 84, { size: 58, face: 'black' }) +
      line('Games where the two models disagreed.', left, 124, {
        size: 26,
        fill: INK.mute,
      });
    const seat = (k, side) => [
      left + 14 + side * 300 + (k % 10) * 25.5,
      foot - Math.floor(k / 10) * 25.5,
    ];
    for (let k = 0; k < 12; k += 1) {
      const t = 1 + k * 0.42;
      css += `@keyframes e${k}{0%,${pc(t, total)}{opacity:0;transform:translateY(-40px)}${pc(t + 0.35, total)},100%{opacity:1;transform:translateY(0)}}.e${k}{animation:e${k} ${total}s ease-out infinite}`;
      for (const side of [0, 1]) {
        let d = '';
        for (let j = k * 10; j < Math.min(111, k * 10 + 10); j += 1) {
          const [px, py] = seat(j, side);
          d += `M${r(px)} ${r(py)}h0`;
        }
        body += `<path class="e${k}" d="${d}" stroke="${side ? INK.amber : INK.chalk}" stroke-width="19" stroke-linecap="round"/>`;
      }
    }
    for (const [side, name] of [
      [0, 'SIMPLER MODEL'],
      [1, 'NEWER BLEND'],
    ]) {
      const middle = left + 14 + side * 300 + 115;
      body +=
        line('111', middle, 370, {
          size: 118,
          face: 'black',
          anchor: 'middle',
          fill: side ? INK.amber : INK.chalk,
        }) +
        line(`RIGHT: ${name}`, middle, 252, {
          size: 25,
          face: 'bold',
          track: 0.05,
          anchor: 'middle',
          fill: INK.mute,
        });
    }
    write(
      'calibration.svg',
      W,
      H,
      `Left: forecast chance against what happened, in ten groups of games from five seasons; ${bins.map(([, n, p, o]) => `${n} games forecast at ${r(p * 100)}%, won ${r(o * 100)}%`).join('; ')}. Right: the two models picked different winners in 222 games and each was right in 111.`,
      css,
      body,
      {
        cycle: total,
        defs: '<radialGradient id="z" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#fff" stop-opacity=".35"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".45"/></radialGradient>',
      },
    );
  },

  // ---------------------------------------------------------------- one shot in five bytes
  bytes() {
    const shot =
      '{"gameId":"0041800217","eventId":603,"playerId":202695,"teamIsHome":true,"period":4,"clock":0,"made":true,"three":false,"action":"Fadeaway Jump Shot","zone":"Mid-Range","area":"Right Side(R)","range":"8-16 ft.","distance":15,"x":149,"y":32,"position":0,"recovered":false}';
    const [W, H] = [1600, 520];
    const total = 12;
    const cell = 21.2;
    const across = 70;
    let css = '';
    let body =
      board(W, H) +
      line(`ONE SHOT, ${shot.length} BYTES`, 60, 84, { size: 58, face: 'black' });
    const rows = [];
    for (let i = 0; i < shot.length; i += across) rows.push(shot.slice(i, i + across));
    rows.forEach((text, j) => {
      const y = 128 + j * 44;
      css += `@keyframes p${j}{0%,${pc(3 + j * 0.12, total)}{transform:translate(0,0) scale(1);opacity:1}${pc(4.6 + j * 0.12, total)},${pc(10.6, total)}{transform:translate(${800 - 60}px,${390 - y}px) scale(0);opacity:0}100%{transform:translate(0,0) scale(1);opacity:1}}#p${j}{transform-origin:60px ${y}px;animation:p${j} ${total}s cubic-bezier(.6,0,.3,1) infinite}`;
      const word = [...text]
        .map((c, i) =>
          c === ' '
            ? ''
            : line(c, 60 + (i + 0.5) * cell, y + 25, {
                size: 32,
                face: 'mono',
                anchor: 'middle',
                fill: /[\d]/.test(c)
                  ? INK.amber
                  : /[{}",:]/.test(c)
                    ? '#75737a'
                    : INK.chalk,
              }),
        )
        .join('');
      body += `<use href="#k${j}" opacity=".13"/><g id="p${j}"><g id="k${j}"><rect x="58" y="${y - 3}" width="${r(text.length * cell + 4)}" height="38" rx="5" fill="${INK.film}"/>${word}</g></g>`;
    });
    css += `@keyframes v{0%,${pc(4.4, total)}{opacity:0;transform:scale(.4)}${pc(5, total)}{opacity:1;transform:scale(1.08)}${pc(5.25, total)},100%{opacity:1;transform:scale(1)}}#v{transform-origin:800px 400px;animation:v ${total}s ease-out infinite}`;
    let five = '';
    for (let i = 0; i < 5; i += 1)
      five += `<rect x="${616 + i * 76}" y="346" width="64" height="64" rx="8" fill="${INK.red}"/><rect x="${616 + i * 76}" y="346" width="64" height="20" rx="8" fill="#fff" opacity=".16"/>`;
    body += `<g id="v">${five}${line('FIVE AND A BIT', 798, 462, { size: 40, face: 'black', anchor: 'middle' })}</g>`;
    write(
      'bytes.svg',
      W,
      H,
      `The record of Kawhi Leonard’s last shot is ${shot.length} bytes as text. Packed with the rest of its season, a shot averages 5.2 bytes.`,
      css,
      body,
      { cycle: total },
    );
  },

  // ---------------------------------------------------------------- the system as a play
  playbook() {
    const [W, H] = [1600, 1060];
    const chalk = '#e9e7e2';
    let css = '';
    let body = `<rect width="${W}" height="${H}" rx="18" fill="#5b3a1f"/><rect x="9" y="9" width="${W - 18}" height="${H - 18}" rx="12" fill="#14201c"/><rect x="9" y="9" width="${W - 18}" height="${H - 18}" rx="12" filter="url(#dust)" opacity=".3"/>`;
    // half a court, faint, with the basket at the right
    body += `<g fill="none" stroke="${chalk}" stroke-opacity=".17" stroke-width="5"><path d="M60 150V1000H1540V150Z"/><path d="M1540 455H1190V695H1540"/><circle cx="1190" cy="575" r="120"/><path d="M1540 215H1330A530 530 0 0 0 1330 935H1540"/><path d="M60 455a120 120 0 0 1 0 240"/></g>`;
    body +=
      line('HOW IT IS WIRED', 60, 96, { size: 60, face: 'black', fill: chalk }) +
      line(
        'Solid: runs once, ahead of time. Dashed: happens when you click.',
        60,
        132,
        { size: 25, fill: '#a9b5ae' },
      );
    const spots = {
      feed: [206, 330, 'X', 'NBA.com records', 'box scores, plays, shots'],
      check: [560, 330, '1', 'Reconcile', 'every shot against its box score'],
      pack: [930, 330, '2', 'Pack and pin', 'columns, Brotli, SHA-256'],
      train: [560, 820, '3', 'Train offline', 'Python, earlier dates only'],
      play: [930, 820, '4', 'Play it out', '10,000 finishes, then dated'],
      serve: [1190, 575, '5', 'Serve', 'Cloudflare Worker or Express'],
      you: [1440, 575, 'O', 'Your browser', 'React checks every reply'],
    };
    const wavy = (d, id, dashed) =>
      `<path id="${id}" d="${d}" fill="none" stroke="${dashed ? '#ffd166' : chalk}" stroke-width="5" stroke-linecap="round"${dashed ? ' stroke-dasharray="3 15"' : ''} marker-end="url(#${dashed ? 'ay' : 'aw'})"/>`;
    const passes = [
      ['a', 'M262 330H494'],
      ['b', 'M618 330H864'],
      ['c', 'M560 492V748'],
      ['d', 'M618 820H864'],
      ['e', 'M990 330C1090 330 1050 552 1124 552'],
      ['f', 'M990 820C1090 820 1050 598 1124 598'],
    ];
    for (const [id, d] of passes) body += wavy(d, id, false);
    body +=
      wavy('M1402 528Q1315 440 1232 522', 'g', true) +
      wavy('M1252 575H1380', 'h', true);
    // the ball goes round: records, check, pack, serve, browser
    const total = 12;
    const way = 'M206 330H560H930Q1060 560 1190 575H1440';
    const second = 'M560 330V820H930Q1040 590 1190 575H1440';
    css += `@keyframes o{0%{offset-distance:0%;opacity:0}4%{opacity:1}46%{offset-distance:100%;opacity:1}50%,100%{offset-distance:100%;opacity:0}}#o1,#o2{offset-rotate:0deg;opacity:0;animation:o ${total}s cubic-bezier(.45,.05,.55,.95) infinite}#o1{offset-path:path('${way}')}#o2{offset-path:path('${second}');animation:o ${total}s cubic-bezier(.45,.05,.55,.95) ${total / 2}s infinite}`;
    css += `@keyframes t{to{stroke-dashoffset:-36}}#g,#h{animation:t .9s linear 20}`;
    for (const [x, y, sign, name, sub] of Object.values(spots)) {
      const tone = sign === 'X' ? '#ff7b6b' : sign === 'O' ? '#ffd166' : chalk;
      const mark =
        sign === 'X'
          ? `<path d="M${x - 27} ${y - 27}l54 54m0-54l-54 54" stroke="${tone}" stroke-width="11" stroke-linecap="round"/>`
          : `<circle cx="${x}" cy="${y}" r="41" fill="#14201c" stroke="${tone}" stroke-width="7"/>${sign === 'O' ? '' : line(sign, x, y + 18, { size: 50, face: 'black', anchor: 'middle', fill: tone })}`;
      body +=
        mark +
        line(name, x, y + 86, {
          size: 33,
          face: 'bold',
          anchor: 'middle',
          fill: chalk,
        }) +
        paragraph(sub, x, y + 118, sign === '5' ? 190 : 240, {
          size: 23,
          lead: 1.25,
          anchor: 'middle',
          fill: '#a9b5ae',
        });
    }
    body += ['o1', 'o2']
      .map(
        (id) =>
          `<g id="${id}"><circle r="19" fill="#e8762b"/><path d="M-19 0H19M0-19V19M-13-13Q-4 0-13 13M13-13Q4 0 13 13" stroke="#2b1206" stroke-width="2.600" fill="none"/></g>`,
      )
      .join('');
    const arrow = (id, colour) =>
      `<marker id="${id}" viewBox="0 0 12 12" refX="9" refY="6" markerWidth="5.500" markerHeight="5.500" orient="auto"><path d="M1 1l9 5-9 5" fill="none" stroke="${colour}" stroke-width="2.400" stroke-linecap="round" stroke-linejoin="round"/></marker>`;
    write(
      'playbook.svg',
      W,
      H,
      'A coach’s chalkboard. NBA.com records are reconciled against box scores, packed and pinned; models are trained offline and 10,000 finishes are played out and dated; a Cloudflare Worker or an Express server serves the results; the browser checks every reply.',
      css,
      body,
      {
        cycle: total * 1.5,
        defs: `${arrow('aw', chalk)}${arrow('ay', '#ffd166')}<filter id="dust" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".013 .021" numOctaves="4" seed="8"/><feColorMatrix values="0 0 0 0 .85 0 0 0 0 .9 0 0 0 0 .87 0 0 0 .42 -.16"/></filter>`,
      },
    );
  },
};

const only = process.argv.slice(3);
for (const [name, draw] of Object.entries(panels))
  if (!only.length || only.includes(name)) draw();
