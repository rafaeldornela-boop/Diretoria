import React from 'react';

interface CharacterPortraitProps {
  id: string;
  name: string;
  role?: 'player' | 'coach' | 'staff' | 'owner';
  primaryColor?: string;
  secondaryColor?: string;
  size?: number;
  age?: number;
}

const SKIN_PALETTE = [
  { base: '#F4C9AA', shadow: '#D8A382' },
  { base: '#E4AC84', shadow: '#C3875F' },
  { base: '#CA895C', shadow: '#A3653C' },
  { base: '#A66740', shadow: '#804A2A' },
  { base: '#7B4729', shadow: '#5B311A' },
  { base: '#542F1C', shadow: '#391D0F' },
];

const HAIR_PALETTE = ['#18181B', '#2C1D12', '#4D301D', '#7E5427', '#A88246', '#94A3B8'];

function hashId(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export const CharacterPortrait: React.FC<CharacterPortraitProps> = ({
  id,
  name,
  role = 'player',
  primaryColor = '#10B981',
  secondaryColor = '#F8FAFC',
  size = 56,
  age = 25,
}) => {
  const h = hashId(`${id}_${name}`);
  const skin = SKIN_PALETTE[h % SKIN_PALETTE.length];
  const hairIdx = age > 52 && h % 3 === 0 ? 5 : (h >>> 3) % 5;
  const hair = HAIR_PALETTE[hairIdx];
  const hairStyle = (h >>> 6) % 5; // 0: short, 1: fade, 2: curly, 3: side-part, 4: buzz/receding
  const hasBeard = (role !== 'player' && age > 34 && (h >>> 9) % 2 === 0) || (h >>> 10) % 4 === 0;
  const uid = `p_${h}`;

  const attireMain = role === 'owner' ? '#1E293B' : role === 'staff' ? '#0F172A' : primaryColor;
  const attireAccent = role === 'owner' ? '#10B981' : secondaryColor;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 80 80"
      fill="none"
      aria-label={`Retrato de ${name}`}
      className="shrink-0 rounded-xl border border-white/15 bg-[#0D1520] shadow-md"
    >
      <defs>
        <linearGradient id={`bg_${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={primaryColor} stopOpacity="0.28" />
          <stop offset="100%" stopColor="#09111A" stopOpacity="0.95" />
        </linearGradient>
        <clipPath id={`clip_${uid}`}>
          <rect x="0" y="0" width="80" height="80" rx="12" />
        </clipPath>
      </defs>

      <g clipPath={`url(#clip_${uid})`}>
        <rect x="0" y="0" width="80" height="80" fill={`url(#bg_${uid})`} />

        {/* Subtle stadium light ring */}
        <circle cx="40" cy="30" r="28" fill="#FFFFFF" fillOpacity="0.04" />

        {/* Shoulders / Jersey or Suit */}
        <path
          d="M12 82C13 62 24 55 40 55C56 55 67 62 68 82H12Z"
          fill={attireMain}
        />
        {role === 'player' ? (
          <>
            <path d="M31 56L40 65L49 56" stroke={attireAccent} strokeWidth="3" strokeLinecap="round" />
            <path d="M22 61L26 82" stroke={attireAccent} strokeWidth="2" strokeOpacity="0.45" />
            <path d="M58 61L54 82" stroke={attireAccent} strokeWidth="2" strokeOpacity="0.45" />
          </>
        ) : (
          <>
            {/* Suit lapels + tie */}
            <path d="M33 55L40 70L47 55" fill="#F8FAFC" fillOpacity="0.9" />
            <path d="M38.5 58L40 73L41.5 58Z" fill={attireAccent} />
          </>
        )}

        {/* Neck */}
        <rect x="34" y="45" width="12" height="14" rx="5" fill={skin.shadow} />

        {/* Ears */}
        <ellipse cx="24" cy="35" rx="3.2" ry="5" fill={skin.shadow} />
        <ellipse cx="56" cy="35" rx="3.2" ry="5" fill={skin.shadow} />

        {/* Head */}
        <path
          d="M25 32C25 20.5 31.5 14 40 14C48.5 14 55 20.5 55 32C55 42.5 48.5 50 40 50C31.5 50 25 42.5 25 32Z"
          fill={skin.base}
        />

        {/* Eyes & Eyebrows */}
        <path d="M30 29.5Q33.5 28 36.5 29.5" stroke={hair} strokeWidth="1.6" strokeLinecap="round" />
        <path d="M43.5 29.5Q46.5 28 50 29.5" stroke={hair} strokeWidth="1.6" strokeLinecap="round" />
        <circle cx="33.5" cy="33" r="1.8" fill="#111827" />
        <circle cx="46.5" cy="33" r="1.8" fill="#111827" />
        <circle cx="34" cy="32.4" r="0.5" fill="#FFFFFF" />
        <circle cx="47" cy="32.4" r="0.5" fill="#FFFFFF" />

        {/* Nose & Mouth */}
        <path d="M40 33V38.5L38 39.5" stroke={skin.shadow} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M35.5 43.2Q40 45.2 44.5 43.2" stroke="#7C3F32" strokeWidth="1.6" strokeLinecap="round" />

        {/* Beard */}
        {hasBeard && (
          <path
            d="M26 37C26 45.5 32 51.5 40 51.5C48 51.5 54 45.5 54 37C52 41 47 44 40 44C33 44 28 41 26 37Z"
            fill={hair}
            fillOpacity="0.82"
          />
        )}

        {/* Hairstyles */}
        {hairStyle === 0 && (
          <path
            d="M24 31C23 19 30 11 40 11C50 11 57 19 56 31C54 22 48 19 40 19C32 19 26 22 24 31Z"
            fill={hair}
          />
        )}
        {hairStyle === 1 && (
          <path
            d="M25 29C25 18 31 12 40 12C49 12 55 18 55 29C52 20 46 17 40 17C34 17 28 20 25 29Z"
            fill={hair}
          />
        )}
        {hairStyle === 2 && (
          <path
            d="M23 30C21 20 27 10 40 10C53 10 59 20 57 30C55 23 50 20 45 21C42 18 38 18 35 21C30 20 25 23 23 30Z"
            fill={hair}
          />
        )}
        {hairStyle === 3 && (
          <path
            d="M24 30C24 18 31 11 41 11C50 11 56 17 56 29C52 21 44 18 34 21C29 22 26 25 24 30Z"
            fill={hair}
          />
        )}
        {hairStyle === 4 && (
          <path
            d="M26 26C27 17 33 13 40 13C47 13 53 17 54 26C50 19 45 17 40 17C35 17 30 19 26 26Z"
            fill={hair}
            fillOpacity="0.75"
          />
        )}
      </g>
    </svg>
  );
};

const FLAG_COLORS: Record<string, [string, string, string]> = {
  Brasil: ['#16A34A', '#FACC15', '#1D4ED8'],
  Argentina: ['#38BDF8', '#FFFFFF', '#38BDF8'],
  Uruguai: ['#FFFFFF', '#2563EB', '#FACC15'],
  Colômbia: ['#FACC15', '#1D4ED8', '#DC2626'],
  Chile: ['#2563EB', '#FFFFFF', '#DC2626'],
  Paraguai: ['#DC2626', '#FFFFFF', '#1D4ED8'],
  Equador: ['#FACC15', '#1D4ED8', '#DC2626'],
  Peru: ['#DC2626', '#FFFFFF', '#DC2626'],
  Portugal: ['#16A34A', '#DC2626', '#FACC15'],
  Espanha: ['#DC2626', '#FACC15', '#DC2626'],
  França: ['#1D4ED8', '#FFFFFF', '#DC2626'],
  Inglaterra: ['#FFFFFF', '#DC2626', '#FFFFFF'],
  Alemanha: ['#111827', '#DC2626', '#FACC15'],
  Itália: ['#16A34A', '#FFFFFF', '#DC2626'],
  Holanda: ['#DC2626', '#FFFFFF', '#1D4ED8'],
};

export const CountryFlag: React.FC<{ country: string; size?: number }> = ({
  country,
  size = 18,
}) => {
  const colors = FLAG_COLORS[country] || ['#334155', '#64748B', '#94A3B8'];
  return (
    <svg
      width={size}
      height={Math.round(size * 0.72)}
      viewBox="0 0 24 17"
      className="inline-block shrink-0 rounded-[3px] border border-white/15 align-middle"
      aria-label={country}
    >
      <rect x="0" y="0" width="24" height="5.6" fill={colors[0]} />
      <rect x="0" y="5.6" width="24" height="5.8" fill={colors[1]} />
      <rect x="0" y="11.4" width="24" height="5.6" fill={colors[2]} />
    </svg>
  );
};
