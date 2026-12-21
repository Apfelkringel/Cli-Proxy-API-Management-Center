import { useId } from 'react';
import type { Forecast } from './limitModel';
import styles from './OverviewPage.module.scss';

const CENTER = 100;
const RADIUS = 67;
const BITE_RADII = [47, 67, 87];
const MAX_BITE = 11;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

const pointAt = (share: number, radius: number) => {
  const angle = share * 2 * Math.PI - Math.PI / 2;
  return { cx: CENTER + radius * Math.cos(angle), cy: CENTER + radius * Math.sin(angle) };
};

interface AppleRingProps {
  /** 0..100, or null while unknown */
  remaining: number | null;
  tone: Forecast['kind'];
  label: string;
  caption: string;
}

/** An apple ring that is eaten away clockwise as the limit is used. */
export function AppleRing({ remaining, tone, label, caption }: AppleRingProps) {
  const maskId = useId();
  const share = (remaining ?? 0) / 100;
  const arc = share * CIRCUMFERENCE;
  // Small bites near full and near empty, so the bite never fakes a bigger change.
  const bite = Math.min(MAX_BITE, (CIRCUMFERENCE - arc) / 2, arc / 3);

  return (
    <div className={`${styles.ring} ${styles[`tone-${tone}`]}`} role="img" aria-label={label}>
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <mask id={maskId}>
          <circle
            className={styles.ringArc}
            cx={CENTER}
            cy={CENTER}
            r={RADIUS}
            fill="none"
            stroke="#fff"
            strokeWidth={56}
            strokeDasharray={`${arc} ${CIRCUMFERENCE}`}
            transform={`rotate(-90 ${CENTER} ${CENTER})`}
          />
          {bite > 0 &&
            [0, share].flatMap((at) =>
              BITE_RADII.map((radius) => (
                <circle key={`${at}-${radius}`} {...pointAt(at, radius)} r={bite} fill="#000" />
              ))
            )}
        </mask>
        <circle className={styles.ringGhost} cx={CENTER} cy={CENTER} r={89} />
        <circle className={styles.ringGhost} cx={CENTER} cy={CENTER} r={45} />
        {remaining !== null && (
          <g mask={`url(#${maskId})`}>
            <circle className={styles.ringFlesh} cx={CENTER} cy={CENTER} r={RADIUS} />
            <circle className={styles.ringFibre} cx={CENTER} cy={CENTER} r={58} />
            <circle className={styles.ringSkin} cx={CENTER} cy={CENTER} r={88.5} />
          </g>
        )}
      </svg>
      <span className={styles.ringText}>
        <strong>{remaining === null ? '–' : Math.round(remaining)}</strong>
        <span>{caption}</span>
      </span>
    </div>
  );
}
