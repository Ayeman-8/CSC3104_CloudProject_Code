import React from 'react';

interface Props {
  visible: boolean;
  title?: string;
  message?: string;
  okLabel?: string;
  onOk: () => void;
}

export default function InfoModal({ visible, title, message, okLabel = 'OK', onOk }: Props) {
  if (!visible) return null;

  return (
    <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000 }}>
      <div style={{ background: 'linear-gradient(135deg, #f9fafb 0%, #ffffff 100%)', borderRadius: 12, boxShadow: '0 8px 32px rgba(0,0,0,0.18)', padding: '28px', maxWidth: 480, width: '92%', color: '#0f172a', fontFamily: 'inherit', fontSize: 'inherit' }}>
        {title && <h3 style={{ margin: '0 0 12px 0', fontSize: 20, fontWeight: 700, color: '#1e40af' }}>{title}</h3>}
        {message && <p style={{ margin: '0 0 20px 0', color: '#475569' }}>{message}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          {/* Use the global button style (purple theme) to keep consistency with the rest of the app */}
          <button className='btn' onClick={onOk}>{okLabel}</button>
        </div>
      </div>
    </div>
  );
}
