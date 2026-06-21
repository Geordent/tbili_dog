// ============================================
// opengraph-image — dynamically generated 1200×630 social preview.
// Next serves this for both og:image and twitter:image automatically,
// so no static og-image.jpg binary is needed.
// ============================================

import { ImageResponse } from 'next/og';

export const alt = 'TbiliDog — dog & cat boarding in Tbilisi';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'linear-gradient(135deg, #fb923c 0%, #f59e0b 100%)',
          color: '#ffffff',
          fontFamily: 'sans-serif',
        }}
      >
        <div style={{ fontSize: 140 }}>🐕</div>
        <div style={{ fontSize: 88, fontWeight: 800, marginTop: 12 }}>TbiliDog</div>
        <div style={{ fontSize: 40, fontWeight: 600, marginTop: 8 }}>
          Dog &amp; cat boarding in Tbilisi 🐾
        </div>
      </div>
    ),
    { ...size }
  );
}
