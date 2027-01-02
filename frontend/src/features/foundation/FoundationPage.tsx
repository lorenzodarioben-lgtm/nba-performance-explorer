import { motion, useScroll, useTransform } from 'motion/react';
import {
  useEffect,
  useRef,
  type CSSProperties,
  type MouseEvent,
  type RefObject,
} from 'react';
import { Link } from 'react-router';

import { BasketballCourt } from '../../charts/BasketballCourt';
import {
  Reveal,
  Stagger,
  StaggerItem,
  usePointerDepth,
} from '../../motion/choreography';
import { useMotionAllowed } from '../../motion/MotionPreference';
import { easings } from '../../motion/tokens';
import { SECTIONS } from '../../shell/sections';
import { Icon } from '../../ui/Icon';
import { PlayerSearch } from '../player-search/PlayerSearch';
import { getPlayerImage, getPortraitImage } from '../players/playerImages';
import { NextUp } from '../current/NextUp';
import { HomePreviews } from './HomePreviews';
import { LandingMarquee } from './LandingMarquee';
import { LiquidVersus } from './LiquidVersus';
import { NewRooms } from './NewRooms';
import { useHealthQuery } from './useHealthQuery';
import { usePageTitle } from '../../routing/usePageTitle';

// The home photography comes from the one player-image registry, keyed by NBA person id.
const WEMBANYAMA = '1641705';
const LEBRON = '2544';
const HERO = getPlayerImage(WEMBANYAMA)!;

// The public landing: the Arena front door. Every block maps to a real capability and every
// preview reads a genuine, labelled archive; nothing here claims to be live.

// A small service-status line. It reflects whether the application's data API is responding
// (useful during a free-tier cold start) and never exposes internal service identifiers.
function ServiceStatus() {
  const healthQuery = useHealthQuery();

  if (healthQuery.isPending) {
    return (
      <p role="status" aria-live="polite" className="home-status">
        <span aria-hidden="true" className="home-status__ring" />
        Connecting to the data service…
      </p>
    );
  }

  if (healthQuery.isError) {
    return (
      <p role="status" aria-live="polite" className="home-status">
        Data service temporarily unavailable. You can still try a search.
      </p>
    );
  }

  return (
    <p role="status" aria-live="polite" className="home-status is-ok">
      <span aria-hidden="true" className="home-status__dot" />
      Data service available
    </p>
  );
}

