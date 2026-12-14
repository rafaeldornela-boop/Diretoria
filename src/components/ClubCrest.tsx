import React from 'react';

interface ClubCrestProps {
  shortName: string;
  primaryColor: string;
  secondaryColor: string;
  size?: number;
}

function hashCrest(str: string): number {
  let h = 5381;
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  }
  return h;
}

const SHIELD_PATHS = [
  // Classic heraldic shield
  'M20 2L36 7V21C36 31.5 28.8 39 20 42C11.2 39 4 31.5 4 21V7L20 2Z',
  // Modern pointed crest
  'M20 2L35 6L33 24C32 32.5 26.5 38.5 20 42C13.5 38.5 8 32.5 7 24L5 6L20 2Z',
  // Rounded European badge
  'M6 6C11 3.5 29 3.5 34 6V22C34 32 27.5 38.8 20 42C12.5 38.8 6 32 6 22V6Z',
  // Crowned pentagon
  'M20 2L36 10L32 31L20 42L8 31L4 10L20 2Z',
];

export const ClubCrest: React.FC<ClubCrestProps> = ({
  shortName,
  primaryColor,
  secondaryColor,
  size = 36,
}) => {
  const seed = hashCrest(`${shortName}_${primaryColor}_${secondaryColor}`);
  const shapeIdx = seed % SHIELD_PATHS.length;
  const patternIdx = (seed >>> 3) % 5;
  const uid = `${shortName.replace(/[^a-zA-Z0-9]/g, '')}_${seed}`;
  const pathD = SHIELD_PATHS[shapeIdx];

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 44"
      fill="none"
      aria-hidden="true"
      className="shrink-0 drop-shadow-sm"
    >
      <defs>
        <clipPath id={`clip_${uid}`}>
          <path d={pathD} />
        </clipPath>
        <linearGradient id={`gloss_${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.22" />
          <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.02" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.22" />
        </linearGradient>
      </defs>

      <path d={pathD} fill={primaryColor} />

      <g clipPath={`url(#clip_${uid})`}>
        {patternIdx === 0 && (
          <>
            <rect x="10" y="0" width="5" height="44" fill={secondaryColor} fillOpacity="0.88" />
            <rect x="25" y="0" width="5" height="44" fill={secondaryColor} fillOpacity="0.88" />
          </>
        )}
        {patternIdx === 1 && (
          <path d="M-2 36L36 -2L44 6L6 44Z" fill={secondaryColor} fillOpacity="0.85" />
        )}
        {patternIdx === 2 && (
          <rect x="20" y="0" width="20" height="44" fill={secondaryColor} fillOpacity="0.88" />
        )}
        {patternIdx === 3 && (
          <>
            <rect x="0" y="13" width="40" height="6" fill={secondaryColor} fillOpacity="0.9" />
            <rect x="0" y="25" width="40" height="5" fill={secondaryColor} fillOpacity="0.55" />
          </>
        )}
        {patternIdx === 4 && (
          <>
            <rect x="17" y="0" width="6" height="44" fill={secondaryColor} fillOpacity="0.82" />
            <rect x="0" y="18" width="40" height="6" fill={secondaryColor} fillOpacity="0.82" />
          </>
        )}
        <path d={pathD} fill={`url(#gloss_${uid})`} />
      </g>

      <path
        d={pathD}
        stroke="rgba(255,255,255,0.55)"
        strokeWidth="1.4"
      />

      <rect
        x="7"
        y="15.5"
        width="26"
        height="13"
        rx="3"
        fill="#09111A"
        fillOpacity="0.72"
      />
      <text
        x="20"
        y="25.2"
        textAnchor="middle"
        fill="#FFFFFF"
        fontSize="9.5"
        fontWeight="800"
        fontFamily="Outfit, sans-serif"
        letterSpacing="0.4"
      >
        {shortName.slice(0, 3)}
      </text>
    </svg>
  );
};
