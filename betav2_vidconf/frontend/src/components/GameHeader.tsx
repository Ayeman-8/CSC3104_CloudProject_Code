import React from 'react';

interface GameHeaderProps {
  title?: string;
  statusLabel?: string; // precomputed label (e.g., '✅ Your turn' or '🤝 Draw!')
  isMyTurn?: boolean;
  gameOver?: boolean;
  winner?: string | null;
  isWinner?: boolean;
  onHelp?: () => void;
  onSurrender?: () => void;
  onNewGame?: () => void;
  showSurrender?: boolean;
}

export default function GameHeader({ title, statusLabel, isMyTurn, gameOver, winner, isWinner: isWinnerProp, onHelp, onSurrender, onNewGame, showSurrender = true }: GameHeaderProps) {
  // Fallback statusLabel if not provided
  // When game ends show a contextual winner message: if the current viewer is the winner, show 'You Won!',
  // otherwise show which side (e.g., `black`) won so the other player clearly knows who won.
  const defaultStatus = gameOver
    ? (winner === 'Draw'
        ? '🤝 Draw!'
        : (isWinnerProp === true || winner === 'You'
            ? '🎉 You Won!'
            : '😔 You Lost'))
    : (isMyTurn ? '✓ Your turn' : '⏳ Opponent\'s turn');
  const label = statusLabel ?? defaultStatus;

  // If the game is over, make the header green for the winner and red for the loser
  // `winner` is expected to be 'You' when the current player is the winner and 'Opponent' otherwise
  // Allow callers to pass in isWinner explicitly (used when winner is stored as player color)
  const isWinner = gameOver && (isWinnerProp === true || winner === 'You');
  const statusBackground = gameOver
    ? (winner === 'Draw' ? 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)' : (isWinner ? 'linear-gradient(135deg, #10b981 0%, #059669 100%)' : 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)'))
    : (isMyTurn ? 'linear-gradient(135deg, #10b981 0%, #059669 100%)' : 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)');

  return (
    <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
      {onHelp && (
        <button
          onClick={onHelp}
          style={{
            height: '48px',
            padding: '0 18px',
            display: 'flex',
            alignItems: 'center',
            background: 'linear-gradient(135deg, #3b82f6 0%, #2563eb 100%)',
            color: 'white',
            border: 'none',
            borderRadius: '6px',
            fontWeight: 600,
            fontSize: '15px',
            cursor: 'pointer',
            boxShadow: '0 1px 4px rgba(59,130,246,0.12)',
            transition: 'all 0.2s'
          }}
        >
          ℹ️ Rules & Piece Guide
        </button>
      )}

      <div style={{
        height: '48px',
        padding: '0 16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: '6px',
        background: statusBackground,
        color: 'white',
        fontWeight: 600,
        fontSize: '14px',
        boxShadow: '0 2px 8px rgba(0,0,0,0.15)'
      }}>
        {label}
      </div>

      {showSurrender && (
        <div>
          {gameOver ? (
            <button
              onClick={onNewGame}
              style={{
                height: '48px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '0 18px',
                background: 'linear-gradient(135deg, #3b82f6 0%, #2563eb 100%)',
                color: 'white',
                border: 'none',
                borderRadius: '6px',
                fontWeight: 600,
                fontSize: '14px',
                cursor: 'pointer',
                boxShadow: '0 2px 8px rgba(59,130,246,0.3)',
                transition: 'all 0.2s'
              }}
            >
              🔄 New Game
            </button>
          ) : (
            <button
              onClick={onSurrender}
              style={{
                height: '48px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '0 18px',
                background: 'linear-gradient(135deg, #dc2626 0%, #b91c1c 100%)',
                color: 'white',
                border: 'none',
                borderRadius: '6px',
                fontWeight: 600,
                fontSize: '14px',
                cursor: 'pointer',
                boxShadow: '0 2px 8px rgba(220,38,38,0.3)',
                transition: 'all 0.2s'
              }}
            >
              🏳️ Surrender
            </button>
          )}
        </div>
      )}
    </div>
  );
}
