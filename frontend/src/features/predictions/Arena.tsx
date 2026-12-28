import { seats, type Seat } from './seats';
import { useEffect, useRef } from 'react';
import { useMotionAllowed } from '../../motion/MotionPreference';
import { color, mark, nick, number, city } from './forecast';

const tau = 2 * Math.PI;
type C = CanvasRenderingContext2D;
function bowl(c: C, t: string) {
  const hue = color(t);
  function ring(r: number, fill: string, stroke: string, width: number) {
    c.beginPath();
    c.roundRect(-232 - r, -74 - r, 464 + 2 * r, 148 + 2 * r, r);
    c.fillStyle = fill;
    c.fill();
    c.strokeStyle = stroke;
    c.lineWidth = width;
    c.stroke();
  }
  c.shadowBlur = 24;
  c.shadowColor = '#000';
  ring(257, '#101116', '#292b30', 1);
  c.shadowBlur = 0;
  for (const r of [254, 192, 133, 69]) {
    ring(r, '#08090c', '#35373c', 1.2);
    ring(r - 4, '#131418', '#1f2126', 2);
    ring(r - 8, '#101114', '#08090c', 3);
  }
  // Concourse lighting, gates and the media tables along the sidelines.
  for (const sx of [-1, 1])
    for (const sy of [-1, 1]) {
      c.save();
      c.scale(sx, sy);
      for (const y of [200, 259, 323]) {
        c.fillStyle = '#06070a';
        c.fillRect(0, y - 9, 9, 26);
        for (let x = 12; x < 230; x += 13) {
          c.fillStyle = x % 3 ? '#4c525b' : '#80868a';
          c.fillRect(x, y, 8, 1);
        }
        c.fillStyle = '#baa57c';
        c.fillRect(2, y + 14, 4, 1.5);
      }
      for (const x of [358, 417, 478]) {
        c.fillStyle = '#06070a';
        c.fillRect(x - 8, 0, 20, 10);
        c.fillStyle = '#b99d71';
        c.fillRect(x + 9, 2, 1.5, 5);
      }
      c.fillStyle = '#08090b';
      c.fillRect(0, 129, 206, 9);
      for (let i = 0; i < 32; i++) {
        c.fillStyle = i % 7 === 1 ? hue + '77' : '#414349';
        c.fillRect(4 + 6 * i, 132, 4, 3);
      }
      for (let i = 0; i < 4; i++) {
        c.fillStyle = i % 2 ? '#d2d4cf' : hue;
        c.fillRect(4 + 24 * i, 128, 20, 1.5);
      }
      c.restore();
    }
}
function court(c: C, t: string, logo?: HTMLImageElement) {
  const shade = color(t);
  c.save();
  c.scale(4.1, 4.1);
  const fill = (x: number, y: number, w: number, h: number, col: string) => {
    c.fillStyle = col;
    c.fillRect(x, y, w, h);
  };
  const line = (x: number, y: number, a: number, b: number) => {
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(a, b);
    c.stroke();
  };
  const arc = (x: number, y: number, r: number, from = 0, to = tau) => {
    c.beginPath();
    c.arc(x, y, r, from, to);
    c.stroke();
  };
  c.shadowColor = '#000';
  c.shadowBlur = 12;
  fill(-52, -30, 104, 60, '#0b0d10');
  c.shadowBlur = 0;
  fill(-52, -30, 104, 60, shade + '30');
  c.strokeStyle = shade + '99';
  c.lineWidth = 0.35;
  c.strokeRect(-52, -30, 104, 60);
  c.save();
  c.beginPath();
  c.rect(-47, -25, 94, 50);
  c.clip();
  fill(-47, -25, 94, 50, '#c89760');
  let seed = 137;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  // Alternating parquet squares in Boston, staggered strip flooring elsewhere.
  for (let y = -25; y < 25; y += 5)
    for (let x = -50; x < 50; x += 5) {
      c.save();
      c.translate(x + 2.5, y + 2.5);
      if (t === 'BOS' && (x + y) % 10) c.rotate(Math.PI / 2);
      const tone = rand() * 12;
      for (let k = 0; k < 5; k++) {
        const v = Math.floor(rand() * 28 + tone);
        fill(
          -2.5,
          k - 2.5,
          5.04,
          0.97,
          'rgb(' + (194 + v) + ',' + (143 + v) + ',' + (85 + v) + ')',
        );
        fill(-2.3, k - 2.5 + rand(), rand() * 4, 0.08, '#fff2bc66');
      }
      c.restore();
    }
  const sun = c.createRadialGradient(0, -10, 2, 0, 0, 54);
  sun.addColorStop(0, '#fff2c377');
  sun.addColorStop(0.7, '#ffeec42a');
  sun.addColorStop(1, '#27110050');
  c.fillStyle = sun;
  c.fillRect(-47, -25, 94, 50);
  c.restore();
  c.lineWidth = 0.31;
  c.strokeStyle = '#fff8de';
  c.strokeRect(-47, -25, 94, 50);
  line(0, -25, 0, 25);
  for (const side of [1, -1]) {
    c.save();
    c.scale(side, side);
    fill(-47, -8, 19, 16, '#0d1014e8');
    fill(-47, -8, 19, 16, shade + '61');
    c.strokeRect(-47, -8, 19, 16);
    arc(-28, 0, 6, -Math.PI / 2, Math.PI / 2);
    c.setLineDash([1.5, 1.1]);
    arc(-28, 0, 6, Math.PI / 2, 1.5 * Math.PI);
    c.setLineDash([]);
    const a = Math.asin(22 / 23.75),
      end = -41.75 + Math.cos(a) * 23.75;
    arc(-41.75, 0, 23.75, -a, a);
    for (const sign of [-1, 1]) {
      line(-47, 22 * sign, end, 22 * sign);
      for (const x of [-40, -37, -34, -31]) line(x, 8 * sign, x, 8.8 * sign);
      line(-19, 25 * sign, -19, 22 * sign);
    }
    arc(-41.75, 0, 4, -Math.PI / 2, Math.PI / 2);
    c.fillStyle = '#fff';
    c.font = '800 3.2px "Saira Condensed", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(
      (side === 1 ? city(t) : nick(t)).toUpperCase().split('').join(' '),
      0,
      -27.6,
      62,
    );
    c.rotate(-Math.PI / 2);
    c.fillText(t.split('').join(' '), 0, -49.5);
    c.rotate(Math.PI / 2);
    c.shadowColor = '#000b';
    c.shadowBlur = 3;
    c.shadowOffsetY = 2;
    fill(-48, -0.65, 5.2, 1.3, '#2a2b31');
    fill(-43.2, -3, 0.42, 6, '#fff');
    c.strokeStyle = '#ff6725';
    c.lineWidth = 0.5;
    arc(-41.75, 0, 0.88);
    c.restore();
  }
  c.beginPath();
  c.arc(0, 0, 7.85, 0, tau);
  c.fillStyle = '#faf2d9';
  c.fill();
  c.strokeStyle = '#222';
  c.stroke();
  if (logo?.naturalWidth) c.drawImage(logo, -7.55, -7.55, 15.1, 15.1);
  else {
    c.fillStyle = '#141416';
    c.font = 'bold 4.4px sans-serif';
    c.textAlign = 'center';
    c.fillText(t, 0, 1.4);
  }
  c.restore();
}
export function Arena({
  team,
  count,
  total,
}: {
  team: string;
  count: number;
  total: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const motion = useMotionAllowed();
  useEffect(() => {
    const canvas = ref.current!,
      c = canvas.getContext('2d');
    if (!c) return;
    const size = Math.min(1600, Math.max(1000, Math.round(canvas.clientWidth * 2)));
    canvas.width = size;
    canvas.height = Math.round(size * 0.66);
    const w = canvas.width,
      h = canvas.height;
    const layer = () => {
      const el = document.createElement('canvas');
      el.width = w;
      el.height = h;
      const g = el.getContext('2d')!;
      g.translate(w / 2, h / 2);
      g.scale(w / 1000, w / 1000);
      return g;
    };
    const base = layer(),
      lights = layer();
    const data = seats(total),
      hue = color(team);
    bowl(base, team);
    const outline = new Path2D();
    outline.roundRect(-1.84, -1.68, 3.68, 3.36, 1.1);
    const scale = w / 1000;
    function seat(g: C, p: Seat, fill: string) {
      const x = Math.cos(p.angle) * scale;
      const y = Math.sin(p.angle) * scale;
      g.setTransform(x, y, -y, x, w / 2 + p.x * scale, h / 2 + p.y * scale);
      g.fillStyle = fill;
      g.fill(outline);
      g.fillStyle = '#ffffff36';
      g.fillRect(-1.73, -1.62, 3.46, 0.65);
    }
    base.save();
    lights.save();
    data.forEach((p, i) => {
      const v = Math.floor(52 + ((i * 97 + p.row * 17) % 29) * 0.65);
      seat(base, p, 'rgb(' + v + ',' + (v + 2) + ',' + (v + 9) + ')');
      if (i < count)
        seat(lights, p, i > 0 && i % 38 === 0 ? '#fff' : hue + (i % 7 ? 'ff' : 'bd'));
    });
    lights.restore();
    base.restore();
    const glow = layer();
    glow.setTransform(1, 0, 0, 1, 0, 0);
    glow.filter = 'blur(10px)';
    glow.drawImage(lights.canvas, 0, 0);
    const lit = layer();
    lit.setTransform(1, 0, 0, 1, 0, 0);
    lit.globalAlpha = 0.82;
    lit.drawImage(glow.canvas, 0, 0);
    lit.globalAlpha = 1;
    lit.drawImage(lights.canvas, 0, 0);
    let frame = 0,
      progress = 0;
    const image = new Image();
    function draw(ctx: C) {
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(base.canvas, 0, 0);
      ctx.save();
      if (progress < 1) {
        const end = -Math.PI / 2 + (data[count - 1]?.order ?? 0) * progress;
        ctx.beginPath();
        ctx.moveTo(w / 2, h / 2);
        ctx.arc(w / 2, h / 2, w, -Math.PI / 2, end);
        ctx.closePath();
        ctx.clip();
      }
      ctx.drawImage(lit.canvas, 0, 0);
      ctx.restore();
    }
    function floor() {
      court(base, team, image);
      draw(c!);
    }
    const start = performance.now();
    function tick(now: number) {
      progress =
        motion &&
        count &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 1 - (1 - Math.min(1, (now - start) / 600)) ** 3
          : 1;
      draw(c!);
      if (progress < 1) frame = requestAnimationFrame(tick);
    }
    court(base, team);
    tick(start);
    image.onload = floor;
    image.src = mark(team)?.srcLarge ?? '';
    return () => {
      cancelAnimationFrame(frame);
      image.onload = null;
    };
  }, [team, total, count, motion]);
  return (
    <figure className="pr-arena">
      <canvas
        ref={ref}
        width={1600}
        height={1056}
        aria-label={
          number(count) +
          ' of ' +
          number(total) +
          ' seats lit for ' +
          nameForCanvas(team)
        }
        role="img"
      />
      <figcaption className="pr-micro">
        <span>
          <i />1 seat = 1 season
        </span>
        <span>
          <i />
          {team} title wins
        </span>
      </figcaption>
    </figure>
  );
}
function nameForCanvas(team: string) {
  return city(team) + ' ' + nick(team);
}
