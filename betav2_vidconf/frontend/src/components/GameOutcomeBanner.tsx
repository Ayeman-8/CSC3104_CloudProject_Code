import React from 'react';

interface Props {
  isGameOver: boolean;
  isWinner?: boolean; // true if current player won
  isDraw?: boolean;
  // optional message to override default text; if omitted, uses default icons + text
  message?: string;
}

export default function GameOutcomeBanner({ isGameOver, isWinner, isDraw, message }: Props) {
  if (!isGameOver) return null;

  if (isDraw) {
    return (
      <div style={{
        marginTop: 20,
        padding: '12px 16px',
        backgroundColor: '#ff9800',
        borderRadius: 8,
        fontWeight: 600,
        color: 'white',
        fontSize: 14,
        textAlign: 'center'
      }}>
        {message ?? '🤝 Draw!'}
      </div>
    );
  }

  // Winner vs Loser - match Chess coloring
  const bg = isWinner ? '#dcfce7' : '#fee2e2';
  const border = isWinner ? '2px solid #16a34a' : '2px solid #dc2626';
  const color = isWinner ? '#166534' : '#991b1b';

  return (
    <div style={{
      marginTop: 20,
      padding: '12px 16px',
      backgroundColor: bg,
      border,
      borderRadius: 8,
      fontWeight: 600,
      color,
      fontSize: 14,
      textAlign: 'center'
    }}>
      {message ?? (isWinner ? '🎉 You Won!' : '😔 You Lost')}
    </div>
  );
}
