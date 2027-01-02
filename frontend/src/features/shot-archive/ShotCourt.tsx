import type { ShotResponse } from '@nba-performance-explorer/contracts';
import { useState, type PointerEvent, type Ref } from 'react';

import { BasketballCourt } from '../../charts/BasketballCourt';
import {
  COURT,
  hasShortArc,
  zoneAreas,
  type CourtProjection,
  type SourceZone,
} from '../../charts/court';
import { EFFICIENCY_FULL_SCALE } from './shot-scales';
import { feetFromSvg, regionFromCorners, type CourtRegion } from './shot-region';

export type ShotView = 'dots' | 'density' | 'efficiency' | 'zones';
type Group = ShotResponse['groups'][number];

// The studio crops at half court. Recorded attempts beyond it (long heaves) are never moved or
// dropped: they stay in every table and are counted at the far edge of the court.
const CROP = COURT.halfCourt;
const MADE = '#f4f3f1';
const MISS = '#ef4444';
const HEAT = '251,191,36';

// Label anchors (court units) for the source zones, used only to place text in the zone view.
const ZONE_LABEL: Partial<Record<SourceZone, [number, number]>> = {
  'Restricted Area': [0, 18],
  'In The Paint (Non-RA)': [0, 96],
  'Mid-Range': [-150, 120],
  'Left Corner 3': [-235, 30],
  'Right Corner 3': [235, 30],
  'Above the Break 3': [0, 300],
};

const ratio = (n: number | null) => (n === null ? '—' : `${(n * 100).toFixed(0)}%`);

const cross = (x: number, y: number, r: number) =>
  `M${x - r} ${y - r}L${x + r} ${y + r}M${x - r} ${y + r}L${x + r} ${y - r}`;
export const periodLabel = (p: number) =>
  p <= 4 ? `Q${p}` : p === 5 ? 'OT' : `${p - 4}OT`;
const markTitle = (m: ShotMark) =>
  `${m.made ? 'Made' : 'Missed'} ${m.three ? '3' : '2'}, ${m.feet} ft, ${periodLabel(m.period)} ${m.clock}, ${m.matchup}, ${m.date}`;

/** One drawn attempt, unpacked from the group's compact marks. */
export interface ShotMark {
  id: string;
  gameId: string;
  date: string;
  matchup: string;
  x: number;
  y: number;
  made: boolean;
  three: boolean;
  period: number;
  clock: string;
  feet: number;
}
export function marksOf(group: Group): ShotMark[] {
  if (!group.marks) return [];
  const { games, shots } = group.marks;
  return shots.map(([g, event, x, y, made, three, period, clock]) => {
    const game = games[g]!;
    return {
      id: `${game.id}:${event}`,
      gameId: game.id,
      date: game.date,
      matchup: `${game.away} at ${game.home}`,
      x,
      y,
      made: made === 1,
      three: three === 1,
      period,
      clock: `${Math.floor(clock / 60)}:${String(clock % 60).padStart(2, '0')}`,
      feet: Math.floor(Math.hypot(x, y) / 10),
    };
  });
}