function Hero({ headingRef }: { headingRef: RefObject<HTMLHeadingElement | null> }) {
  const allowed = useMotionAllowed();
  const stage = useRef<HTMLElement>(null);
  const depth = usePointerDepth(stage);
  const { scrollYProgress } = useScroll({
    target: stage,
    offset: ['start start', 'end start'],
  });
  const photoX = useTransform(depth.x, [-1, 1], [18, -18]);
  const photoY = useTransform(depth.y, [-1, 1], [12, -12]);
  const lift = useTransform(scrollYProgress, [0, 1], [0, 140]);
  const fade = useTransform(scrollYProgress, [0, 0.8], [1, 0.2]);
  const typeLift = useTransform(scrollYProgress, [0, 1], [0, -60]);

  return (
    <section ref={stage} id="top" className="homehero">
      <div className="homehero__stage">
        <motion.div
          className="homehero__photo"
          style={allowed ? { y: lift, opacity: fade } : {}}
        >
          <motion.img
            src={HERO.src}
            srcSet={HERO.srcSet}
            sizes="(max-width: 760px) 100vw, min(64vw, 1120px)"
            width={HERO.width}
            height={HERO.height}
            alt={HERO.alt}
            fetchPriority="high"
            decoding="async"
            style={{
              objectPosition: HERO.objectPosition,
              ...(allowed ? { x: photoX, y: photoY } : {}),
            }}
            initial={
              allowed ? { clipPath: 'inset(0% 0% 0% 100%)', scale: 1.08 } : false
            }
            animate={{ clipPath: 'inset(0% 0% 0% 0%)', scale: 1 }}
            transition={{ duration: 0.65, ease: easings.arena }}
          />
        </motion.div>
        <span className="homehero__glow" aria-hidden="true" />
        <span className="homehero__shade" aria-hidden="true" />
        <span className="homehero__lines" aria-hidden="true">
          <BasketballCourt side="bottom" depth={300} floor={false} />
        </span>
      </div>

      <motion.div
        className="wrap homehero__content"
        style={allowed ? { y: typeLift } : {}}
      >
        <motion.p
          className="t-eyebrow is-red"
          initial={allowed ? { opacity: 0, y: 10 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: easings.arena }}
        >
          NBA.com archive since 1983–84 · current scoreboard · specialist studies
        </motion.p>
        <h1 ref={headingRef} tabIndex={-1} className="homehero__title">
          <span className="homehero__brand">NBA Performance Explorer</span>{' '}
          {['Read', 'the game.'].map((line, index) => (
            <span key={line} className="kinetic-line homehero__line">
              <motion.span
                className="kinetic-line__inner"
                initial={allowed ? { y: '108%', rotate: 3 } : false}
                animate={{ y: '0%', rotate: 0 }}
                transition={{
                  duration: 0.52,
                  ease: easings.arena,
                  delay: index * 0.065,
                }}
              >
                {line}
              </motion.span>{' '}
            </span>
          ))}
        </h1>

        <Reveal delay={0.12} duration={0.38} variant="fade">
          <p className="homehero__lede">
            Search any NBA player and explore their profile, form, career and shooting.
            Compare careers, study recorded games and seasons, and explore shot charts.
          </p>
        </Reveal>

        <Reveal delay={0.16} duration={0.4} variant="rise" className="homehero__search">
          <PlayerSearch
            tone="dark"
            className="w-full"
            placeholder="Search by player name"
          />
          <ServiceStatus />
        </Reveal>
      </motion.div>

      <a href="#rundown" className="homehero__cue">
        The rundown
        <span aria-hidden="true" />
      </a>
    </section>
  );
}

const capabilities = [
  'Player hubs: profile, form, game research, career, archive records and shooting',
  'Two-player season comparisons',
  'Standings races, playoff brackets and Series Film Room for every season since 1983–84',
  'Scoreboard, box scores, play-by-play and lineups (1996–97+)',
  'Shot charts and play-by-play since 1996–97, and 2023–24 Wikipedia specialist studies',
  'Season archive: eras, record book, champions, awards and drafts',
];

function Rundown() {
  return (
    <section id="rundown" className="rundown wrap" aria-labelledby="rundown-title">
      <div className="rundown__head">
        <Reveal variant="mask">
          <h2 id="rundown-title" className="rundown__title">
            The rundown
          </h2>
        </Reveal>
        <Reveal variant="fade" delay={0.2}>
          <ul className="rundown__caps" aria-label="What you can do">
            {capabilities.map((capability) => (
              <li key={capability}>{capability}</li>
            ))}
          </ul>
        </Reveal>
      </div>
      <Stagger as="ol" className="rundown__list" gap={0.07}>
        {SECTIONS.filter((section) => section.id !== 'predictions').map(
          (section, index) => (
            <StaggerItem as="li" key={section.id} variant="from-left">
              <Link to={section.to} className="rundown__row">
                <span className="rundown__num">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <span className="rundown__name">{section.label}</span>
                <span className="rundown__blurb">{section.blurb}</span>
                <span className="rundown__go" aria-hidden="true">
                  <Icon name="arrowRight" size={20} />
                </span>
              </Link>
            </StaggerItem>
          ),
        )}
      </Stagger>
    </section>
  );
}

function OnTape() {
  return (
    <section className="ontape wrap" aria-labelledby="ontape-title">
      <div className="ontape__head">
        <Reveal variant="mask">
          <h2 id="ontape-title" className="rundown__title">
            On tape now
          </h2>
        </Reveal>
        <Reveal variant="fade" delay={0.15}>
          <p className="ontape__note">
            Three committed archives, read straight from the sources the platform labels
            — alongside the NBA.com league archive and current schedule.
          </p>
        </Reveal>
      </div>
      <HomePreviews />
    </section>
  );
}

