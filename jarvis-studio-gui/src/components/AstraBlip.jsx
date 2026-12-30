/* AstraBlip.jsx — ASTRA's signature compact (48–52 dp) pink holographic AI companion.
 * Expressive inline SVG + GPU-only CSS animations (zero Lottie/Canvas/WebGL dependencies).
 *
 * Seven distinct states:
 *   idle | listening | thinking | processing | speaking | attention | tapped
 *
 * Passing status="working" automatically maps to "processing" for backward compatibility
 * with existing useBrain / HudApp status values.
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import "./AstraBlip.css";

// Seven canonical states: idle | listening | thinking | processing | speaking | attention | tapped

function normalizeState(raw, attention) {
  if (raw === "working" || raw === "processing") return "processing";
  if (raw === "listening" || raw === "thinking" || raw === "speaking" || raw === "tapped") {
    return raw;
  }
  if (attention || raw === "attention") return "attention";
  return "idle";
}

function Eyes({ state }) {
  switch (state) {
    case "listening":
      return (
        <g className="blip-eyes blip-eyes--listening">
          <ellipse cx="20.5" cy="24.5" rx="3.1" ry="3.6" fill="#E9FBFF" />
          <ellipse cx="31.5" cy="24.5" rx="3.1" ry="3.6" fill="#E9FBFF" />
          <circle cx="21.4" cy="23.4" r="1.05" fill="#FFFFFF" />
          <circle cx="32.4" cy="23.4" r="1.05" fill="#FFFFFF" />
          <path d="M23.5 30.2 Q26 32.1 28.5 30.2" className="blip-mouth" />
        </g>
      );
    case "thinking":
      return (
        <g className="blip-eyes blip-eyes--thinking">
          <ellipse cx="21.8" cy="23.2" rx="2.6" ry="2.8" fill="#CFF7FF" />
          <ellipse cx="32.6" cy="23.2" rx="2.6" ry="2.8" fill="#CFF7FF" />
          <circle cx="22.6" cy="22.3" r="0.85" fill="#FFFFFF" />
          <circle cx="33.4" cy="22.3" r="0.85" fill="#FFFFFF" />
          <path d="M24 30.8 L28 30.1" className="blip-mouth" />
        </g>
      );
    case "processing":
      return (
        <g className="blip-eyes blip-eyes--processing">
          <rect x="17.5" y="23.6" width="6.2" height="2.6" rx="1.3" fill="#8BF3FF" />
          <rect x="28.3" y="23.6" width="6.2" height="2.6" rx="1.3" fill="#FF9ED8" />
          <path d="M23.8 30.5 Q26 31.2 28.2 30.5" className="blip-mouth" />
        </g>
      );
    case "speaking":
      return (
        <g className="blip-eyes blip-eyes--speaking">
          <path
            d="M17.8 25.2 Q20.5 21.8 23.2 25.2"
            fill="none"
            stroke="#FFF0F9"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          <path
            d="M28.8 25.2 Q31.5 21.8 34.2 25.2"
            fill="none"
            stroke="#FFF0F9"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          <ellipse cx="26" cy="30.6" rx="2.8" ry="1.9" className="blip-talk-mouth" />
        </g>
      );
    case "attention":
      return (
        <g className="blip-eyes blip-eyes--attention">
          <ellipse cx="20.4" cy="24.4" rx="3.2" ry="3.7" fill="#FFFFFF" />
          <ellipse cx="31.6" cy="24.4" rx="3.2" ry="3.7" fill="#FFFFFF" />
          <circle cx="20.4" cy="24.4" r="1.3" fill="#00E5FF" opacity="0.65" />
          <circle cx="31.6" cy="24.4" r="1.3" fill="#00E5FF" opacity="0.65" />
          <circle cx="26" cy="30.7" r="1.6" fill="none" stroke="#FFE1F3" strokeWidth="1.5" />
        </g>
      );
    case "tapped":
      return (
        <g className="blip-eyes blip-eyes--tapped">
          <path
            d="M17.4 25.4 L20.5 22.3 L23.6 25.4"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M28.4 25.4 L31.5 22.3 L34.6 25.4"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M22.8 29.4 Q26 33.4 29.2 29.4 Z"
            fill="#FF9ED8"
            stroke="#FFFFFF"
            strokeWidth="0.9"
            strokeLinejoin="round"
          />
        </g>
      );
    default: // idle
      return (
        <g className="blip-eyes blip-eyes--idle">
          <ellipse cx="20.6" cy="24.8" rx="2.7" ry="3.2" fill="#E9FBFF" />
          <ellipse cx="31.4" cy="24.8" rx="2.7" ry="3.2" fill="#E9FBFF" />
          <circle cx="21.5" cy="23.7" r="0.95" fill="#FFFFFF" />
          <circle cx="32.3" cy="23.7" r="0.95" fill="#FFFFFF" />
          <path d="M23.5 30.2 Q26 32 28.5 30.2" className="blip-mouth" />
          <path
            className="blip-idle-spark"
            d="M36.5 18.5 l0.8 1.9 1.9 0.8 -1.9 0.8 -0.8 1.9 -0.8 -1.9 -1.9 -0.8 1.9 -0.8 z"
            fill="#FFD1EE"
          />
        </g>
      );
  }
}

export default function AstraBlip({
  status = "idle",
  attention = false,
  size = 50,
  label,
  onClick,
  interactive = true,
  className = "",
}) {
  const uid = useId().replace(/:/g, "");
  const [tapped, setTapped] = useState(false);
  const timerRef = useRef(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const visualState = tapped ? "tapped" : normalizeState(status, attention);

  const handleClick = useCallback(
    (e) => {
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        try {
          navigator.vibrate(12);
        } catch {
          // Haptics optional on browsers / restricted WebViews.
        }
      }
      setTapped(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setTapped(false), 620);
      onClick?.(e);
    },
    [onClick],
  );

  const svg = (
    <>
      <span className="blip-aura" aria-hidden="true" />
      <span className="blip-ripple blip-ripple--1" aria-hidden="true" />
      <span className="blip-ripple blip-ripple--2" aria-hidden="true" />
      <span className="blip-orbit" aria-hidden="true" />
      <svg
        className="blip-svg"
        width={size}
        height={size}
        viewBox="0 0 52 52"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <linearGradient id={`blip-rim-${uid}`} x1="8" y1="8" x2="44" y2="44" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FF77C8" />
            <stop offset="52%" stopColor="#FF3DA5" />
            <stop offset="100%" stopColor="#00E5FF" />
          </linearGradient>
          <radialGradient id={`blip-body-${uid}`} cx="38%" cy="28%" r="72%">
            <stop offset="0%" stopColor="#5D2454" stopOpacity="0.96" />
            <stop offset="55%" stopColor="#21102D" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#0D0817" stopOpacity="0.98" />
          </radialGradient>
        </defs>

        {/* Mini halo floating ring */}
        <ellipse
          cx="26"
          cy="10"
          rx="10"
          ry="2.2"
          fill="none"
          stroke={`url(#blip-rim-${uid})`}
          strokeWidth="1.25"
          className="blip-halo"
        />

        {/* Side ear-pods */}
        <rect
          x="4.5"
          y="21"
          width="4.5"
          height="10.5"
          rx="2.25"
          fill="#261233"
          stroke="#FF77C8"
          strokeWidth="1.1"
        />
        <rect
          x="43"
          y="21"
          width="4.5"
          height="10.5"
          rx="2.25"
          fill="#261233"
          stroke="#00E5FF"
          strokeWidth="1.1"
        />

        {/* Translucent capsule head */}
        <rect
          x="8.5"
          y="13.5"
          width="35"
          height="26"
          rx="13"
          fill={`url(#blip-body-${uid})`}
          stroke={`url(#blip-rim-${uid})`}
          strokeWidth="1.75"
        />

        {/* Inner visor glass */}
        <rect
          x="12.5"
          y="17.5"
          width="27"
          height="17.5"
          rx="8.75"
          fill="#090510"
          fillOpacity="0.8"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth="0.7"
        />

        {/* Specular highlight */}
        <path
          d="M17 16.2 Q26 14.2 35 16.2"
          fill="none"
          stroke="rgba(255,255,255,0.38)"
          strokeWidth="1.1"
          strokeLinecap="round"
        />

        <Eyes state={visualState} />

        {/* Blush cheeks for warmth & personality */}
        <ellipse cx="16.4" cy="28.6" rx="2.1" ry="1.05" fill="#FF3DA5" opacity="0.32" />
        <ellipse cx="35.6" cy="28.6" rx="2.1" ry="1.05" fill="#FF3DA5" opacity="0.32" />

        {/* Attention spark badge */}
        {visualState === "attention" && (
          <g className="blip-badge">
            <circle cx="41.5" cy="13.5" r="4.8" fill="#04040A" stroke="#00E5FF" strokeWidth="1.3" />
            <path
              d="M41.5 10.6 L42.4 12.6 L44.4 13.5 L42.4 14.4 L41.5 16.4 L40.6 14.4 L38.6 13.5 L40.6 12.6 Z"
              fill="#FFB648"
            />
          </g>
        )}

        {/* Tapped burst sparkles */}
        {visualState === "tapped" && (
          <g className="blip-sparkles">
            <path d="M8 9 L9 12 L12 13 L9 14 L8 17 L7 14 L4 13 L7 12 Z" fill="#FF77C8" />
            <path d="M44 9 L45 11.4 L47.4 12.4 L45 13.4 L44 15.8 L43 13.4 L40.6 12.4 L43 11.4 Z" fill="#00E5FF" />
            <circle cx="11" cy="40" r="1.4" fill="#FF3DA5" />
            <circle cx="42" cy="41" r="1.4" fill="#00E5FF" />
          </g>
        )}
      </svg>

      {/* Equalizer bars under Blip when speaking */}
      {visualState === "speaking" && (
        <span className="blip-eq" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
          <i />
        </span>
      )}
    </>
  );

  const style = { "--blip-size": `${size}px` };
  const classes = `astra-blip astra-blip--${visualState} ${className}`;
  const ariaLabel = label || `ASTRA Blip (${visualState})`;

  if (!interactive || !onClick) {
    return (
      <span
        className={classes}
        style={style}
        role="img"
        aria-label={ariaLabel}
        data-blip-state={visualState}
      >
        {svg}
      </span>
    );
  }

  return (
    <button
      type="button"
      className={classes}
      style={style}
      onClick={handleClick}
      aria-label={ariaLabel}
      title={ariaLabel}
      data-blip-state={visualState}
      data-gesture-safe="true"
    >
      {svg}
    </button>
  );
}