export function ShotCourt({
  view: asked,
  marks,
  group,
  maxDensity,
  activeShot,
  onActiveShot,
  svgRef,
  title,
  selectedZone = null,
  onZone,
  region = null,
  selecting = false,
  onRegion,
}: {
  view: ShotView;
  /** Every filtered attempt with a measured spot. */
  marks: readonly ShotMark[];
  group: Group;
  /** Shared across every panel so equal shading means equal counts. */
  maxDensity: number;
  activeShot: string | null;
  onActiveShot: (id: string | null) => void;
  svgRef: Ref<SVGSVGElement>;
  title: string;
  /** The zone filter in force, outlined on the zone view. */
  selectedZone?: string | null;
  /** Pointer shortcut for the zone filter; the page offers the same choice as buttons. */
  onZone?: (zone: string) => void;
  /** The court region filter in force (feet), outlined on every view. */
  region?: CourtRegion | null;
  /** While true a drag on the court draws a new region; the page offers numeric bounds too. */
  selecting?: boolean;
  onRegion?: (region: CourtRegion) => void;
}) {
  // Too many attempts to draw one by one: the density view says the same thing legibly.
  const view = asked === 'dots' && !group.marks ? 'density' : asked;
  const zoneTotal = group.zones.reduce((sum, zone) => sum + zone.attempts, 0);
  return (
    <BasketballCourt
      side="bottom"
      depth={CROP}
      svgRef={svgRef}
      aria-hidden="true"
      className="shotcourt"
      shortArc={hasShortArc(group.season)}
      data-view={view}
      data-title={title}
    >
      {(projection) => {
        const P = projection.point;
        const box = (r: CourtRegion) => {
          const [x, y] = P(r.x1 * 10, r.y2 * 10);
          return { x, y, width: (r.x2 - r.x1) * 10, height: (r.y2 - r.y1) * 10 };
        };
        return (
          <>
            {layer(projection)}
            {view !== 'zones' && group.rim.attempts ? rimCount(projection) : null}
            {region ? (
              <rect
                {...box(region)}
                className="shotcourt__region"
                data-region={`${region.x1},${region.y1},${region.x2},${region.y2}`}
                fill="none"
                stroke="#f87171"
                strokeWidth={2.5}
                strokeDasharray="10 6"
              />
            ) : null}
            {selecting && onRegion ? (
              <RegionPicker projection={projection} onRegion={onRegion} />
            ) : null}
          </>
        );
      }}
    </BasketballCourt>
  );
  /** Attempts at the basket whose exact spot was never recorded, as one number at the rim. */
  function rimCount(projection: CourtProjection) {
    const [x, y] = projection.point(0, 0);
    const { attempts, makes } = group.rim;
    const count = `${makes}/${attempts}`;
    return (
      <g className="shotcourt__rim" data-rim-attempts={attempts}>
        <title>
          {attempts} layups, dunks and tips at the basket, {makes} made. NBA.com did not
          record their exact spot.
        </title>
        <circle
          cx={x}
          cy={y}
          r={Math.max(25, count.length * 4.6 + 6)}
          fill="rgba(10,10,11,0.88)"
          stroke="#fbbf24"
          strokeWidth={2}
        />
        <text
          x={x}
          y={y - 1}
          textAnchor="middle"
          fill="#f4f3f1"
          fontSize={15}
          fontWeight={700}
        >
          {count}
        </text>
        <text
          x={x}
          y={y + 13}
          textAnchor="middle"
          fill="rgba(244,243,241,0.75)"
          fontSize={10}
        >
          at rim
        </text>
      </g>
    );
  }
  function layer(projection: CourtProjection) {
    const P = projection.point;
    if (view === 'density') {
      return (
        <g className="shotcourt__density">
          {group.cells.map((cell) => {
            const [x, yTop] = P(cell.x * 10, cell.y * 10 + 50);
            const opacity = 0.12 + (0.78 * cell.attempts) / Math.max(1, maxDensity);
            return (
              <rect
                key={`${cell.x}:${cell.y}`}
                data-cell={`${cell.x}:${cell.y}`}
                data-attempts={cell.attempts}
                x={x}
                y={yTop}
                width={50}
                height={50}
                fill={`rgba(${HEAT},${opacity.toFixed(3)})`}
              >
                <title>
                  {cell.x} to {cell.x + 5} ft across, {cell.y} to {cell.y + 5} ft out:{' '}
                  {cell.attempts} attempts, {cell.makes} makes
                </title>
              </rect>
            );
          })}
        </g>
      );
    }
    if (view === 'efficiency') {
      // Only cells that meet the minimum-attempts rule are coloured, by points per attempt
      // relative to the panel's own (red above, blue below, full strength at 0.6 points).
      // Points per attempt, not FG%, so threes and twos are measured on one scale. Thinner
      // cells keep a faint dashed outline: located attempts are never hidden.
      const base = group.pointsPerAttempt;
      return (
        <g className="shotcourt__efficiency">
          {group.cells.map((cell) => {
            const [x, yTop] = P(cell.x * 10, cell.y * 10 + 50);
            const key = `${cell.x}:${cell.y}`;
            const where = `${cell.x} to ${cell.x + 5} ft across, ${cell.y} to ${cell.y + 5} ft out`;
            if (cell.pointsPerAttempt === null || base === null)
              return (
                <rect
                  key={key}
                  data-cell={key}
                  data-qualified="false"
                  x={x + 4}
                  y={yTop + 4}
                  width={42}
                  height={42}
                  fill="none"
                  stroke="rgba(244,243,241,0.22)"
                  strokeDasharray="4 4"
                >
                  <title>
                    {where}: {cell.attempts} attempts, too few for a rate
                  </title>
                </rect>
              );
            const diff = cell.pointsPerAttempt - base;
            const strength = Math.min(1, Math.abs(diff) / EFFICIENCY_FULL_SCALE);
            return (
              <rect
                key={key}
                data-cell={key}
                data-qualified="true"
                data-ppa={cell.pointsPerAttempt}
                x={x}
                y={yTop}
                width={50}
                height={50}
                fill={
                  diff >= 0
                    ? `rgba(239,68,68,${(0.18 + 0.72 * strength).toFixed(3)})`
                    : `rgba(59,130,246,${(0.18 + 0.72 * strength).toFixed(3)})`
                }
                stroke="rgba(10,10,11,0.9)"
                strokeWidth={1.5}
              >
                <title>
                  {where}: {cell.makes}/{cell.attempts},{' '}
                  {cell.pointsPerAttempt.toFixed(2)} points per attempt vs panel{' '}
                  {base.toFixed(2)}
                </title>
              </rect>
            );
          })}
        </g>
      );
    }
    if (view === 'zones') {
      const areas = zoneAreas(projection, hasShortArc(group.season));
      return (
        <g className="shotcourt__zones">
          {group.zones.map((zone) => {
            const d = areas[zone.zone as SourceZone];
            if (!d) return null;
            const share = zoneTotal ? zone.attempts / zoneTotal : 0;
            return (
              <path
                key={zone.zone}
                d={d}
                data-zone={zone.zone}
                data-attempts={zone.attempts}
                fill={`rgba(${HEAT},${(0.06 + share * 0.7).toFixed(3)})`}
                fillRule="evenodd"
                stroke={
                  selectedZone === zone.zone ? 'var(--red-hi)' : 'rgba(10,10,11,0.85)'
                }
                strokeWidth={selectedZone === zone.zone ? 3 : 1.5}
                className={onZone ? 'shotcourt__zone' : undefined}
                onClick={onZone ? () => onZone(zone.zone) : undefined}
              >
                <title>
                  {zone.zone}: {zone.attempts} attempts, {zone.makes} makes
                </title>
              </path>
            );
          })}
          {group.zones.map((zone) => {
            const anchor = ZONE_LABEL[zone.zone as SourceZone];
            if (!anchor) return null;
            const [x, y] = P(anchor[0], anchor[1]);
            return (
              <g key={`label-${zone.zone}`} className="shotcourt__zlabel">
                <text
                  x={x}
                  y={y}
                  textAnchor="middle"
                  fill="#f4f3f1"
                  fontSize={17}
                  fontWeight={700}
                >
                  {zone.attempts ? ratio(zone.fgPercentage) : '—'}
                </text>
                <text
                  x={x}
                  y={y + 15}
                  textAnchor="middle"
                  fill="rgba(244,243,241,0.7)"
                  fontSize={11}
                >
                  {zone.attempts} att
                </text>
              </g>
            );
          })}
        </g>
      );
    }
    const drawn = marks.filter((shot) => shot.y <= CROP);
    const beyond = marks.length - drawn.length;
    // A whole season's dots shrink so they stay readable as a pattern.
    const size = drawn.length > 900 ? 3 : drawn.length > 350 ? 4 : 5.5;
    return (
      <g className="shotcourt__marks">
        {beyond > 0 ? (
          <text
            x={projection.width / 2}
            y={16}
            textAnchor="middle"
            fill="rgba(244,243,241,0.75)"
            fontSize={12}
            className="shotcourt__edge"
          >
            +{beyond} beyond half court (counted, not drawn)
          </text>
        ) : null}
        {drawn.map((shot, index) => {
          const [x, y] = P(shot.x, shot.y);
          const on = activeShot === shot.id;
          const common = {
            'data-shot': shot.id,
            'data-result': shot.made ? 'made' : 'missed',
            'data-raw-x': shot.x,
            'data-raw-y': shot.y,
            className: `shot-mark ${on ? 'is-on' : ''}`,
            style: { ['--i' as string]: Math.min(index, 60) },
            onPointerEnter: () => onActiveShot(shot.id),
            onClick: () => onActiveShot(shot.id),
          };
          return shot.made ? (
            <circle
              key={shot.id}
              {...common}
              cx={x}
              cy={y}
              r={on ? 8 : size}
              fill={MADE}
              stroke="#0a0a0b"
              strokeWidth={size > 4 ? 1.5 : 0.8}
            >
              <title>{markTitle(shot)}</title>
            </circle>
          ) : (
            <path
              key={shot.id}
              {...common}
              d={cross(x, y, on ? 6 : size * 0.9)}
              stroke={MISS}
              strokeWidth={on ? 3.4 : size > 4 ? 2.4 : 1.5}
              strokeLinecap="round"
            >
              <title>{markTitle(shot)}</title>
            </path>
          );
        })}
      </g>
    );
  }
}

