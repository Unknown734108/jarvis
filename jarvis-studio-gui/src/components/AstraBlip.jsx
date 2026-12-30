/* AstraBlip.jsx — Official 11-state ASTRA Blip companion.
 * Faithfully implements the approved cat-eared holographic bot design with diagonal
 * pink → violet → cyan orbital ring, headphone ear-pods, and chin 4-pt star badge.
 *
 * Compact size: 48–52 dp (default 50 px). Pure inline SVG + GPU-only CSS animations.
 * Operational priority enforced by blipState.ts:
 *   attention > listening > processing > speaking > thinking > tapped > emotion > sleeping > idle
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { describeBlipState, resolveBlipState } from "./blipState";
import "./AstraBlip.css";

function Expression({ state }) {
  switch (state) {
    case "listening":
      return (
        <g className="blip-expr blip-expr--listening">
          <ellipse cx="21.5" cy="28" rx="3.4" ry="3.7" fill="#E6FBFF" />
          <ellipse cx="32.5" cy="28" rx="3.4" ry="3.7" fill="#E6FBFF" />
          <circle cx="22.4" cy="26.8" r="1.1" fill="#FFFFFF" />
          <circle cx="33.4" cy="26.8" r="1.1" fill="#FFFFFF" />
        </g>
      );
    case "thinking":
      return (
        <g className="blip-expr blip-expr--thinking">
          {/* Furrowed thoughtful eyes */}
          <path d="M18.2 26.2 L24.2 27.6" stroke="#FF77C8" strokeWidth="1.5" strokeLinecap="round" />
          <path d="M35.8 26.2 L29.8 27.6" stroke="#00E5FF" strokeWidth="1.5" strokeLinecap="round" />
          <ellipse cx="21.8" cy="29.4" rx="2.4" ry="2.2" fill="#E6FBFF" />
          <ellipse cx="32.2" cy="29.4" rx="2.4" ry="2.2" fill="#E6FBFF" />
          <circle cx="22.6" cy="28.7" r="0.8" fill="#FFFFFF" />
          <circle cx="33" cy="28.7" r="0.8" fill="#FFFFFF" />
          <path d="M25.4 33.4 L28.6 33" className="blip-mouth" />
        </g>
      );
    case "processing":
      return (
        <g className="blip-expr blip-expr--processing">
          <rect x="18" y="27.2" width="7" height="2.4" rx="1.2" fill="#8CF4FF" />
          <rect x="29" y="27.2" width="7" height="2.4" rx="1.2" fill="#8CF4FF" />
          <path d="M24.8 33.2 L29.2 33.2" className="blip-mouth" opacity="0.7" />
        </g>
      );
    case "speaking":
      return (
        <g className="blip-expr blip-expr--speaking">
          <path
            d="M18.3 28.8 Q21.5 24.8 24.7 28.8"
            fill="none"
            stroke="#FFE5F5"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          <path
            d="M29.3 28.8 Q32.5 24.8 35.7 28.8"
            fill="none"
            stroke="#FFE5F5"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          <ellipse cx="27" cy="33.1" rx="2.8" ry="1.8" className="blip-talk-mouth" />
        </g>
      );
    case "attention":
      return (
        <g className="blip-expr blip-expr--attention">
          <ellipse cx="21.5" cy="28.2" rx="3.5" ry="3.8" fill="#FFFFFF" />
          <ellipse cx="32.5" cy="28.2" rx="3.5" ry="3.8" fill="#FFFFFF" />
          <circle cx="21.5" cy="28.2" r="1.4" fill="#00E5FF" opacity="0.55" />
          <circle cx="32.5" cy="28.2" r="1.4" fill="#00E5FF" opacity="0.55" />
        </g>
      );
    case "tapped":
      return (
        <g className="blip-expr blip-expr--tapped">
          {/* Playful wink (◡ <) */}
          <path
            d="M18.4 28.8 Q21.6 24.8 24.8 28.8"
            fill="none"
            stroke="#FFE5F5"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          <path
            d="M35.2 25.8 L30.2 28.1 L35.2 30.4"
            fill="none"
            stroke="#FF9ED8"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M24.2 32.8 Q27 35 29.8 32.8" className="blip-mouth" />
        </g>
      );
    case "sleeping":
      return (
        <g className="blip-expr blip-expr--sleeping">
          <path
            d="M18.5 28.4 Q21.5 31.3 24.5 28.4"
            fill="none"
            stroke="#C9B8FF"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <path
            d="M29.5 28.4 Q32.5 31.3 35.5 28.4"
            fill="none"
            stroke="#9BEFFF"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        </g>
      );
    case "angry":
      return (
        <g className="blip-expr blip-expr--angry">
          <path
            d="M18 25.2 Q21.5 28.6 24.8 30 Q21.2 30.8 18 27.6 Z"
            fill="#FF5C8A"
            stroke="#FFB0CC"
            strokeWidth="0.6"
          />
          <path
            d="M36 25.2 Q32.5 28.6 29.2 30 Q32.8 30.8 36 27.6 Z"
            fill="#FF5C8A"
            stroke="#FFB0CC"
            strokeWidth="0.6"
          />
          <path d="M24.4 34 Q27 32.2 29.6 34" fill="none" stroke="#FF85A8" strokeWidth="1.6" strokeLinecap="round" />
        </g>
      );
    case "laughing":
      return (
        <g className="blip-expr blip-expr--laughing">
          <path
            d="M18.2 25.2 L23.5 27.6 L18.2 30"
            fill="none"
            stroke="#FFF0FA"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M35.8 25.2 L30.5 27.6 L35.8 30"
            fill="none"
            stroke="#FFF0FA"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M22.6 30.8 Q27 36.2 31.4 30.8 Z"
            fill="#FF77C8"
            stroke="#FFFFFF"
            strokeWidth="0.9"
            strokeLinejoin="round"
          />
        </g>
      );
    case "crying":
      return (
        <g className="blip-expr blip-expr--crying">
          {/* Teary eyes */}
          <ellipse cx="21.5" cy="27.2" rx="3.2" ry="3.3" fill="#9EEFFF" />
          <ellipse cx="32.5" cy="27.2" rx="3.2" ry="3.3" fill="#9EEFFF" />
          <circle cx="22.3" cy="26.1" r="1.2" fill="#FFFFFF" />
          <circle cx="33.3" cy="26.1" r="1.2" fill="#FFFFFF" />
          {/* Streaming tears */}
          <rect x="19.6" y="29.8" width="2.4" height="6.8" rx="1.2" fill="#32D7FF" className="blip-tear blip-tear--l" />
          <rect x="32" y="29.8" width="2.4" height="6.8" rx="1.2" fill="#32D7FF" className="blip-tear blip-tear--r" />
          <path d="M24.2 34.4 Q27 32 29.8 34.4" fill="none" stroke="#CFF6FF" strokeWidth="1.6" strokeLinecap="round" />
        </g>
      );
    default: // idle
      return (
        <g className="blip-expr blip-expr--idle">
          <path
            d="M18.3 29 Q21.5 24.9 24.7 29"
            fill="none"
            stroke="#FFE5F5"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          <path
            d="M29.3 29 Q32.5 24.9 35.7 29"
            fill="none"
            stroke="#FFE5F5"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          <path d="M24.4 32.8 Q27 34.8 29.6 32.8" className="blip-mouth" />
        </g>
      );
  }
}

