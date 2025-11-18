import React, { useState, useEffect } from 'react';
import { io, Socket } from 'socket.io-client';
import ConfirmModal from '../components/ConfirmModal';
import InfoModal from '../components/InfoModal';

interface GameSelectorProps {
  sessionId: string;
  currentUserId: number;
  otherParticipantId: number;
  otherParticipantName: string;
  onGameStart: (gameId: string | number, gameType: string, isMyTurn: boolean, playerId?: number) => void;
}

interface Game {
  id: string;
  name: string;
  icon: string;
}

interface GameRequest {
  requestId: number;
  from: number;
  fromName: string;
  gameType: string;
  gameName: string;
  sessionId: string;
}

const WS_BASE = window.__WS_BASE__ || 'ws://localhost:8080/ws';

export function GameSelector({
  sessionId,
  currentUserId,
  otherParticipantId,
  otherParticipantName,
  onGameStart
}: GameSelectorProps) {
  const [games, setGames] = useState<Game[]>([]);
  const [showGameMenu, setShowGameMenu] = useState(false);
  const [gameRequest, setGameRequest] = useState<GameRequest | null>(null);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [requestSent, setRequestSent] = useState(false);
  const [declinedModal, setDeclinedModal] = useState<{ visible: boolean; message?: string } | null>(null);
  const [errorModal, setErrorModal] = useState<{ message?: string } | null>(null);

  useEffect(() => {
    // Fetch available games
    const token = localStorage.getItem('access');
    fetch('/api/game/available', {
      headers: { 'Authorization': `Bearer ${token}` }
    })
      .then(res => res.json())
        .then(data => {
          // Remove unfinished games from the selection list
          const filtered = (data.games || []).filter((g: Game) => g.name !== 'Congkak' && g.name !== 'Carrom');
          setGames(filtered);
        })
      .catch(err => console.error('Error fetching games:', err));

    // Connect to game WebSocket through gateway
    const gameWsUrl = window.location.origin.replace('http', 'ws');
    console.log('Connecting to game WebSocket:', gameWsUrl + '/ws/game');
    
    const gameSocket = io(gameWsUrl, {
      path: '/ws/game/socket.io',
      transports: ['websocket'],
      auth: { token: localStorage.getItem('access') }
    });

    gameSocket.on('connect', () => {
      console.log('Connected to game service');
      gameSocket.emit('join:user', currentUserId);
    });

    // Listen for game requests
    gameSocket.on('game:request', (data: GameRequest) => {
      console.log('Received game request:', data);
      setGameRequest(data);
    });

    // Listen for game start
    gameSocket.on('game:started', (data: any) => {
      console.log('Game started:', data);
      setGameRequest(null);
      setRequestSent(false);
      onGameStart(data.gameId, data.gameType, data.yourTurn, data.playerId);
    });

    // Listen for game declined
    gameSocket.on('game:declined', (data: any) => {
      console.log('Game declined:', data);
      setRequestSent(false);
      setDeclinedModal({ visible: true, message: `${otherParticipantName} declined your game request.` });
    });

    setSocket(gameSocket);

    return () => {
      gameSocket.disconnect();
    };
  }, [currentUserId, otherParticipantName, onGameStart]);

  const sendGameRequest = async (gameType: string) => {
    const token = localStorage.getItem('access');
    try {
      const response = await fetch('/api/game/request', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          sessionId,
          gameType,
          toUserId: otherParticipantId
        })
      });

      if (response.ok) {
        setRequestSent(true);
        setShowGameMenu(false);
        console.log('Game request sent');
      }
    } catch (err) {
      console.error('Error sending game request:', err);
      setErrorModal({ message: 'Failed to send game request' });
    }
  };

  const respondToGameRequest = async (response: 'accept' | 'decline') => {
    if (!gameRequest) return;

    const token = localStorage.getItem('access');
    try {
      const res = await fetch('/api/game/respond', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          requestId: gameRequest.requestId,
          response
        })
      });

      if (res.ok) {
        if (response === 'decline') {
          setGameRequest(null);
        }
        // If accepted, game:started event will be received
      }
    } catch (err) {
      console.error('Error responding to game request:', err);
      setErrorModal({ message: 'Failed to respond to game request' });
    }
  };

  return (
    <>
      {/* Game Menu Button */}
      <button
        onClick={() => setShowGameMenu(!showGameMenu)}
        disabled={requestSent}
        className='btn'
        style={{
          padding: '10px 20px',
          fontSize: '15px',
          opacity: requestSent ? 0.6 : 1,
          cursor: requestSent ? 'not-allowed' : 'pointer',
          display: 'flex',
          alignItems: 'center',
          gap: '8px'
        }}
      >
        🎮 {requestSent ? 'Request Sent...' : 'Play Game'}
      </button>

      {/* Game Selection Menu */}
      {showGameMenu && (
        <div style={{
          position: 'fixed',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          backgroundColor: 'white',
          borderRadius: '12px',
          padding: '24px',
          boxShadow: '0 10px 40px rgba(0, 0, 0, 0.3)',
          zIndex: 1000,
          minWidth: '400px'
        }}>
          <h3 style={{ 
            margin: '0 0 20px 0', 
            fontSize: '24px',
            fontWeight: '700',
            color: '#1f2937'
          }}>
            Select a Game
          </h3>
          <div style={{ 
            display: 'grid', 
            gridTemplateColumns: 'repeat(2, 1fr)',
            gap: '12px',
            marginBottom: '20px'
          }}>
            {games.map(game => (
              <button
                key={game.id}
                onClick={() => sendGameRequest(game.id)}
                style={{
                  padding: '16px',
                  background: 'linear-gradient(135deg, #f3f4f6 0%, #e5e7eb 100%)',
                  border: '2px solid #d1d5db',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  fontSize: '14px',
                  fontWeight: '600',
                  color: '#374151',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '8px',
                  transition: 'all 0.2s'
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.transform = 'translateY(-2px)';
                  e.currentTarget.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.1)';
                  e.currentTarget.style.borderColor = '#8b5cf6';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.transform = 'translateY(0)';
                  e.currentTarget.style.boxShadow = 'none';
                  e.currentTarget.style.borderColor = '#d1d5db';
                }}
              >
                <span style={{ fontSize: '32px' }}>{game.icon}</span>
                <span>{game.name}</span>
              </button>
            ))}
          </div>
          <button
            onClick={() => setShowGameMenu(false)}
            style={{
              width: '100%',
              padding: '12px',
              background: '#ef4444',
              color: 'white',
              border: 'none',
              borderRadius: '6px',
              cursor: 'pointer',
              fontWeight: '600'
            }}
          >
            Cancel
          </button>
        </div>
      )}

      {errorModal && (
        <InfoModal visible={true} title={'Error'} message={errorModal.message} okLabel={'OK'} onOk={() => setErrorModal(null)} />
      )}

      {/* Declined modal */}
      {declinedModal && declinedModal.visible && (
        <InfoModal visible={true} title={'Request Declined'} message={declinedModal.message} okLabel={'OK'} onOk={() => setDeclinedModal(null)} />
      )}

      {/* Incoming Game Request Modal */}
      {gameRequest && (
        <div style={{
          position: 'fixed',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          backgroundColor: 'white',
          borderRadius: '12px',
          padding: '32px',
          boxShadow: '0 10px 40px rgba(0, 0, 0, 0.3)',
          zIndex: 1000,
          minWidth: '400px',
          textAlign: 'center'
        }}>
          <div style={{ fontSize: '48px', marginBottom: '16px' }}>🎮</div>
          <h3 style={{ 
            margin: '0 0 12px 0', 
            fontSize: '22px',
            fontWeight: '700',
            color: '#1f2937'
          }}>
            Game Request
          </h3>
          <p style={{ 
            fontSize: '16px', 
            color: '#6b7280',
            marginBottom: '24px',
            lineHeight: '1.5'
          }}>
            <strong>{gameRequest.fromName}</strong> would like to play <strong>{gameRequest.gameName}</strong> with you.
          </p>
          <div style={{ display: 'flex', gap: '12px' }}>
            <button
              onClick={() => respondToGameRequest('accept')}
              style={{
                flex: 1,
                padding: '14px',
                background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                color: 'white',
                border: 'none',
                borderRadius: '8px',
                cursor: 'pointer',
                fontWeight: '600',
                fontSize: '16px',
                boxShadow: '0 4px 12px rgba(16, 185, 129, 0.3)'
              }}
            >
              ✓ Accept
            </button>
            <button
              onClick={() => respondToGameRequest('decline')}
              style={{
                flex: 1,
                padding: '14px',
                background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
                color: 'white',
                border: 'none',
                borderRadius: '8px',
                cursor: 'pointer',
                fontWeight: '600',
                fontSize: '16px',
                boxShadow: '0 4px 12px rgba(239, 68, 68, 0.3)'
              }}
            >
              ✕ Decline
            </button>
          </div>
        </div>
      )}

      {/* Background overlay when modals are open */}
      {(showGameMenu || gameRequest) && (
        <div
          onClick={() => {
            setShowGameMenu(false);
            if (gameRequest) {
              respondToGameRequest('decline');
            }
          }}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.5)',
            zIndex: 999
          }}
        />
      )}
    </>
  );
}
