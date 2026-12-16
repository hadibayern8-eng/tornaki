import type { CSSProperties, ReactNode } from 'react';
import { BrandLogo } from '../ui/brand';
import { Gift, Star } from '../ui/icons';

/**
 * Tactile brand motifs for the landing page (docs/landing/design.md): the round "t." stamp, a
 * stamp row, the perforated reward ticket and the scalloped stamp card. Decorative only: every
 * instance is aria-hidden, and the meaning is carried by the surrounding localized text. All
 * wording is passed in from the locale catalogs; only the brand mark is fixed.
 */

/** Round brand stamp: "TORNAKI · LOYALTY" around a "t.". `id` must be unique on the page. */
export function RoundStamp({ id, postmark = false }: { id: string; postmark?: boolean }) {
  return (
    <svg
      className={`round-stamp${postmark ? ' with-postmark' : ''}`}
      viewBox={postmark ? '0 0 168 100' : '0 0 100 100'}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <path id={id} d="M50 50m-34 0a34 34 0 1 1 68 0a34 34 0 1 1-68 0" />
      </defs>
      <circle cx="50" cy="50" r="46" fill="none" stroke="currentColor" strokeWidth="2.5" />
      <circle cx="50" cy="50" r="25" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <text className="ring" fill="currentColor">
        <textPath href={`#${id}`} startOffset="0" textLength="210" lengthAdjust="spacing">
          TORNAKI · LOYALTY ·
        </textPath>
      </text>
      <text className="mark" x="50" y="60" textAnchor="middle" fill="currentColor">
        t.
      </text>
      {postmark ? (
        <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          {[30, 42, 54, 66].map((y) => (
            <path key={y} d={`M98 ${y}c8-7 14 7 22 0s14 7 22 0 14 7 22 0`} />
          ))}
        </g>
      ) : null}
    </svg>
  );
}

/** A row of stamps: `earned` filled Brand with a star, the rest empty Control outlines. */
export function StampRow({
  earned,
  total,
  pressLast = false,
}: {
  earned: number;
  total: number;
  pressLast?: boolean;
}) {
  return (
    <span className="stamp-row" aria-hidden="true">
      {Array.from({ length: total }, (_, index) => (
        <span
          key={index}
          className={`stamp${index < earned ? ' earned' : ''}${pressLast && index === earned - 1 ? ' last' : ''}`}
        >
          {index < earned ? <Star /> : null}
        </span>
      ))}
    </span>
  );
}

/** Apricot reward pill: gift and reward name, Ink on Apricot (colors.md). */
export function RewardPill({ children, trailing }: { children: ReactNode; trailing?: ReactNode }) {
  return (
    <span className="reward-pill">
      <Gift />
      <span className="reward-pill-text">{children}</span>
      {trailing}
    </span>
  );
}

/** Perforated reward ticket: stamp stub, dashed tear line, label and reward pill. */
export function RewardTicket({
  id,
  label,
  reward,
  className = '',
}: {
  id: string;
  label: string;
  reward: string;
  className?: string;
}) {
  return (
    <div className={`reward-ticket ${className}`} aria-hidden="true">
      <div className="ticket-paper">
        <div className="ticket-stub">
          <RoundStamp id={id} />
        </div>
        <div className="ticket-main">
          <span className="ticket-label">{label}</span>
          <RewardPill>
            <strong>{reward}</strong>
          </RewardPill>
        </div>
      </div>
    </div>
  );
}

/** Scalloped paper stamp card with a plum card behind it, as in the earn-stamps reference. */
export function StampCard({
  id,
  title,
  example,
  earned,
  total,
}: {
  id: string;
  title: string;
  example: string;
  earned: number;
  total: number;
}) {
  return (
    <div className="stamp-card-art" aria-hidden="true">
      {/* Plain: the paper covers most of this card, and the logo is never shown partly hidden. */}
      <span className="stamp-card-back" />
      <div className="stamp-card-paper">
        <div className="stamp-card-inner">
          <div className="stamp-card-head">
            <BrandLogo lockup="wordmark" treatment="primary" alt="" className="mini-logo" />
            <span className="stamp-card-title">{title}</span>
          </div>
          <RoundStamp id={id} />
          <StampRow earned={earned} total={total} />
          <span className="stamp-card-tape">
            <Gift />
            <span>{example}</span>
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * A crop of the QR-free hero photograph used as a small thumbnail (no text in the crop). The
 * position values select a region of hero-editorial-mobile.webp (720 × 540).
 */
const CROPS = {
  pastry: { backgroundSize: '514% auto', backgroundPosition: '1.7% 27.5%' },
  cup: { backgroundSize: '514% auto', backgroundPosition: '1.7% 63.7%' },
} satisfies Record<string, CSSProperties>;

export function PhotoCrop({ crop, className = '' }: { crop: keyof typeof CROPS; className?: string }) {
  return <span className={`photo-crop ${className}`} style={CROPS[crop]} aria-hidden="true" />;
}
