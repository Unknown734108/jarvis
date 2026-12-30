/* AstraLogo.jsx — crisp 4-point astral star emblem in ASTRA's holographic
 * pink → magenta → violet → cyan gradient. Zero bitmap assets, scales razor-sharp.
 */
import { useId } from "react";

export default function AstraLogo({ size = 22, className = "" }) {
  const uid = useId().replace(/:/g, "");
  const gradId = `astra-star-grad-${uid}`;
  const coreId = `astra-star-core-${uid}`;
  return (
    <svg
      className={`astra-logo ${className}`}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={gradId} x1="4" y1="6" x2="28" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FF3DA5" />
          <stop offset="48%" stopColor="#B266FF" />
          <stop offset="100%" stopColor="#00E5FF" />
        </linearGradient>
        <radialGradient id={coreId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path
        d="M16 2 C17.6 11 21 14.4 30 16 C21 17.6 17.6 21 16 30 C14.4 21 11 17.6 2 16 C11 14.4 14.4 11 16 2 Z"
        fill={`url(#${gradId})`}
      />
      <path
        d="M16 9.5 C16.7 13.7 18.3 15.3 22.5 16 C18.3 16.7 16.7 18.3 16 22.5 C15.3 18.3 13.7 16.7 9.5 16 C13.7 15.3 15.3 13.7 16 9.5 Z"
        fill={`url(#${coreId})`}
      />
    </svg>
  );
}