function StateAdornment({ state }) {
  switch (state) {
    case "listening":
      return (
        <g className="blip-waves" aria-hidden="true">
          <path d="M47 22 Q51.5 27.5 47 33" fill="none" stroke="#00E5FF" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M50.5 19 Q56.5 27.5 50.5 36" fill="none" stroke="#00E5FF" strokeWidth="1.5" strokeLinecap="round" opacity="0.72" />
        </g>
      );
    case "thinking":
      return (
        <text x="45.5" y="15.5" className="blip-glyph blip-glyph--q" fill="#FF77C8">
          ?
        </text>
      );
    case "processing":
      return (
        <g className="blip-panels" aria-hidden="true">
          <rect x="0.5" y="21" width="6.5" height="9" rx="1.5" fill="rgba(0,229,255,0.18)" stroke="#00E5FF" strokeWidth="0.9" />
          <rect x="47" y="18" width="6.5" height="10" rx="1.5" fill="rgba(0,229,255,0.18)" stroke="#00E5FF" strokeWidth="0.9" />
          <path d="M2.2 24h3M2.2 26.5h2.2M48.5 21.5h3.5M48.5 24.5h2.5" stroke="#9BF3FF" strokeWidth="0.8" />
        </g>
      );
    case "attention":
      return (
        <text x="46.2" y="16" className="blip-glyph blip-glyph--bang" fill="#FF5CA8">
          !
        </text>
      );
    case "tapped":
      return (
        <g className="blip-burst" aria-hidden="true">
          <path d="M44 10 L47.5 6.5 M46.5 14 L51.5 12.2" stroke="#FF77C8" strokeWidth="1.9" strokeLinecap="round" />
          <path d="M7 11 L8 13.4 L10.4 14.4 L8 15.4 L7 17.8 L6 15.4 L3.6 14.4 L6 13.4 Z" fill="#FF77C8" />
          <path d="M45 38 L46 40.4 L48.4 41.4 L46 42.4 L45 44.8 L44 42.4 L41.6 41.4 L44 40.4 Z" fill="#FFD166" />
        </g>
      );
    case "sleeping":
      return (
        <g className="blip-zzz" aria-hidden="true">
          <text x="40" y="13.5" fill="#7CE8FF" fontSize="6.5" fontWeight="700">z</text>
          <text x="44.5" y="9.8" fill="#00E5FF" fontSize="8" fontWeight="700">Z</text>
        </g>
      );
    case "angry":
      return (
        <g className="blip-anger" aria-hidden="true">
          <path d="M43.5 9.5 Q46 11.5 44 14 M49.5 9 Q47.5 11.5 49.5 14 M44 15 Q46.8 13.5 49.5 15 M43.5 8.5 Q46.8 10 49.5 8" fill="none" stroke="#FF3B6B" strokeWidth="1.5" strokeLinecap="round" />
          <path d="M4 18 L9 22 M3.5 29 L8.5 27" stroke="#FF4D6D" strokeWidth="1.4" strokeLinecap="round" opacity="0.85" />
        </g>
      );
    case "laughing":
      return (
        <g className="blip-joy" aria-hidden="true">
          <path d="M43.5 10 L49 16 M49.5 9.5 L44 16.5" stroke="#D175FF" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M6.5 14 L7.5 16.2 L9.7 17.2 L7.5 18.2 L6.5 20.4 L5.5 18.2 L3.3 17.2 L5.5 16.2 Z" fill="#FF77C8" />
        </g>
      );
    case "crying":
      return (
        <g className="blip-heart" aria-hidden="true">
          <path
            d="M46.5 14.8 C42.8 12.2 42.2 8.2 44.8 7.5 C46 7.2 46.8 8 46.8 8.8 C46.8 8 47.6 7.2 48.8 7.5 C51.4 8.2 50.8 12.2 46.5 14.8 Z"
            fill="#FF3DA5"
            stroke="#FF9ED8"
            strokeWidth="0.6"
          />
          <path d="M46.8 8.4 L45.8 10.6 L47.4 11.7 L46.2 14.4" fill="none" stroke="#04040A" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      );
    default:
      return null;
  }
}

