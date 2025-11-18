import React from 'react';

interface Props {
  moveHistory: string[];
}

export default function MoveHistory({ moveHistory }: Props) {
  return (
    <div style={{ background: 'linear-gradient(135deg, #f1f5f9 0%, #e0e7ef 100%)', borderRadius: 10, padding: 14, flex: 1, overflowY: 'auto', border: '1.5px solid #c7d2fe', boxShadow: '0 2px 8px rgba(59, 130, 246, 0.07)' }}>
      <h3 style={{ margin: '0 0 12px 0', fontSize: 15, fontWeight: 700, color: '#1e40af' }}>
        Move History <span style={{ color: '#64748b', fontWeight: 500 }}>({moveHistory.length} moves)</span>
      </h3>
      {moveHistory.length === 0 ? (
        <p style={{ margin: 0, fontSize: 13, color: '#9ca3af', textAlign: 'center', padding: '20px 0' }}>No moves yet</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {moveHistory.map((m, i) => (
            <div key={i} style={{ fontSize: 13, background: 'white', padding: '8px 10px', borderRadius: 6, border: '1px solid #e5e7eb' }}>{m}</div>
          ))}
        </div>
      )}
    </div>
  );
}
