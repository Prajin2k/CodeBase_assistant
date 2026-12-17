import React, { useId } from 'react';

const SIZE_MAP = {
  xs: { icon: 22, fontSize: '0.95rem', taglineSize: '0.65rem', gap: '0.45rem' },
  sm: { icon: 28, fontSize: '1.1rem', taglineSize: '0.72rem', gap: '0.55rem' },
  md: { icon: 34, fontSize: '1.3rem', taglineSize: '0.78rem', gap: '0.65rem' },
  lg: { icon: 48, fontSize: '1.65rem', taglineSize: '0.88rem', gap: '0.85rem' },
  xl: { icon: 64, fontSize: '2.1rem', taglineSize: '1rem', gap: '1rem' },
};

/**
 * Reusable RepoDecode brand mark and wordmark component.
 * Supports:
 * - variant="symbol": minimalist outlined cube with </> and cyan node
 * - variant="compact": cube symbol + RepoDecode wordmark
 * - variant="full": cube symbol + RepoDecode wordmark + "Decode. Understand. Build." tagline
 * - loading: subtle animated cube & pulsing node for loading states
 * - theme: "dark" | "light" | "auto"
 */
const BrandLogo = ({
  variant = 'compact',
  size = 'md',
  theme = 'dark',
  animated = false,
  loading = false,
  label = 'RepoDecode',
  className = '',
}) => {
  const uid = useId().replace(/:/g, '');
  const resolved = typeof size === 'number'
    ? {
        icon: size,
        fontSize: `${Math.max(0.85, size * 0.036)}rem`,
        taglineSize: `${Math.max(0.62, size * 0.017)}rem`,
        gap: `${Math.max(6, Math.round(size * 0.2))}px`,
      }
    : SIZE_MAP[size] || SIZE_MAP.md;

  const isLight = theme === 'light';
  const palette = isLight
    ? {
        strokeStart: '#7c3aed',
        strokeMid: '#4f46e5',
        strokeEnd: '#0891b2',
        codeStart: '#6d28d9',
        codeEnd: '#4338ca',
        nodeFill: '#0891b2',
      }
    : {
        strokeStart: '#9b7bff',
        strokeMid: '#6686f5',
        strokeEnd: '#06b6d4',
        codeStart: '#a594ff',
        codeEnd: '#7da2fc',
        nodeFill: '#06d6e6',
      };

  const isSymbolOnly = variant === 'symbol';
  const isFull = variant === 'full';

  const rootClasses = [
    'rd-brand',
    `rd-brand--${theme}`,
    animated ? 'rd-brand--animated' : '',
    loading ? 'rd-brand--loading' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span
      className={rootClasses}
      style={{ gap: resolved.gap }}
      role={isSymbolOnly ? 'img' : undefined}
      aria-label={isSymbolOnly ? label : undefined}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 64 64"
        width={resolved.icon}
        height={resolved.icon}
        fill="none"
        className="rd-brand__svg"
        aria-hidden={!isSymbolOnly}
        focusable="false"
      >
        <defs>
          <linearGradient id={`${uid}-stroke`} x1="10" y1="8" x2="54" y2="56" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={palette.strokeStart} />
            <stop offset="48%" stopColor={palette.strokeMid} />
            <stop offset="100%" stopColor={palette.strokeEnd} />
          </linearGradient>
          <linearGradient id={`${uid}-code`} x1="20" y1="14" x2="44" y2="26" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={palette.codeStart} />
            <stop offset="100%" stopColor={palette.codeEnd} />
          </linearGradient>
        </defs>

        <g className="rd-cube">
          {/* Minimalist Isometric Outlined Cube with Transparent Faces */}
          <path
            className="rd-cube__outline"
            d="M32 8L53 20.1V44.3L32 56.4L11 44.3V20.1L32 8Z"
            stroke={`url(#${uid}-stroke)`}
            strokeWidth="3.2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <path
            className="rd-cube__inner"
            d="M11 20.1L32 32.2L53 20.1M32 32.2V56.4"
            stroke={`url(#${uid}-stroke)`}
            strokeWidth="3"
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {/* </> Code Symbol on Top Face */}
          <g className="rd-code-symbol">
            <path
              d="M25.8 16.5L21 20.1L25.8 23.7"
              stroke={`url(#${uid}-code)`}
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M33.8 15.2L30.2 25"
              stroke={`url(#${uid}-code)`}
              strokeWidth="2.8"
              strokeLinecap="round"
            />
            <path
              d="M38.2 16.5L43 20.1L38.2 23.7"
              stroke={`url(#${uid}-code)`}
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>

          {/* Central Cyan Connection Node */}
          <circle
            className="rd-node"
            cx="32"
            cy="32.2"
            r="3.2"
            fill={palette.nodeFill}
          />
        </g>
      </svg>

      {!isSymbolOnly && (
        <span className="rd-brand__text">
          <span className="rd-brand__wordmark" style={{ fontSize: resolved.fontSize }}>
            RepoDecode
          </span>
          {isFull && (
            <span className="rd-brand__tagline" style={{ fontSize: resolved.taglineSize }}>
              Decode. Understand. Build.
            </span>
          )}
        </span>
      )}
    </span>
  );
};

export default BrandLogo;