export default function AstraBlip({
  status = "idle",
  attention = false,
  emotion = null,
  sleepAfterMs = 120_000,
  size = 50,
  label,
  onClick,
  interactive = true,
  className = "",
}) {
  const uid = useId().replace(/:/g, "");
  const [tapped, setTapped] = useState(false);
  const [sleeping, setSleeping] = useState(false);
  const tapTimerRef = useRef(null);
  const sleepTimerRef = useRef(null);

  const normalizedRaw = (status || "idle").toLowerCase();
  const canSleep =
    sleepAfterMs > 0 &&
    !attention &&
    !tapped &&
    !emotion &&
    normalizedRaw === "idle";

  useEffect(() => {
    if (sleepTimerRef.current) clearTimeout(sleepTimerRef.current);
    if (!canSleep) {
      sleepTimerRef.current = setTimeout(() => setSleeping(false), 0);
      return () => clearTimeout(sleepTimerRef.current);
    }
    sleepTimerRef.current = setTimeout(() => setSleeping(true), sleepAfterMs);
    return () => clearTimeout(sleepTimerRef.current);
  }, [canSleep, sleepAfterMs]);

  useEffect(
    () => () => {
      if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
      if (sleepTimerRef.current) clearTimeout(sleepTimerRef.current);
    },
    [],
  );

  const visualState = resolveBlipState({
    status,
    attention,
    tapped,
    emotion,
    sleeping,
  });

  const handleClick = useCallback(
    (e) => {
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        try {
          navigator.vibrate(12);
        } catch {
          // Optional haptics on restricted browsers/WebViews.
        }
      }
      setSleeping(false);
      setTapped(true);
      if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
      tapTimerRef.current = setTimeout(() => setTapped(false), 650);
      onClick?.(e);
    },
    [onClick],
  );

  const svg = (
    <>
      <span className="blip-aura" aria-hidden="true" />
      <span className="blip-ripple blip-ripple--1" aria-hidden="true" />
      <span className="blip-ripple blip-ripple--2" aria-hidden="true" />
      <svg
        className="blip-svg"
        width={size}
        height={size}
        viewBox="0 0 54 54"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <linearGradient id={`blip-rim-${uid}`} x1="8" y1="12" x2="46" y2="44" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FF3DA5" />
            <stop offset="50%" stopColor="#B266FF" />
            <stop offset="100%" stopColor="#00E5FF" />
          </linearGradient>
          <linearGradient id={`blip-ring-${uid}`} x1="2" y1="20" x2="52" y2="38" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FF3DA5" />
            <stop offset="52%" stopColor="#C76BFF" />
            <stop offset="100%" stopColor="#00E5FF" />
          </linearGradient>
          <radialGradient id={`blip-body-${uid}`} cx="34%" cy="24%" r="76%">
            <stop offset="0%" stopColor="#722368" stopOpacity="0.98" />
            <stop offset="52%" stopColor="#261139" stopOpacity="0.96" />
            <stop offset="100%" stopColor="#0D0818" stopOpacity="0.99" />
          </radialGradient>
        </defs>

        {/* Back arc of diagonal orbital ring */}
        <path
          className="blip-orbit-back"
          d="M6.5 29 C11 19 42 15.5 47.5 25.5"
          fill="none"
          stroke={`url(#blip-ring-${uid})`}
          strokeWidth="1.5"
          strokeOpacity="0.58"
        />

        {/* Cat ears (matches official Blip reference) */}
        <path
          d="M13 21 L14.8 9.2 L24 16.5 Z"
          fill={`url(#blip-body-${uid})`}
          stroke="#FF77C8"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path d="M16.1 18.8 L16.8 13.4 L21 16.7 Z" fill="#FF3DA5" opacity="0.4" />
        <path
          d="M41 21 L39.2 9.2 L30 16.5 Z"
          fill={`url(#blip-body-${uid})`}
          stroke="#00E5FF"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path d="M37.9 18.8 L37.2 13.4 L33 16.7 Z" fill="#B266FF" opacity="0.42" />

        {/* Headphone ear-pods */}
        <rect
          x="6.5"
          y="23.5"
          width="4.6"
          height="10.5"
          rx="2.3"
          fill="#2B113C"
          stroke="#FF77C8"
          strokeWidth="1.25"
        />
        <rect
          x="42.9"
          y="23.5"
          width="4.6"
          height="10.5"
          rx="2.3"
          fill="#151936"
          stroke="#00E5FF"
          strokeWidth="1.25"
        />

        {/* Rounded holographic head silhouette */}
        <ellipse
          cx="27"
          cy="29.5"
          rx="16.5"
          ry="14.5"
          fill={`url(#blip-body-${uid})`}
          stroke={`url(#blip-rim-${uid})`}
          strokeWidth="1.8"
        />

        {/* Dark glossy visor */}
        <rect
          x="13.8"
          y="21.5"
          width="26.4"
          height="15.2"
          rx="7.6"
          fill="#07040E"
          fillOpacity="0.92"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth="0.7"
        />

        {/* Specular visor highlight */}
        <path
          d="M17.5 19.6 Q27 17.2 36.5 19.6"
          fill="none"
          stroke="rgba(255,255,255,0.34)"
          strokeWidth="1.1"
          strokeLinecap="round"
        />

        {/* Expressive eyes & mouth for active state */}
        <Expression state={visualState} />

        {/* Subtle blush */}
        {(visualState === "idle" || visualState === "speaking" || visualState === "tapped" || visualState === "laughing") && (
          <>
            <ellipse cx="17.8" cy="31.8" rx="1.9" ry="0.95" fill="#FF3DA5" opacity="0.34" />
            <ellipse cx="36.2" cy="31.8" rx="1.9" ry="0.95" fill="#FF3DA5" opacity="0.34" />
          </>
        )}

        {/* Chin 4-point astral star badge */}
        <path
          d="M27 38.1 L27.7 39.8 L29.4 40.5 L27.7 41.2 L27 42.9 L26.3 41.2 L24.6 40.5 L26.3 39.8 Z"
          fill="#FF9ED8"
        />

        {/* Front sweeping diagonal orbital ring */}
        <path
          className="blip-orbit-front"
          d="M6.5 29 C11.5 41 41.5 44.5 47.5 25.5"
          fill="none"
          stroke={`url(#blip-ring-${uid})`}
          strokeWidth="1.65"
          strokeLinecap="round"
        />

        {/* State-specific micro indicators (?, !, ZzZ, tears, panels, waves, anger, heart) */}
        <StateAdornment state={visualState} />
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
  const classes = `astra-blip astra-blip--${visualState} ${className}`.trim();
  const stateDesc = describeBlipState(visualState);
  const ariaLabel = label || `ASTRA Blip (${visualState}): ${stateDesc}`;

  if (!interactive || !onClick) {
    return (
      <span
        className={classes}
        style={style}
        role="img"
        aria-label={ariaLabel}
        title={stateDesc}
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