// A pointer move should update only the rubber band, not every shot on the court.
function RegionPicker({
  projection,
  onRegion,
}: {
  projection: CourtProjection;
  onRegion: (region: CourtRegion) => void;
}) {
  const [draft, setDraft] = useState<{
    a: { x: number; y: number };
    b: { x: number; y: number };
  } | null>(null);
  const toFeet = (e: PointerEvent<SVGRectElement>) => {
    const matrix = e.currentTarget.ownerSVGElement?.getScreenCTM();
    if (!matrix) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
    return feetFromSvg(p.x, p.y, CROP);
  };
  const P = projection.point;
  const box = (r: CourtRegion) => {
    const [x, y] = P(r.x1 * 10, r.y2 * 10);
    return { x, y, width: (r.x2 - r.x1) * 10, height: (r.y2 - r.y1) * 10 };
  };
  const preview = draft ? regionFromCorners(draft.a, draft.b) : null;
  return (
    <>
      {' '}
      {preview ? (
        <rect
          {...box(preview)}
          className="shotcourt__draft"
          fill="rgba(248,113,113,0.12)"
          stroke="#f87171"
          strokeWidth={2}
        />
      ) : null}
      <rect
        className="shotcourt__picker"
        width={projection.width}
        height={projection.height}
        fill="transparent"
        onPointerDown={(e) => {
          const at = toFeet(e);
          if (!at) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDraft({ a: at, b: at });
        }}
        onPointerMove={(e) => {
          if (!draft) return;
          const at = toFeet(e);
          if (at) setDraft({ a: draft.a, b: at });
        }}
        onPointerUp={(e) => {
          const at = toFeet(e);
          const next = draft && at ? regionFromCorners(draft.a, at) : null;
          setDraft(null);
          if (next) onRegion(next);
        }}
        onPointerCancel={() => setDraft(null)}
        onLostPointerCapture={() => setDraft(null)}
      />
    </>
  );
}
