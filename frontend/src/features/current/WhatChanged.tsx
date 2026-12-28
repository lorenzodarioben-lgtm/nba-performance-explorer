import { AnimatePresence, motion } from 'motion/react';
import { useId, useState } from 'react';
import type {
  CurrentChange,
  CurrentGameResponse,
} from '@nba-performance-explorer/contracts';
import { useMotionAllowed } from '../../motion/MotionPreference';
import { easings } from '../../motion/tokens';
import { TeamLogo } from '../../ui/TeamLogo';
import { changeText, changeTime, localTime, plainReason } from './current-format';

const SOURCE: Record<CurrentChange['source'], string> = {
  'injury-report': 'Injury report',
  lineups: 'NBA starting groups',
  schedule: 'NBA schedule',
};
const FIRST = 8;

/** The one change that matters most, with every change behind a button. */
export function WhatChanged({ data }: { data: CurrentGameResponse }) {
  const allowed = useMotionAllowed();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const lead = data.changes.find((c) => c.id === data.headline);
  if (!data.changes.length) return null;
  const text = lead ? changeText(lead) : null;
  const shown = all ? data.changes : data.changes.slice(0, FIRST);
  return (
    <section
      className={`changed ${lead ? '' : 'changed--quiet'}`}
      aria-label="What changed"
    >
      <div className="changed__bar">
        {/* Announced when it changes; the clock and the score never are. */}
        <div className="changed__lead" aria-live="polite" aria-atomic="true">
          <AnimatePresence mode="popLayout" initial={false}>
            {lead && text ? (
              <motion.p
                key={lead.id}
                initial={allowed ? { opacity: 0, y: 14 } : false}
                animate={{ opacity: 1, y: 0 }}
                exit={allowed ? { opacity: 0, y: -10 } : { opacity: 0 }}
                transition={{ duration: allowed ? 0.32 : 0, ease: easings.arena }}
              >
                {lead.team ? (
                  <TeamLogo team={lead.team} size={28} className="changed__logo" />
                ) : null}
                <span>
                  <b>{text.main}</b>
                  <small>
                    {text.was ? `${text.was} · ` : ''}
                    <time dateTime={changeTime(lead)}>
                      {localTime(changeTime(lead))}
                    </time>
                  </small>
                </span>
              </motion.p>
            ) : (
              <p key="none">
                <span>
                  <small>
                    {data.closed
                      ? 'No major changes were recorded before tip-off'
                      : 'No major changes so far'}
                  </small>
                </span>
              </p>
            )}
          </AnimatePresence>
        </div>
        <button
          type="button"
          className="reset link-button changed__more"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen(!open)}
        >
          {open
            ? 'Hide'
            : `All ${data.changes.length > 1 ? data.changes.length : ''} updates`}
        </button>
      </div>
      <div id={listId} hidden={!open}>
        {open ? (
          <>
            <ol className="changed__list">
              {shown.map((c) => {
                const t = changeText(c);
                const why = plainReason(c.reason);
                return (
                  <li key={c.id}>
                    <time dateTime={changeTime(c)}>{localTime(changeTime(c))}</time>
                    <span className="changed__team">{c.team?.abbreviation ?? ''}</span>
                    <span>
                      <b>{t.main}</b>
                      {t.was ? <> {t.was}</> : null}
                      {why ? <span className="changed__why">{why}</span> : null}
                      <small>
                        {SOURCE[c.source]}
                        {c.kind === 'availability' && c.publishedAt
                          ? `, ${localTime(c.publishedAt)}`
                          : `, seen ${localTime(c.observedAt)}`}
                        {c.late ? '. Read later, while catching up' : ''}
                        {c.afterTip ? '. Published after tip-off' : ''}
                      </small>
                    </span>
                  </li>
                );
              })}
            </ol>
            {data.changes.length > FIRST ? (
              <button
                type="button"
                className="reset link-button"
                onClick={() => setAll(!all)}
              >
                {all ? 'Show fewer' : `Show all ${data.changes.length}`}
              </button>
            ) : null}
          </>
        ) : null}
      </div>
    </section>
  );
}
