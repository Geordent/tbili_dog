// ============================================
// apple-icon — 180×180 PNG generated for iOS home-screen bookmarks.
// Replaces the previously-referenced (missing) /apple-touch-icon.png.
// ============================================

import { ImageResponse } from 'next/og';

export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 120,
          background: 'linear-gradient(135deg, #fb923c 0%, #f59e0b 100%)',
        }}
      >
        🐕
      </div>
    ),
    { ...size }
  );
}
