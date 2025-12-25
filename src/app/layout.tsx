// ============================================
// Root Layout (Minimal - just provides HTML shell)
// Most layout is handled in [locale]/layout.tsx
// ============================================

import { ReactNode } from 'react';

export default function RootLayout({ children }: { children: ReactNode }) {
  return children;
}
