import React from 'react';

interface Props {
  visible: boolean;
  title?: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmColor?: 'red' | 'green' | 'orange' | 'primary';
  onConfirm: () => void;
  onCancel: () => void;
  titleIcon?: React.ReactNode;
}

const colorMap: Record<string, string> = {
  red: 'linear-gradient(135deg, #dc2626 0%, #b91c1c 100%)',
  green: 'linear-gradient(135deg, #16a34a 0%, #15803d 100%)',
  orange: 'linear-gradient(135deg, #ff9800 0%, #f97316 100%)',
  primary: 'linear-gradient(135deg, #2563eb 0%, #1e40af 100%)',
};

// Small flag icon used for Surrender dialogs (blue/primary color). Using inline SVG keeps
// it self-contained and avoids dependency on other icon libs.
export const FlagIcon = (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden>
    <path d="M5 22V4" stroke="#1e40af" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M5 4c1.333-1 3-1.5 4.5-1.2C11 3 13 4 15 5s3 2 5 2" stroke="#1e40af" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export default function ConfirmModal({ visible, title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', confirmColor = 'red', onConfirm, onCancel, titleIcon }: Props) {
  if (!visible) return null;

  return (
    <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000 }}>
      <div style={{ background: 'linear-gradient(135deg, #f9fafb 0%, #e6eef5 100%)', borderRadius: 12, boxShadow: '0 8px 32px rgba(0,0,0,0.18)', padding: '28px', maxWidth: 480, width: '92%', color: '#0f172a', fontFamily: 'inherit', fontSize: 'inherit' }}>
        {/* Title icon (optional) */}
        {title && (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12 }}>
            {titleIcon && <div style={{ display: 'flex', alignItems: 'center' }}>{titleIcon}</div>}
            <h3 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: '#1e40af' }}>{title}</h3>
          </div>
        )}
        {message && <p style={{ margin: '0 0 20px 0', color: '#475569' }}>{message}</p>}

        <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end' }}>
          <button
            className='btn'
            onClick={onCancel}
            onMouseEnter={(e) => {
              // Keep the cancel background color stable but add the same hover transform and shadow effect
              e.currentTarget.style.background = 'linear-gradient(135deg,#f1f5f9 0%, #e2e8f0 100%)';
              e.currentTarget.style.transform = 'translateY(-2px)';
              e.currentTarget.style.boxShadow = '0 8px 20px rgba(102, 126, 234, 0.25)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.transform = 'translateY(0)';
              e.currentTarget.style.boxShadow = '0 4px 12px rgba(102, 126, 234, 0.2)';
            }}
            style={{ padding: '10px 20px', background: 'linear-gradient(135deg,#f1f5f9 0%, #e2e8f0 100%)', color: '#334155', border: '1px solid #cbd5e1', borderRadius: 6, fontWeight: 600, cursor: 'pointer' }}
          >
            {cancelLabel}
          </button>

          <button
            className='btn'
            onClick={onConfirm}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = colorMap[confirmColor];
              e.currentTarget.style.transform = 'translateY(-2px)';
              e.currentTarget.style.boxShadow = '0 8px 20px rgba(102, 126, 234, 0.35)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.transform = 'translateY(0)';
              e.currentTarget.style.boxShadow = '0 4px 12px rgba(102, 126, 234, 0.3)';
            }}
            style={{ padding: '10px 20px', background: colorMap[confirmColor], color: 'white', border: 'none', borderRadius: 6, fontWeight: 600, cursor: 'pointer' }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
