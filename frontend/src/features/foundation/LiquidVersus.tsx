import { useEffect, useRef } from 'react';
import { useMotionAllowed } from '../../motion/MotionPreference';
import { LiquidModel, type Point } from './liquidModel';

const SIZE = 208;
const CENTER = SIZE / 2;

function paint(
  ctx: CanvasRenderingContext2D,
  model: LiquidModel,
  dpr: number,
  color: string,
) {
  ctx.setTransform(dpr, 0, 0, dpr, CENTER * dpr, CENTER * dpr);
  ctx.clearRect(-CENTER, -CENTER, SIZE, SIZE);
  const points = model.boundary();
  ctx.beginPath();
  const first = points[0]!,
    last = points[points.length - 1]!;
  ctx.moveTo((last.x + first.x) / 2, (last.y + first.y) / 2);
  points.forEach((p, i) => {
    const next = points[(i + 1) % points.length]!;
    ctx.quadraticCurveTo(p.x, p.y, (p.x + next.x) / 2, (p.y + next.y) / 2);
  });
  ctx.closePath();
  // The simulation changes only the contour. Colour and glow belong to the
  // original circle; the native CSS surface takes over again at rest.
  ctx.fillStyle = color;
  ctx.fill();
  for (const drop of model.droplets) {
    if (!drop.active) continue;
    const progress = drop.age / drop.lifetime;
    const tail = Math.max(0, (progress - 0.55) / 0.45);
    const radius = drop.radius * (1 - tail * tail * (3 - 2 * tail));
    const stretch =
      1 +
      Math.min(0.75, Math.hypot(drop.vx, drop.vy) / 240) * Math.exp(-drop.age * 6) +
      Math.sin(drop.age * (24 / Math.sqrt(drop.radius)) + drop.phase) *
        drop.wobble *
        Math.exp(-drop.age * 5);
    // Briefly narrow a liquid neck before the independently integrated mass leaves.
    if (drop.age < drop.neckTime) {
      const angle = Math.atan2(drop.y - model.offset.y, drop.x - model.offset.x);
      const index =
        Math.round(((angle / (Math.PI * 2) + 1) % 1) * model.nodes.length) %
        model.nodes.length;
      const edge = model.radius + model.nodes[index]!.displacement;
      const ax = model.offset.x + Math.cos(angle) * edge;
      const ay = model.offset.y + Math.sin(angle) * edge;
      const tx = -Math.sin(angle),
        ty = Math.cos(angle);
      const width = radius * 0.8 * Math.pow(1 - drop.age / drop.neckTime, 1.5);
      const mx = (ax + drop.x) / 2,
        my = (ay + drop.y) / 2;
      ctx.beginPath();
      ctx.moveTo(ax + tx * width, ay + ty * width);
      ctx.quadraticCurveTo(
        mx,
        my,
        drop.x + tx * radius * 0.5,
        drop.y + ty * radius * 0.5,
      );
      ctx.lineTo(drop.x - tx * radius * 0.5, drop.y - ty * radius * 0.5);
      ctx.quadraticCurveTo(mx, my, ax - tx * width, ay - ty * width);
      ctx.closePath();
      ctx.fill();
    }
    ctx.beginPath();
    ctx.ellipse(
      drop.x,
      drop.y,
      radius * stretch,
      radius / stretch,
      Math.atan2(drop.vy, drop.vx),
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
}

/** Decorative liquid surface. No React renders in the animation loop; no idle rendering. */
export function LiquidVersus() {
  const hostRef = useRef<HTMLSpanElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const allowed = useMotionAllowed();

  useEffect(() => {
    const host = hostRef.current,
      canvas = canvasRef.current;
    if (!host || !canvas || !allowed || !window.matchMedia('(pointer: fine)').matches)
      return;
    let ctx: CanvasRenderingContext2D | null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      return;
    }
    if (!ctx) return;
    const context = ctx;
    const color = getComputedStyle(host).getPropertyValue('--red').trim();
    const model = new LiquidModel();
    let dpr = 1,
      frame = 0,
      lastTime = 0,
      visible = false;
    let reportedDrops = -1;
    let reportedEmitted = -1;
    let bounds = host.getBoundingClientRect();
    let previous: (Point & { time: number }) | null = null;

    function render() {
      try {
        paint(context, model, dpr, color);
        host!.dataset.liquid = 'ready';
        if (reportedDrops !== model.activeDroplets) {
          reportedDrops = model.activeDroplets;
          host!.dataset.droplets = String(reportedDrops);
        }
        if (reportedEmitted !== model.emittedTotal) {
          reportedEmitted = model.emittedTotal;
          host!.dataset.emitted = String(reportedEmitted);
          host!.dataset.emittedMass = model.emittedMass.toFixed(3);
        }
      } catch {
        delete host!.dataset.liquid;
        visible = false;
      }
    }
    function stop() {
      cancelAnimationFrame(frame);
      frame = 0;
      lastTime = 0;
      previous = null;
      model.reset();
      render();
      host!.dataset.active = 'false';
    }
    function tick(time: number) {
      frame = 0;
      if (!visible || document.hidden) return;
      // The liquid follows the clock, not the frame count: a busy device draws fewer frames but
      // settles just as soon. Each step stays at 1/120 s or less, so a long frame is still stable.
      const elapsed = Math.min(1, (time - (lastTime || time - 16.67)) / 1000);
      lastTime = time;
      const steps = Math.max(1, Math.ceil(elapsed * 120));
      for (let i = 0; i < steps; i++) model.step(elapsed / steps);
      render();
      if (visible && model.energy() > 0.002) frame = requestAnimationFrame(tick);
      else stop();
    }
    function measure() {
      bounds = host!.getBoundingClientRect();
      previous = null;
      const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
      if (nextDpr !== dpr || !canvas!.width) {
        dpr = nextDpr;
        canvas!.width = Math.round(SIZE * dpr);
        canvas!.height = Math.round(SIZE * dpr);
        render();
      }
    }
    function pointer(event: PointerEvent) {
      if (!visible || document.hidden || event.pointerType === 'touch') return;
      const point = {
        x: event.clientX - bounds.left - bounds.width / 2,
        y: event.clientY - bounds.top - bounds.height / 2,
        time: event.timeStamp,
      };
      if (previous) {
        // Test the swept bounds, not just endpoints: a very fast cursor can cross
        // the whole object between events while both endpoints sit outside it.
        const near =
          Math.min(point.x, previous.x) < 110 &&
          Math.max(point.x, previous.x) > -110 &&
          Math.min(point.y, previous.y) < 110 &&
          Math.max(point.y, previous.y) > -110;
        if (near) model.disturb(previous, point, (point.time - previous.time) / 1000);
        if (!frame && model.energy() > 0.002) {
          lastTime = 0;
          host!.dataset.active = 'true';
          frame = requestAnimationFrame(tick);
        }
      }
      previous = point;
    }
    function visibility() {
      if (document.hidden) stop();
      else measure();
    }
    canvas.width = 0;
    measure();
    const observer = new IntersectionObserver(
      ([entry]) => {
        visible = entry?.isIntersecting ?? false;
        if (visible) measure();
        else stop();
      },
      { threshold: 0.1 },
    );
    observer.observe(host);
    const resize = new ResizeObserver(measure);
    resize.observe(host);
    window.addEventListener('pointermove', pointer, { passive: true });
    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure, { passive: true });
    document.addEventListener('visibilitychange', visibility);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      resize.disconnect();
      window.removeEventListener('pointermove', pointer);
      window.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
      document.removeEventListener('visibilitychange', visibility);
      delete host.dataset.liquid;
      delete host.dataset.active;
      delete host.dataset.droplets;
      delete host.dataset.emitted;
      delete host.dataset.emittedMass;
    };
  }, [allowed]);

  return (
    <span ref={hostRef} className="homecmp__vs" aria-hidden="true">
      <canvas ref={canvasRef} className="homecmp__liquid" width={0} height={0} />
      <span className="homecmp__vs-label">VS</span>
    </span>
  );
}
