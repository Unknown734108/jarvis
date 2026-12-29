// CreatorWatermark.jsx — subtle, permanent bottom-right product signature.
// Rendered once at the app root so it stays consistent across the main HUD,
// sheets (Settings, Chat, Memory, Skills, Capabilities, Device), and onboarding.

export default function CreatorWatermark() {
  return (
    <div className="astra-watermark" aria-hidden="true">
      MADE BY ASTRA
    </div>
  );
}
