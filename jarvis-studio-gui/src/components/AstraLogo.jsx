/* AstraLogo.jsx — Official ASTRA brand identity using transparent optimized WebP
 * derivatives of the approved crystalline A-swoosh + orbital ring + 4-pt star artwork.
 *
 * Variants:
 *   - "emblem" (default): crisp standalone A-swoosh emblem for headers & compact marks.
 *   - "lockup": full A-emblem + planetary arc + stylized ASTRA wordmark + tagline
 *               for Onboarding, About ASTRA, Boot, and welcome screens.
 */
import astraEmblem from "../assets/brand/astra-emblem.webp";
import astraLockup from "../assets/brand/astra-logo-lockup.webp";

export default function AstraLogo({
  variant = "emblem",
  size = 24,
  width,
  className = "",
  alt = "",
}) {
  const isLockup = variant === "lockup";
  const src = isLockup ? astraLockup : astraEmblem;
  const style = isLockup
    ? { width: width ?? size, height: "auto", maxWidth: "100%" }
    : { width: size, height: size };

  return (
    <img
      src={src}
      alt={alt}
      className={`astra-logo astra-logo--${variant} ${className}`.trim()}
      style={style}
      decoding="async"
      draggable={false}
      aria-hidden={alt ? undefined : true}
    />
  );
}
