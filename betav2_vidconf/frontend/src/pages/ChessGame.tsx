import React, { useState, useEffect } from 'react';
import InfoModal from '../components/InfoModal';
import { Chessboard } from 'react-chessboard';
import GameHeader from '../components/GameHeader';
import ConfirmModal, { FlagIcon } from '../components/ConfirmModal';

// Small helper - add global pulse keyframes used by capture visuals (avoid duplicate insertion)
if (typeof document !== 'undefined' && !document.head.querySelector('style[data-chess-pulse]')) {
  const styleSheet = document.createElement('style');
  styleSheet.setAttribute('data-chess-pulse', 'true');
  styleSheet.textContent = `
  @keyframes pulse {
    0%, 100% { transform: scale(1); opacity: 0.85; }
    50% { transform: scale(1.05); opacity: 1; }
  }
  `;
  document.head.appendChild(styleSheet);
}
import { Chess } from 'chess.js';
import { Socket } from 'socket.io-client';

interface ChessGameProps {
  gameId: string | number;
  socket: Socket | null;
  isPlayerTurn: boolean;
  playerId: number;
  playerColor: 'white' | 'black';
}

export function ChessGame({ gameId, socket, isPlayerTurn: initialTurn, playerId, playerColor }: ChessGameProps) {
  const [game, setGame] = useState(new Chess());
  const [isMyTurn, setIsMyTurn] = useState(initialTurn);
  const [gameOver, setGameOver] = useState(false);
  const [winner, setWinner] = useState<string | null>(null);
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [validMoves, setValidMoves] = useState<string[]>([]);
  const [captureSquares, setCaptureSquares] = useState<string[]>([]);
  const [gameStats, setGameStats] = useState({ wins: 0, losses: 0, draws: 0 });
  const [showSurrenderDialog, setShowSurrenderDialog] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [errorModal, setErrorModal] = useState<{ title?: string; message?: string } | null>(null);
  const [windowWidth, setWindowWidth] = useState<number>(typeof window !== 'undefined' ? window.innerWidth : 1200);

  useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isMobile = windowWidth < 900;
  const boardWidth = isMobile ? Math.max(320, Math.min(420, windowWidth - 160)) : 600;

  // Reset stats to 0 when component first mounts (new game session)
  // Stats will persist across rounds within the same session
  useEffect(() => {
    console.log('ChessGame: New game session started, resetting stats to 0');
    setGameStats({ wins: 0, losses: 0, draws: 0 });
  }, []); // Empty dependency array = only runs once on mount

  useEffect(() => {
    if (!socket) return;

    console.log('ChessGame: Joining game', gameId, 'as player', playerId);

    // Join game room
    socket.emit('join:game', gameId);

    // Listen for opponent moves
    socket.on('game:move', (data: any) => {
      console.log('ChessGame: Received move event', data);
      console.log('ChessGame: My playerId:', playerId, 'Move by userId:', data.userId);
      console.log('ChessGame: currentTurn from server:', data.currentTurn);
      
      // Update game state for opponent's moves
      if (data.userId !== playerId) {
        console.log('ChessGame: This is opponent move, updating board');
        setGame((currentGame) => {
          // Create a DEEP copy that preserves move history
          const gameCopy = new Chess();
          gameCopy.loadPgn(currentGame.pgn()); // Load full game history
          console.log('ChessGame: Current PGN:', currentGame.pgn());
          console.log('ChessGame: Current history length:', currentGame.history().length);
          try {
            gameCopy.move(data.move);
            console.log('ChessGame: New FEN after move:', gameCopy.fen());
            console.log('ChessGame: New history length:', gameCopy.history().length);
            console.log('ChessGame: Full history:', gameCopy.history());
            return gameCopy;
          } catch (error) {
            console.error('ChessGame: Error applying opponent move', error);
            return currentGame;
          }
        });
      } else {
        console.log('ChessGame: This is my own move broadcast, skipping update');
      }
      // Update turn state for everyone based on currentTurn from server
      setIsMyTurn(data.currentTurn === playerId);
    });

    // Listen for game end
    socket.on('game:ended', (data: any) => {
      setGameOver(true);
      const isWinner = data.winnerId === playerId;
      const isDraw = data.winnerId === null;
      
      setWinner(isWinner ? 'You' : isDraw ? 'Draw' : 'Opponent');
      
      // Update stats using functional update to avoid stale closure
      setGameStats((currentStats) => {
        let newStats = { ...currentStats };
        
        if (isWinner) {
          // You won
          newStats.wins = currentStats.wins + 1;
        } else if (isDraw) {
          // Draw
          newStats.draws = currentStats.draws + 1;
        } else {
          // You lost
          newStats.losses = currentStats.losses + 1;
        }
        
        // No localStorage - stats only persist within this session
        return newStats;
      });
    });

    // Listen for game reset
    socket.on('game:reset', (data: any) => {
      console.log('ChessGame: Game reset received', data);
      setGame(new Chess());
      setGameOver(false);
      setWinner(null);
      setSelectedSquare(null);
      setValidMoves([]);
      setCaptureSquares([]);
      setIsMyTurn(data.currentTurn === playerId);
    });

    // Listen for errors
    socket.on('game:error', (data: any) => {
      console.error('ChessGame: Game error from server:', data);
      setErrorModal({ title: 'Game error', message: `Game error: ${data.error}` });
    });

    return () => {
      socket.off('game:move');
      socket.off('game:ended');
      socket.off('game:reset');
      socket.off('game:error');
    };
  }, [socket, gameId, playerId]); // Removed 'game' from dependencies to prevent re-registering listeners

  function onSquareClick(square: string) {
    // If it's not my turn, do nothing
    if (!isMyTurn || gameOver) return;

    // If we have a piece selected and clicked on a valid move square, make the move
    if (selectedSquare && validMoves.includes(square)) {
      // Attempt to move the piece
      const moveResult = onDrop(selectedSquare, square);
      if (moveResult) {
        // Move was successful, clear selection
        setSelectedSquare(null);
        setValidMoves([]);
        setCaptureSquares([]);
      }
      return;
    }

    // Get the piece on the clicked square
  const piece = game.get(square as any);
    
    // If there's a piece and it's my color, select it
    if (piece && ((playerColor === 'white' && piece.color === 'w') || (playerColor === 'black' && piece.color === 'b'))) {
      setSelectedSquare(square);
      
      // Get all valid moves for this piece
  const moves = game.moves({ square: square as any, verbose: true });
      const destinations = moves.map((move: any) => move.to);
      const captures = moves.filter((m: any) => !!m.captured).map((m: any) => m.to);
      setValidMoves(destinations);
      setCaptureSquares(captures);
    } else {
      // Clicked on empty square or opponent's piece, deselect
      setSelectedSquare(null);
      setValidMoves([]);
      setCaptureSquares([]);
    }
  }

  function onDrop(sourceSquare: string, targetSquare: string) {
    if (!isMyTurn || gameOver) return false;

    // Create a DEEP copy that preserves move history
    const gameCopy = new Chess();
    gameCopy.loadPgn(game.pgn()); // Load full game history, not just position
    
    // Validate it's actually this player's turn based on color
    const currentTurn = gameCopy.turn(); // 'w' or 'b'
    const myTurn = playerColor === 'white' ? 'w' : 'b';
    if (currentTurn !== myTurn) return false;
    
    let move = null;

    try {
      move = gameCopy.move({
        from: sourceSquare,
        to: targetSquare,
        promotion: 'q' // always promote to queen for simplicity
      });
    } catch (error) {
      return false; // illegal move
    }

    if (move === null) return false;

    console.log('ChessGame: Made move locally, updating state');
    console.log('ChessGame: New FEN:', gameCopy.fen());
    console.log('ChessGame: New history length:', gameCopy.history().length);
    console.log('ChessGame: Full history:', gameCopy.history());
    
    setGame(gameCopy);
    setIsMyTurn(false);
    setSelectedSquare(null);
    setValidMoves([]);
    setCaptureSquares([]);

    // Send move to server
    if (socket) {
      console.log('ChessGame: Sending move to server', {
        gameId,
        move: { from: sourceSquare, to: targetSquare, promotion: 'q' },
        userId: playerId
      });
      socket.emit('game:move', {
        gameId,
        move: { from: sourceSquare, to: targetSquare, promotion: 'q' },
        userId: playerId
      });
    }

    // Check for game over
    if (gameCopy.isGameOver()) {
      setGameOver(true);
      if (gameCopy.isCheckmate()) {
        setWinner('You');
        // Don't update stats here - let game:ended listener handle it
        
        if (socket) {
          socket.emit('game:end', {
            gameId,
            winnerId: playerId,
            reason: 'checkmate'
          });
        }
      } else if (gameCopy.isDraw()) {
        setWinner('Draw');
        // Don't update stats here - let game:ended listener handle it
        
        if (socket) {
          socket.emit('game:end', {
            gameId,
            winnerId: null,
            reason: 'draw'
          });
        }
      }
    }

    return true;
  }

  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      gap: '20px',
      padding: '20px',
      backgroundColor: 'white',
      borderRadius: '12px',
      boxShadow: '0 4px 12px rgba(0, 0, 0, 0.1)'
    }}>
      {/* Header */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center'
      }}>
        <h2 style={{ 
          margin: 0, 
          fontSize: '24px',
          fontWeight: '700',
          color: '#1f2937'
        }}>
          ♟️ Chess
        </h2>
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
          <GameHeader
            isMyTurn={isMyTurn}
            gameOver={gameOver}
            winner={winner}
            onHelp={() => setShowHelp(true)}
            onSurrender={() => setShowSurrenderDialog(true)}
            onNewGame={() => {
              setGame(new Chess());
              setGameOver(false);
              setWinner(null);
              setSelectedSquare(null);
              setValidMoves([]);
              setIsMyTurn(playerColor === 'white');
              if (socket) socket.emit('game:new', { gameId });
            }}
          />
          
        </div>
      {/* Help Modal */}
      {showHelp && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.45)',
          zIndex: 2000,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}>
          <div style={{
            background: 'linear-gradient(135deg, #f9fafb 0%, #e0e7ef 100%)',
            borderRadius: '14px',
            boxShadow: '0 8px 32px rgba(0,0,0,0.18)',
            padding: '32px 28px',
            maxWidth: '480px',
            width: '100%',
            color: '#1e293b',
            position: 'relative',
            fontSize: '15px',
            lineHeight: '1.7'
          }}>
            <button
              style={{
                position: 'absolute',
                top: 12,
                right: 16,
                background: 'none',
                border: 'none',
                fontSize: '22px',
                color: '#64748b',
                cursor: 'pointer',
                fontWeight: 700
              }}
              onClick={() => setShowHelp(false)}
              aria-label="Close Help"
            >
              ×
            </button>
            <h2 style={{ fontSize: '20px', fontWeight: 700, margin: '0 0 12px 0', color: '#1e40af' }}>Chess Rules</h2>
            <ul style={{ paddingLeft: 18, margin: 0 }}>
              <li><b>Goal:</b> Checkmate your opponent's king.</li>
              <li><b>Turns:</b> Players alternate turns, moving one piece per turn.</li>
              <li><b>Check:</b> You may not leave your king in check.</li>
              <li><b>Draw:</b> The game can end in a draw by stalemate, insufficient material, threefold repetition, or the fifty-move rule.</li>
            </ul>
            <h3 style={{ fontSize: '16px', fontWeight: 600, margin: '18px 0 6px 0', color: '#1e40af' }}>Piece Movements</h3>
            <ul style={{ paddingLeft: 18, margin: 0, fontSize: '14px' }}>
              <li><b>King:</b> Moves 1 square in any direction. Castling allowed if not in check and path is clear.</li>
              <li><b>Queen:</b> Moves any number of squares in any direction.</li>
              <li><b>Rook:</b> Moves any number of squares horizontally or vertically.</li>
              <li><b>Bishop:</b> Moves any number of squares diagonally.</li>
              <li><b>Knight:</b> Moves in an L-shape: 2 squares in one direction, then 1 square perpendicular.</li>
              <li><b>Pawn:</b> Moves forward 1 square (2 on first move), captures diagonally, promotes on 8th rank, en passant allowed.</li>
            </ul>
            <div style={{ marginTop: 18, fontSize: '13px', color: '#64748b' }}>
              For more details, see <a href="https://en.wikipedia.org/wiki/Chess" target="_blank" rel="noopener noreferrer" style={{ color: '#2563eb', textDecoration: 'underline' }}>Wikipedia: Chess</a>.
            </div>
          </div>
        </div>
      )}
      </div>

      {/* Main content: Board + Moves side by side */}
        <div style={{
        display: 'flex',
        gap: '20px',
        alignItems: 'flex-start',
        flexDirection: isMobile ? 'column' : 'row'
      }}>
        {/* Chess Board */}
        <div style={{ 
          flex: isMobile ? '1 1 auto' : `0 0 ${boardWidth}px`,
          opacity: gameOver ? 0.6 : 1,
          transition: 'opacity 0.3s'
        }}>
            <Chessboard
            position={game.fen()}
            onPieceDrop={onDrop}
            onSquareClick={onSquareClick}
            boardWidth={boardWidth}
            boardOrientation={playerColor}
            arePiecesDraggable={!gameOver}
            customBoardStyle={{
              borderRadius: '8px',
              boxShadow: '0 2px 8px rgba(0, 0, 0, 0.15)'
            }}
            customSquareStyles={{
              // Selected square highlight (yellow) — remove red border here so only target squares show capture
              ...(selectedSquare ? { [selectedSquare]: { backgroundColor: 'rgba(255, 255, 0, 0.4)' } } : {}),
              ...validMoves.reduce((acc, square) => {
                acc[square] = {
                  background: 'radial-gradient(circle, rgba(34, 197, 94, 0.5) 25%, transparent 25%)',
                  borderRadius: '50%'
                };
                return acc;
              }, {} as Record<string, any>)
              ,
              // Capture indicators: red ring for squares that hold a capturable opponent piece
              ...captureSquares.reduce((acc, square) => {
                acc[square] = {
                  // Stronger darker red circle for capture targets — center is solid dark red
                  // Use same color family for center and ring so the outer ring matches the solid center dot
                  // Brighter ring for capture targets — stronger center plus luminous outer ring and faint border
                  background: 'radial-gradient(circle, rgba(190, 18, 60, 1) 12%, rgba(239, 68, 68, 0.98) 22%, rgba(239, 68, 68, 0.85) 34%, transparent 34%)',
                  borderRadius: '50%',
                  border: '2px solid rgba(239, 68, 68, 0.9)',
                  boxShadow: '0 0 0 12px rgba(239, 68, 68, 0.28)',
                  animation: 'pulse 1.5s ease-in-out infinite'
                };
                return acc;
              }, {} as Record<string, any>)
            }}
          />
        </div>

        {/* Moves Panel */}
          <div style={{
          flex: 1,
          minWidth: '250px',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
            height: isMobile ? 'auto' : `${boardWidth}px`,
          paddingBottom: '10px'
        }}>
          {/* Game Stats */}
          <div style={{
            padding: '15px',
            backgroundColor: '#f9fafb',
            borderRadius: '8px',
            border: '1px solid #e5e7eb'
          }}>
            <h3 style={{
              margin: '0 0 10px 0',
              fontSize: '14px',
              fontWeight: '600',
              color: '#374151',
              textAlign: 'center'
            }}>
              Your Record
            </h3>
            <div style={{
              display: 'flex',
              justifyContent: 'space-around',
              gap: '8px'
            }}>
              <div style={{
                flex: 1,
                textAlign: 'center',
                padding: '8px',
                backgroundColor: '#dcfce7',
                borderRadius: '6px',
                border: '1px solid #86efac'
              }}>
                <div style={{ fontSize: '20px', fontWeight: '700', color: '#16a34a' }}>
                  {gameStats.wins}
                </div>
                <div style={{ fontSize: '11px', color: '#15803d', fontWeight: '600' }}>
                  Wins
                </div>
              </div>
              <div style={{
                flex: 1,
                textAlign: 'center',
                padding: '8px',
                backgroundColor: '#fef3c7',
                borderRadius: '6px',
                border: '1px solid #fde047'
              }}>
                <div style={{ fontSize: '20px', fontWeight: '700', color: '#ca8a04' }}>
                  {gameStats.draws}
                </div>
                <div style={{ fontSize: '11px', color: '#a16207', fontWeight: '600' }}>
                  Draws
                </div>
              </div>
              <div style={{
                flex: 1,
                textAlign: 'center',
                padding: '8px',
                backgroundColor: '#fee2e2',
                borderRadius: '6px',
                border: '1px solid #fca5a5'
              }}>
                <div style={{ fontSize: '20px', fontWeight: '700', color: '#dc2626' }}>
                  {gameStats.losses}
                </div>
                <div style={{ fontSize: '11px', color: '#b91c1c', fontWeight: '600' }}>
                  Losses
                </div>
              </div>
            </div>
          </div>

          {/* Move Count */}
          <div style={{
            padding: '12px',
            backgroundColor: '#f3f4f6',
            borderRadius: '8px',
            fontSize: '14px',
            fontWeight: '600',
            color: '#374151',
            textAlign: 'center'
          }}>
            Move #{Math.ceil(game.history().length / 2)} • {game.history().length} total
          </div>

          {/* Check Warning */}
          {game.isCheck() && !gameOver && (
            <div style={{
              padding: '12px',
              backgroundColor: '#fef3c7',
              border: '2px solid #f59e0b',
              borderRadius: '8px',
              fontWeight: '600',
              color: '#92400e',
              fontSize: '14px',
              textAlign: 'center'
            }}>
              ⚠️ Check!
            </div>
          )}

          {/* Checkmate Banner */}
          {gameOver && game.isCheckmate() && (
            <div style={{
              padding: '12px',
              backgroundColor: winner === 'You' ? '#dcfce7' : '#fee2e2',
              border: winner === 'You' ? '2px solid #16a34a' : '2px solid #dc2626',
              borderRadius: '8px',
              fontWeight: '600',
              color: winner === 'You' ? '#166534' : '#991b1b',
              fontSize: '14px',
              textAlign: 'center'
            }}>
              {winner === 'You' ? '👑 Checkmate! You won!' : '☠️ Checkmate! You lost!'}
            </div>
          )}

          {/* Moves List */}
          <div className="chess-move-list" style={{
            background: 'linear-gradient(135deg, #f1f5f9 0%, #e0e7ef 100%)',
            borderRadius: '10px',
            padding: '14px',
            flex: 1,
            overflowY: 'auto',
            border: '1.5px solid #c7d2fe',
            boxShadow: '0 2px 8px rgba(59, 130, 246, 0.07)'
          }}>
            <h3 style={{
              margin: '0 0 12px 0',
              fontSize: '15px',
              fontWeight: '700',
              color: '#1e40af',
              letterSpacing: '0.01em',
              textShadow: '0 1px 2px #e0e7ef'
            }}>
              Move History <span style={{ color: '#64748b', fontWeight: 500 }}>({game.history().length} moves)</span>
            </h3>
            {game.history().length === 0 ? (
              <p style={{ 
                margin: 0, 
                fontSize: '13px', 
                color: '#9ca3af',
                textAlign: 'center',
                padding: '20px 0'
              }}>
                No moves yet
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {(() => {
                  const moves = game.history();
                  const pairedMoves = [];
                  for (let i = 0; i < moves.length; i += 2) {
                    pairedMoves.push({
                      number: Math.floor(i / 2) + 1,
                      white: moves[i],
                      black: moves[i + 1] || null
                    });
                  }
                  return pairedMoves.map((pair, index) => {
                    const isLast = index === pairedMoves.length - 1;
                    return (
                      <div key={index} style={{
                        display: 'flex',
                        alignItems: 'center',
                        padding: isLast ? '7px 10px' : '6px 8px',
                        background: isLast ? 'linear-gradient(90deg, #dbeafe 60%, #f1f5f9 100%)' : 'white',
                        borderRadius: '5px',
                        fontSize: '13px',
                        fontFamily: 'monospace',
                        border: isLast ? '1.5px solid #3b82f6' : '1px solid #e5e7eb',
                        boxShadow: isLast ? '0 2px 8px #3b82f622' : undefined,
                        fontWeight: isLast ? 700 : 500,
                        color: isLast ? '#1e40af' : '#1f2937',
                        transition: 'all 0.2s'
                      }}>
                        <span style={{ 
                          fontWeight: '600', 
                          color: '#64748b',
                          minWidth: '30px'
                        }}>
                          {pair.number}.
                        </span>
                        <span style={{ color: isLast ? '#1e40af' : '#1f2937', fontWeight: isLast ? 700 : 500, minWidth: '60px' }}>
                          {pair.white}
                        </span>
                        {pair.black && (
                          <span style={{ color: isLast ? '#1e40af' : '#1f2937', fontWeight: isLast ? 700 : 500, marginLeft: '12px' }}>
                            {pair.black}
                          </span>
                        )}
                      </div>
                    );
                  });
                })()}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Surrender Confirmation Dialog */}
      <ConfirmModal
        visible={showSurrenderDialog}
        title={'Surrender Game'}
        titleIcon={FlagIcon}
        message={'Are you sure you want to surrender? This will count as a loss and your opponent will win the game.'}
        confirmLabel={'Surrender'}
        cancelLabel={'Cancel'}
        confirmColor={'red'}
        onCancel={() => setShowSurrenderDialog(false)}
        onConfirm={() => {
          setShowSurrenderDialog(false);
          if (socket) {
            socket.emit('game:surrender', { gameId, playerId });
          }
        }}
      />
      {errorModal && (
        <InfoModal visible={true} title={errorModal.title} message={errorModal.message} okLabel={'OK'} onOk={() => setErrorModal(null)} />
      )}
    </div>
  );
}
