import React from 'react';

interface ClubCrestProps {
  shortName: string;
  primaryColor: string;
  secondaryColor: string;
  size?: number;
}

export const ClubCrest: React.FC<ClubCrestProps> = ({
  shortName,
  primaryColor,
  secondaryColor,
  size = 36,
}) => {
  const uid = `${shortName}_${primaryColor.replace('#', '')}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 44"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <defs>
        <clipPath id={`clip_${uid}`}>
          <path d="M20 2L36 7V21C36 31.5 28.8 39 20 42C11.2 39 4 31.5 4 21V7L20 2Z" />
        </clipPath>
      </defs>
      <path
        d="M20 2L36 7V21C36 31.5 28.8 39 20 42C11.2 39 4 31.5 4 21V7L20 2Z"
        fill={primaryColor}
      />
      <g clipPath={`url(#clip_${uid})`}>
        <rect x="20" y="0" width="20" height="44" fill={secondaryColor} fillOpacity="0.24" />
        <path d="M4 15H36V20H4V15Z" fill={secondaryColor} fillOpacity="0.28" />
      </g>
      <path
        d="M20 2.8L35 7.5V21C35 30.8 28.2 37.9 20 40.9C11.8 37.9 5 30.8 5 21V7.5L20 2.8Z"
        stroke="rgba(255,255,255,0.45)"
        strokeWidth="1.5"
      />
      <text
        x="20"
        y="25"
        textAnchor="middle"
        fill="#FFFFFF"
        fontSize="10.5"
        fontWeight="800"
        fontFamily="Outfit, sans-serif"
        style={{ paintOrder: 'stroke', stroke: '#09111A', strokeWidth: '2.4px' }}
      >
        {shortName.slice(0, 3)}
      </text>
    </svg>
  );
};