/** How one photo sits in its matchup frame. */
interface MatchupCrop {
  playerId: string;
  zoom: number;
  /** The part of the photo kept, then the point it grows from. */
  position: string;
  origin: string;
}
// Two different photographs, cropped so both faces are the same size on the same line, with the
// ball and every hand still in frame.
const MATCHUP: Record<'left' | 'right', MatchupCrop> = {
  left: { playerId: WEMBANYAMA, zoom: 1.1, position: '50% 0%', origin: '83% 31%' },
  right: { playerId: LEBRON, zoom: 1, position: '71% 0%', origin: '100% 40%' },
};

function ComparePhoto({ crop }: { crop: MatchupCrop }) {
  const image = getPortraitImage(crop.playerId);
  if (!image) return null;
  // The frame is 9:10; a wider photo is cropped to it, so the browser needs proportionally more
  // pixels across than the frame's width.
  const across = Math.max(1, image.width / image.height / 0.9) * crop.zoom;
  return (
    <span className="homecmp__frame">
      <img
        src={image.src}
        srcSet={image.srcSet}
        sizes={`(max-width: 860px) ${Math.round(48 * across)}vw, ${Math.round(400 * across)}px`}
        width={image.width}
        height={image.height}
        loading="lazy"
        decoding="async"
        alt={image.alt}
        style={
          {
            objectPosition: crop.position,
            transformOrigin: crop.origin,
            '--zoom': crop.zoom,
          } as CSSProperties
        }
      />
    </span>
  );
}

function CompareSection() {
  return (
    <section className="homecmp" aria-labelledby="homecmp-title">
      <div className="wrap homecmp__inner">
        <Reveal variant="from-left" className="homecmp__photo homecmp__photo--left">
          <ComparePhoto crop={MATCHUP.left} />
        </Reveal>
        <div className="homecmp__copy">
          <LiquidVersus />
          <Reveal variant="mask">
            <h2 id="homecmp-title" className="homecmp__title">
              <span>Put two</span> <span>players</span> <span>side by side</span>
            </h2>
          </Reveal>
          <Reveal variant="fade" delay={0.15}>
            <p className="homecmp__lede">
              Compare two players, explore their numbers and career arcs, then share the
              matchup.
            </p>
            <Link to="/compare" className="btn btn--primary homecmp__cta">
              Compare two players
              <Icon name="arrowRight" size={16} />
            </Link>
          </Reveal>
        </div>
        <Reveal variant="from-right" className="homecmp__photo homecmp__photo--right">
          <ComparePhoto crop={MATCHUP.right} />
        </Reveal>
      </div>
    </section>
  );
}

// The closing call back to the top: an oversized TIP OFF and a bordered button that returns the
// visitor to the hero search field and focuses it.
function ClosingSection() {
  const backToSearch = (event: MouseEvent<HTMLAnchorElement>) => {
    const input = document.querySelector<HTMLInputElement>('#top input');
    if (!input) return;
    event.preventDefault();
    const smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    document
      .getElementById('top')
      ?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' });
    input.focus({ preventScroll: true });
  };
  return (
    <section className="hometip" aria-label="Tip off">
      <Reveal className="wrap hometip__inner">
        <p className="hometip__word" aria-hidden="true">
          Tip
          <br />
          off
        </p>
        <a href="#top" className="hometip__cta" onClick={backToSearch}>
          Search a player
          <span aria-hidden="true">&uarr;</span>
        </a>
      </Reveal>
    </section>
  );
}

export function FoundationPage() {
  usePageTitle();
  // Move focus to the page heading on entry, matching the profile and comparison routes, so
  // keyboard and screen-reader users land on the <h1> after client-side navigation to the
  // landing. Runs on mount only, so it never steals focus during a search.
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <main className="home">
      <Hero headingRef={headingRef} />
      <NextUp />
      <LandingMarquee />
      <Rundown />
      <OnTape />
      <NewRooms />
      <CompareSection />
      <ClosingSection />
    </main>
  );
}
