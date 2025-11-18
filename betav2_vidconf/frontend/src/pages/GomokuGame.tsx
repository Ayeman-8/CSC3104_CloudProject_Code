import React, { useState, useEffect } from 'react';
import RecordCard from '../components/RecordCard';
import GameHeader from '../components/GameHeader';
import GameOutcomeBanner from '../components/GameOutcomeBanner';
import ConfirmModal, { FlagIcon } from '../components/ConfirmModal';
import { Socket } from 'socket.io-client';

interface GomokuGameProps {
    gameId: string | number;
    socket: Socket | null;
    isPlayerTurn: boolean;
    playerId: number;
    playerColor: 'black' | 'white';
}

type Cell = 'black' | 'white' | null;
type Board = Cell[][];

interface GameStats {
    wins: number;
    draws: number;
    losses: number;
}

export function GomokuGame({ gameId, socket, isPlayerTurn: initialTurn, playerId, playerColor }: GomokuGameProps) {
    const BOARD_SIZE = 15;
    const [board, setBoard] = useState<Board>(Array(BOARD_SIZE).fill(null).map(() => Array(BOARD_SIZE).fill(null)));
    const [isMyTurn, setIsMyTurn] = useState(initialTurn);
    const [gameOver, setGameOver] = useState(false);
    const [winner, setWinner] = useState<'black' | 'white' | 'draw' | null>(null);
    const [showSurrenderDialog, setShowSurrenderDialog] = useState(false);
    const [gameStats, setGameStats] = useState<GameStats>({ wins: 0, draws: 0, losses: 0 });
    const [moveHistory, setMoveHistory] = useState<Array<{notation:string, color: 'black'|'white'}>>([]);
    const [hoverPos, setHoverPos] = useState<[number, number] | null>(null);
    const [windowWidth, setWindowWidth] = useState<number>(typeof window !== 'undefined' ? window.innerWidth : 1200);
    const [showHelp, setShowHelp] = useState(false);

    const onResize = () => setWindowWidth(window.innerWidth);

    useEffect(() => {
        if (!socket) return;

        socket.on('game:move', (data: any) => {
            if (data.gameId === gameId) {
                if (data.playerId !== playerId) {
                    const { row, col, color } = data;
                    setBoard(prev => {
                        const next = prev.map(r => [...r]);
                        next[row][col] = color;
                        return next;
                    });
                    setIsMyTurn(true);
                }

                if (data.row !== undefined && data.col !== undefined) {
                    const notation = `${'ABCDEFGHIJKLMNO'.split('')[data.col] || '?'}${data.row + 1}`;
                    setMoveHistory(prev => prev[prev.length - 1]?.notation === notation ? prev : [...prev, { notation, color: data.color }]);
                }
            }
        });

        socket.on('game:ended', (data: any) => {
            if (data.gameId === gameId) {
                setGameOver(true);
                setWinner(data.winner || null);
            }
        });

        socket.on('game:reset', (data: any) => {
            if (data.gameId === gameId) {
                setBoard(Array(BOARD_SIZE).fill(null).map(() => Array(BOARD_SIZE).fill(null)));
                setMoveHistory([]);
                setGameOver(false);
                setWinner(null);
            }
        });

        window.addEventListener('resize', onResize);

        return () => {
            socket.off('game:move');
            socket.off('game:ended');
            socket.off('game:reset');
            window.removeEventListener('resize', onResize);
        };
    }, [socket, gameId, playerId, playerColor]);

    const isMobile = windowWidth < 900;
    // Slightly increase Gomoku board size and keep responsive behavior
    const boardWidth = isMobile ? Math.max(320, Math.min(420, windowWidth - 160)) : 468;
    // Adjust board width to leave space for the right panel if the overall container is narrow
    // match Go: reduce reserved width for right panel so the board grows
    const adjustedBoardWidth = Math.min(boardWidth, Math.max(240, windowWidth - 280));
    const rectWidth = adjustedBoardWidth - 24; // inner grid area inside padding
    const outerPadding = 20; // the board container uses 20px padding top/bottom
    const boardOuterHeight = adjustedBoardWidth + outerPadding * 2; // used to size sidebar to match board outer dims

    // Helper render functions to avoid inline IIFEs inside JSX (esbuild-friendly)
    const renderGridLines = () => {
        const lines: JSX.Element[] = [];
        const numLines = BOARD_SIZE; // 15
        // Compute cell size to always fit the grid within rectWidth
        const cellSize = Math.floor(rectWidth / (numLines - 1));
        const gridWidth = (numLines - 1) * cellSize;
        const baseX = 12 + Math.round((rectWidth - gridWidth) / 2);
        const baseY = 12 + Math.round((rectWidth - gridWidth) / 2);
        for (let i = 0; i < numLines; i++) {
            const x = baseX + i * cellSize;
            lines.push(<line key={`v-${i}`} x1={x} y1={baseY} x2={x} y2={baseY + gridWidth} stroke="#8b6f47" strokeWidth={1.2} />);
            const y = baseY + i * cellSize;
            lines.push(<line key={`h-${i}`} x1={baseX} y1={y} x2={baseX + gridWidth} y2={y} stroke="#8b6f47" strokeWidth={1.2} />);
        }
        return lines;
    };

    const renderTiles = () => {
        const tiles: JSX.Element[] = [];
        const numLines = BOARD_SIZE; // 15
        const cellSize = Math.floor(rectWidth / (numLines - 1));
        const gridWidth = (numLines - 1) * cellSize;
        const baseX = 12 + Math.round((rectWidth - gridWidth) / 2);
        const baseY = 12 + Math.round((rectWidth - gridWidth) / 2);
        const stoneSize = Math.max(18, Math.round(cellSize * 0.85));
        for (let r = 0; r < BOARD_SIZE; r++) {
            for (let c = 0; c < BOARD_SIZE; c++) {
                const x = baseX + c * cellSize;
                const y = baseY + r * cellSize;
                const cell = board[r][c];
                const clickable = isMyTurn && !gameOver && cell === null;
                tiles.push(
                    <div key={`tile-${r}-${c}`} onClick={() => handleCellClick(r, c)} onMouseEnter={() => setHoverPos([r,c])} onMouseLeave={() => setHoverPos(null)} style={{ position: 'absolute', left: x - stoneSize/2, top: y - stoneSize/2, width: stoneSize, height: stoneSize, display: 'flex', justifyContent: 'center', alignItems: 'center', cursor: clickable ? 'pointer' : 'default' }}>
                        {cell ? (
                            <div style={{ width: stoneSize, height: stoneSize, borderRadius: '50%', backgroundColor: cell === 'black' ? '#000' : '#fff', border: cell === 'white' ? '1px solid #333' : 'none', boxShadow: '0 2px 4px rgba(0,0,0,0.3)' }} />
                        ) : hoverPos && hoverPos[0] === r && hoverPos[1] === c ? (
                            
                            <div style={{ width: stoneSize, height: stoneSize, borderRadius: '50%', backgroundColor: playerColor === 'black' ? 'rgba(0,0,0,0.25)' : 'rgba(255,255,255,0.8)', border: playerColor === 'white' ? '1px solid rgba(0,0,0,0.15)' : 'none', boxShadow: '0 2px 6px rgba(0,0,0,0.12)', opacity: 0.8 }} />
                        ) : null}
                    </div>
                );
            }
        }
        return tiles;
    };

    const renderCoordinates = () => {
        const coordEls: JSX.Element[] = [];
        const letters = 'ABCDEFGHIJKLMNO'.split('');
        const numLines = BOARD_SIZE;
        // Compute cell size to always fit the grid within rectWidth
        const cellSize = Math.floor(rectWidth / (numLines - 1));
        const gridWidth = (numLines - 1) * cellSize;
        const baseX = 12 + Math.round((rectWidth - gridWidth) / 2);
        const baseY = 12 + Math.round((rectWidth - gridWidth) / 2);

        // Bottom letters: push further down so there is more space between grid and numbers/letters
        for (let c = 0; c < numLines; c++) {
            const x = baseX + c * cellSize;
                coordEls.push(
                    <div key={`col-bottom-${c}`} style={{ position: 'absolute', left: x, top: baseY + gridWidth + 12, fontSize: 12, color: '#374151', pointerEvents: 'none', transform: 'translateX(-50%)' }}>{letters[c]}</div>
                );
        }
        // Right numbers
        for (let r = 0; r < numLines; r++) {
            const y = baseY + r * cellSize;
            // Show row numbers in a right gutter: outside the gridlines but inside the board rectangle
            const gutterOffset = Math.max(12, Math.round(cellSize / 2));
            const candidateLeft = baseX + gridWidth + gutterOffset;
            const boardRight = 12 + rectWidth; // right edge of board rect
            // Move 2-3px further right so labels don't appear to touch the grid lines
            const minLeft = baseX + gridWidth + 9;
            const maxLeft = boardRight - 6;
            const numberLeft = Math.max(minLeft, Math.min(candidateLeft, maxLeft));
            coordEls.push(
                <div key={`row-right-${r}`} style={{ position: 'absolute', left: numberLeft, top: y, fontSize: 12, color: '#374151', pointerEvents: 'none', transform: 'translateY(-50%)' }}>{r + 1}</div>
            );
        }
        return coordEls;
    };

    // Convert (row,col) -> label like 'G7' (columns A-O and rows 1-15)
    const formatMove = (row: number, col: number, color?: string) => {
        const letters = 'ABCDEFGHIJKLMNO'.split('');
        const letter = letters[col] ?? '?';
        const number = row + 1; // human-readable row
        // We no longer include the glyph in the notation because we show the stone icon separately in the list.
        return `${letter}${number}`;
    };

    const checkWinner = (board: Board, row: number, col: number, color: Cell): boolean => {
        if (!color) return false;

        const directions = [
            [0, 1],   // horizontal
            [1, 0],   // vertical
            [1, 1],   // diagonal (principal)
            [1, -1]   // diagonal (counter-diagonal)
        ];

        for (const [dx, dy] of directions) {
            let count = 1;
            
            // Check positive direction
            for (let i = 1; i < 5; i++) {
                const newRow = row + dx * i;
                const newCol = col + dy * i;
                if (newRow < 0 || newRow >= BOARD_SIZE || newCol < 0 || newCol >= BOARD_SIZE) break;
                if (board[newRow][newCol] !== color) break;
                count++;
            }
            
            // Check negative direction
            for (let i = 1; i < 5; i++) {
                const newRow = row - dx * i;
                const newCol = col - dy * i;
                if (newRow < 0 || newRow >= BOARD_SIZE || newCol < 0 || newCol >= BOARD_SIZE) break;
                if (board[newRow][newCol] !== color) break;
                count++;
            }
            
            if (count >= 5) return true;
        }
        
        return false;
    };

    const handleCellClick = (row: number, col: number) => {
        if (!isMyTurn || gameOver || board[row][col] !== null || !socket) return;

        const newBoard = board.map(r => [...r]);
        newBoard[row][col] = playerColor;
        setBoard(newBoard);

        const hasWinner = checkWinner(newBoard, row, col, playerColor);

        socket.emit('game:move', {
            gameId,
            playerId,
            row,
            col,
            color: playerColor,
            hasWinner
        });

        const localNotation = formatMove(row, col, playerColor);
        setMoveHistory(prev => prev[prev.length - 1]?.notation === localNotation ? prev : [...prev, { notation: localNotation, color: playerColor }]);

        if (hasWinner) {
            setGameOver(true);
            setWinner(playerColor);
        } else {
            setIsMyTurn(false);
        }
    };

    const handleNewGame = () => {
        if (!socket) return;
        // Reset board locally so the starter cannot be duplicated across clients.
        setBoard(Array(BOARD_SIZE).fill(null).map(() => Array(BOARD_SIZE).fill(null)));
        setGameOver(false);
        setWinner(null);
        setMoveHistory([]);
        // For Gomoku black typically starts — make that explicit locally.
        setIsMyTurn(playerColor === 'black');
        socket.emit('game:new', { gameId, playerId });
    };

    const handleSurrender = () => {
        if (!socket) return;
        socket.emit('game:surrender', { gameId, playerId });
        setShowSurrenderDialog(false);
    };

    return (
        <div style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '20px',
            padding: '20px',
            backgroundColor: 'white',
            borderRadius: '12px',
            boxShadow: '0 4px 12px rgba(0, 0, 0, 0.06)'
        }}>
            {/* Header with game info and stats */}
            <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center'
            }}>
                <div>
                    <h2 style={{
                        margin: 0,
                        fontSize: '24px',
                        fontWeight: '700',
                        color: '#1f2937'
                    }}>Gomoku</h2>
                    <p style={{ color: '#6b7280', margin: 0, fontSize: '14px' }}>
                        You are: <span style={{ 
                            color: playerColor === 'black' ? '#111827' : '#374151',
                            fontWeight: 'bold'
                        }}>{playerColor === 'black' ? '⚫ Black' : '⚪ White'}</span>
                    </p>
                </div>
                <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                    <GameHeader
                        isMyTurn={isMyTurn}
                        gameOver={gameOver}
                        winner={winner}
                        isWinner={!!winner && winner === playerColor}
                        onHelp={() => setShowHelp(true)}
                        onSurrender={() => setShowSurrenderDialog(true)}
                        onNewGame={handleNewGame}
                        showSurrender={true}
                    />
                </div>
            </div>

            {/* Main content: Board + Moves side by side (match Chess layout) */}
                <div style={{
                display: 'flex',
                gap: '20px',
                    alignItems: 'flex-start',
                    justifyContent: 'flex-start',
                    paddingLeft: 0,
                flexDirection: isMobile ? 'column' : 'row'
            }}>
                {/* Game Board */}
                <div style={{
                    flex: isMobile ? '1 1 auto' : `0 0 ${adjustedBoardWidth}px`,
                    marginLeft: 0,
                    alignSelf: 'flex-start'
                }}>
                    <div style={{
                        display: 'inline-block',
                        backgroundColor: '#d4a574',
                        padding: '20px',
                        borderRadius: '8px',
                        boxShadow: '0 4px 6px rgba(0,0,0,0.3)'
                    }}>
                            <div style={{ position: 'relative', width: `${adjustedBoardWidth}px`, height: `${adjustedBoardWidth}px`, borderRadius: '8px' }}>
                                <svg width={adjustedBoardWidth} height={adjustedBoardWidth}>
                                    <rect x={12} y={12} width={rectWidth} height={rectWidth} rx={8} fill="#d4a574" stroke="#8b6f47" strokeWidth={2} />
                                    {renderGridLines()}
                                </svg>

                                {renderTiles()}

                                {renderCoordinates()}
                            </div>
                        </div>
                    </div>

                {/* Moves panel */}
                <div style={{
                    flex: 1,
                    minWidth: '200px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                    height: isMobile ? 'auto' : `${boardOuterHeight}px`,
                    paddingBottom: '10px',
                    minHeight: 0
                }}>
                    {/* Use the exact Chess-style "Your Record" layout */}
                    <div style={{
                        padding: '10px',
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
                                padding: '6px',
                                backgroundColor: '#dcfce7',
                                borderRadius: '6px',
                                border: '1px solid #86efac'
                            }}>
                                <div style={{ fontSize: '18px', fontWeight: '700', color: '#16a34a' }}>{gameStats.wins}</div>
                                <div style={{ fontSize: '10px', color: '#15803d', fontWeight: 600 }}>Wins</div>
                            </div>
                            <div style={{
                                flex: 1,
                                textAlign: 'center',
                                padding: '6px',
                                backgroundColor: '#fef3c7',
                                borderRadius: '6px',
                                border: '1px solid #fde047'
                            }}>
                                <div style={{ fontSize: '18px', fontWeight: '700', color: '#ca8a04' }}>{gameStats.draws}</div>
                                <div style={{ fontSize: '10px', color: '#a16207', fontWeight: 600 }}>Draws</div>
                            </div>
                            <div style={{
                                flex: 1,
                                textAlign: 'center',
                                padding: '6px',
                                backgroundColor: '#fee2e2',
                                borderRadius: '6px',
                                border: '1px solid #fca5a5'
                            }}>
                                <div style={{ fontSize: '18px', fontWeight: '700', color: '#dc2626' }}>{gameStats.losses}</div>
                                <div style={{ fontSize: '10px', color: '#b91c1c', fontWeight: 600 }}>Losses</div>
                            </div>
                        </div>
                    </div>
                    <div style={{ padding: '8px', backgroundColor: '#f3f4f6', borderRadius: '8px', fontSize: '14px', fontWeight: '600', color: '#374151', textAlign: 'center' }}>
                        Move #{Math.ceil(moveHistory.length / 2)} - {moveHistory.length} total
                    </div>

                    {/* Move History (color-coded entries, extends to bottom) */}
                    <div className="chess-move-list" style={{
                        flex: 1,
                        padding: '15px',
                        paddingBottom: '12px',
                        backgroundColor: '#f9fafb',
                        borderRadius: '8px',
                        border: '1px solid #e5e7eb',
                        display: 'flex',
                        flexDirection: 'column',
                        minHeight: 0
                    }}>
                        <h3 style={{ margin: '0 0 10px 0', fontSize: 14, fontWeight: 600, color: '#374151' }}>
                            Move History ({moveHistory.length} moves)
                        </h3>
                        {moveHistory.length === 0 ? (
                            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#9ca3af', fontSize: '13px', paddingBottom: '12px' }}>No moves yet</div>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', overflowY: 'auto', flex: 1 }}>
                                {moveHistory.map((m, i) => {
                                    const isBlack = m.color === 'black';
                                    const isLatest = i === moveHistory.length - 1;
                                    // Background colors: gentle tint per color; latest has stronger tint
                                    const bg = isLatest ? (isBlack ? '#e5e7eb' : '#fef3f3') : (isBlack ? '#f9fafb' : '#fff');
                                    const border = isLatest ? (isBlack ? '#94a3b8' : '#fca5a5') : (isBlack ? '#e5e7eb' : '#e5e7eb');
                                    return (
                                        <div key={i} style={{ height: '48px', display: 'flex', alignItems: 'center', padding: '8px 10px', background: bg, borderRadius: 6, fontSize: 13, color: '#1f2937', border: `1px solid ${border}` }}>
                                            <span style={{ fontWeight: 600, color: '#6b7280', marginRight: 8 }}>{i + 1}.</span>
                                            <span style={{ width: 18, height: 18, borderRadius: '50%', background: isBlack ? '#000' : '#fff', border: isBlack ? 'none' : '1px solid #333', marginRight: 10 }} />
                                            <span>{m.notation}</span>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* bottom game controls are not used; top GameHeader handles them */}


            {/* remove bottom outcome banner - header already shows winner/loser in the top */}

            {/* Surrender Confirmation Dialog (use shared ConfirmModal) */}
            <ConfirmModal
                visible={showSurrenderDialog}
                title={'Surrender Game?'}
                titleIcon={FlagIcon}
                message={'Are you sure you want to surrender? This will count as a loss.'}
                confirmLabel={'Surrender'}
                cancelLabel={'Cancel'}
                confirmColor={'red'}
                onCancel={() => setShowSurrenderDialog(false)}
                onConfirm={() => {
                    setShowSurrenderDialog(false);
                    handleSurrender();
                }}
            />
        </div>
    );
}
