import React from 'react';

interface Props {
  wins: number;
  draws: number;
  losses: number;
}

export default function RecordCard({ wins, draws, losses }: Props) {
  return (
    <div style={{ padding: '12px', backgroundColor: '#f9fafb', borderRadius: '8px', border: '1px solid #e5e7eb' }}>
      <div style={{ display: 'flex', justifyContent: 'space-around', gap: 8 }}>
        <div style={{ textAlign: 'center', flex: 1 }}>
          <div style={{ fontSize: '18px', fontWeight: 700, color: '#16a34a' }}>{wins}</div>
          <div style={{ fontSize: '11px', color: '#15803d', fontWeight: 600 }}>Wins</div>
        </div>
        <div style={{ textAlign: 'center', flex: 1 }}>
          <div style={{ fontSize: '18px', fontWeight: 700, color: '#ca8a04' }}>{draws}</div>
          <div style={{ fontSize: '11px', color: '#a16207', fontWeight: 600 }}>Draws</div>
        </div>
        <div style={{ textAlign: 'center', flex: 1 }}>
          <div style={{ fontSize: '18px', fontWeight: 700, color: '#dc2626' }}>{losses}</div>
          <div style={{ fontSize: '11px', color: '#991b1b', fontWeight: 600 }}>Losses</div>
        </div>
      </div>
    </div>
  );
}
