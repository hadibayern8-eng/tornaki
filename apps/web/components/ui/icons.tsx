/** Small decorative icons. Always aria-hidden: meaning is carried by adjacent text. */
const base = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

export const Check = () => (
  <svg {...base}>
    <path d="M5 12.5l4.2 4.2L19 7" />
  </svg>
);

/** Points to the inline end; CSS mirrors it in right-to-left layouts (`.flip-rtl`). */
export const ArrowEnd = () => (
  <svg {...base} className="flip-rtl">
    <path d="M4 12h15M13 6l6 6-6 6" />
  </svg>
);

export const ChevronEnd = () => (
  <svg {...base} className="flip-rtl">
    <path d="M9 5l7 7-7 7" />
  </svg>
);

export const Star = () => (
  <svg {...base} fill="currentColor" stroke="none">
    <path d="M12 3.2l2.6 5.5 6 .7-4.4 4.1 1.2 5.9L12 16.5l-5.4 2.9 1.2-5.9-4.4-4.1 6-.7z" />
  </svg>
);

export const Store = () => (
  <svg {...base}>
    <path d="M4 9l1.5-5h13L20 9M4 9h16v11H4zM9 20v-6h6v6" />
  </svg>
);

export const Shield = () => (
  <svg {...base}>
    <path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z" />
    <path d="M8.5 12l2.5 2.5 4.5-5" />
  </svg>
);

export const People = () => (
  <svg {...base}>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M16 4.8a3.5 3.5 0 010 6.4M18.5 14.8c1.7.8 2.8 2.6 3 5.2" />
  </svg>
);

export const Receipt = () => (
  <svg {...base}>
    <path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3" />
  </svg>
);

export const Gift = () => (
  <svg {...base}>
    <path d="M4 10h16v10H4zM3 7h18v3H3zM12 7v13M12 7c-1.5-3-5-3.5-5-1s3 1 5 1c2 0 5 1.5 5-1s-3.5-2-5 1" />
  </svg>
);

export const Pin = () => (
  <svg {...base}>
    <path d="M12 21s7-6.1 7-11.5a7 7 0 10-14 0C5 14.9 12 21 12 21z" />
    <circle cx="12" cy="9.5" r="2.5" />
  </svg>
);

export const StampIcon = () => (
  <svg {...base}>
    <path d="M9 13V9.5a3 3 0 116 0V13M5 13h14v4H5zM7 20h10" />
  </svg>
);

export const Language = () => (
  <svg {...base}>
    <path d="M4 5h9M8.5 3v2M6 5c.8 3.6 3.2 6.4 6 7.8M11 5c-.8 3.8-3.4 7-7 8.5M13 21l4-9 4 9M14.5 17.5h5" />
  </svg>
);

/** A decorative, deliberately non-functional QR pattern for illustrative previews only. */
export function IllustrativeQr() {
  const cells: [number, number][] = [];
  let seed = 7;
  for (let y = 0; y < 21; y += 1) {
    for (let x = 0; x < 21; x += 1) {
      const finder = (x < 7 && y < 7) || (x > 13 && y < 7) || (x < 7 && y > 13);
      seed = (seed * 9301 + 49297) % 233280;
      if (!finder && seed / 233280 > 0.55) cells.push([x, y]);
    }
  }
  const finder = (x: number, y: number) => (
    <g key={`${x}-${y}`}>
      <rect x={x} y={y} width="7" height="7" fill="var(--color-qr-module)" />
      <rect x={x + 1} y={y + 1} width="5" height="5" fill="var(--color-qr-background)" />
      <rect x={x + 2} y={y + 2} width="3" height="3" fill="var(--color-qr-module)" />
    </g>
  );
  return (
    <svg viewBox="0 0 21 21" shapeRendering="crispEdges" aria-hidden="true">
      {cells.map(([x, y]) => (
        <rect key={`${x}:${y}`} x={x} y={y} width="1" height="1" fill="var(--color-qr-module)" />
      ))}
      {finder(0, 0)}
      {finder(14, 0)}
      {finder(0, 14)}
    </svg>
  );
}
