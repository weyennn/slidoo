import { type DesignSystem, type Page } from '@open-slide/core';

// Neutral base for custom themes. The server copies this file and replaces the
// three placeholder colours below with the colours the person picked, so keep
// each placeholder unique and never reuse these values elsewhere.
const NEUTRAL_ACCENT = '#000001';
const NEUTRAL_BG = '#000002';
const NEUTRAL_TEXT = '#000003';

export const design: DesignSystem = {
  palette: { bg: NEUTRAL_BG, text: NEUTRAL_TEXT, accent: NEUTRAL_ACCENT },
  fonts: {
    display: "system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif",
    body: "system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif",
  },
  typeScale: { hero: 72, body: 32 },
  radius: 8,
};

const GAMA = "system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif";
const MUTED = '#5a6b7d';
const NEUTRAL_CARD = '#f2f2f2';

// ---------------------------------------------------------------------------
// Frames: plain background, a thin accent rule at the bottom. No logo, photo
// or motto, so the deck carries no institutional branding.
// ---------------------------------------------------------------------------
const frame = {
  position: 'relative' as const,
  width: '100%',
  height: '100%',
  boxSizing: 'border-box' as const,
  padding: '96px 120px',
  background: NEUTRAL_BG,
  color: NEUTRAL_TEXT,
  fontFamily: GAMA,
};

const FrameRule = () => <div style={{ position: 'absolute', left: 120, right: 120, bottom: 72, height: 4, background: NEUTRAL_ACCENT }} />;

const CoverFrame = ({ children }: { children: React.ReactNode }) => (
  <div style={{ ...frame, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
    <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 24, background: NEUTRAL_ACCENT }} />
    {children}
    <FrameRule />
  </div>
);

const ContentFrame = ({ children }: { children: React.ReactNode }) => (
  <div style={{ ...frame }}>
    {children}
    <FrameRule />
  </div>
);

const SeparatorFrame = ({ children }: { children: React.ReactNode }) => (
  <div style={{ ...frame, display: 'flex', flexDirection: 'column', justifyContent: 'center', background: NEUTRAL_ACCENT, color: NEUTRAL_BG }}>
    {children}
  </div>
);

const ClosingFrame = ({ children }: { children: React.ReactNode }) => (
  <div style={{ ...frame, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'flex-start' }}>
    {children}
    <FrameRule />
  </div>
);

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------
const Eyebrow = ({ children }: { children: React.ReactNode }) => (
  <div style={{ fontFamily: GAMA, fontSize: 26, fontWeight: 700, letterSpacing: 3, textTransform: 'uppercase', color: NEUTRAL_ACCENT, marginBottom: 24 }}>
    {children}
  </div>
);

const Title = ({ children, size = 56 }: { children: React.ReactNode; size?: number }) => (
  <div style={{ fontFamily: GAMA, fontSize: size, fontWeight: 700, lineHeight: 1.15, color: NEUTRAL_TEXT }}>{children}</div>
);

// ---------------------------------------------------------------------------
// Demo pages
// ---------------------------------------------------------------------------
const Cover: Page = () => (
  <CoverFrame>
    <Eyebrow>Presentasi</Eyebrow>
    <Title size={72}>Judul presentasi</Title>
    <div style={{ fontFamily: GAMA, fontSize: 28, color: MUTED, marginTop: 32 }}>Keterangan singkat</div>
  </CoverFrame>
);

const Content: Page = () => (
  <ContentFrame>
    <Eyebrow>Bagian</Eyebrow>
    <Title>Judul halaman isi</Title>
    <div style={{ fontFamily: GAMA, fontSize: 32, color: NEUTRAL_TEXT, marginTop: 40, lineHeight: 1.5 }}>Butir pertama</div>
    <div style={{ fontFamily: GAMA, fontSize: 32, color: NEUTRAL_TEXT, marginTop: 16, lineHeight: 1.5 }}>Butir kedua</div>
    <div style={{ background: NEUTRAL_CARD, borderRadius: 8, padding: '24px 28px', marginTop: 40, fontFamily: GAMA, fontSize: 26, color: NEUTRAL_TEXT }}>Catatan kotak</div>
  </ContentFrame>
);

const Closer: Page = () => (
  <ClosingFrame>
    <Title size={64}>Terima kasih</Title>
  </ClosingFrame>
);

export default [Cover, Content, Closer];
