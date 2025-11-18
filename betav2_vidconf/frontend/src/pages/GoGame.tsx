import React, { useState, useEffect } from 'react';
import RecordCard from '../components/RecordCard';
import GameOutcomeBanner from '../components/GameOutcomeBanner';
import ConfirmModal, { FlagIcon } from '../components/ConfirmModal';
import GameHeader from '../components/GameHeader';
import { Socket } from 'socket.io-client';

interface GoGameProps {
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

interface Territory {
    black: number;
    white: number;
}

export function GoGame({ gameId, socket, isPlayerTurn: initialTurn, playerId, playerColor }: GoGameProps) {
    const BOARD_SIZE = 19;
    const [board, setBoard] = useState<Board>(Array(BOARD_SIZE).fill(null).map(() => Array(BOARD_SIZE).fill(null)));
    const [isMyTurn, setIsMyTurn] = useState(initialTurn);
    const [gameOver, setGameOver] = useState(false);
    const [winner, setWinner] = useState<'black' | 'white' | 'draw' | null>(null);
    const [showSurrenderDialog, setShowSurrenderDialog] = useState(false);
    const [gameStats, setGameStats] = useState<GameStats>({ wins: 0, draws: 0, losses: 0 });
    const [captures, setCaptures] = useState<Territory>({ black: 0, white: 0 });
    const [moveHistory, setMoveHistory] = useState<Array<{notation:string, color: 'black'|'white'}>>([]);
    const [hoverPos, setHoverPos] = useState<[number, number] | null>(null);
    const [windowWidth, setWindowWidth] = useState<number>(typeof window !== 'undefined' ? window.innerWidth : 1200);
    const onResize = () => setWindowWidth(window.innerWidth);
    const [passCount, setPassCount] = useState(0);
    const [showHelp, setShowHelp] = useState(false);

    useEffect(() => {
        if (!socket) return;

        socket.on('game:move', (data: any) => {
            if (data.gameId === gameId) {
                // Only update board for opponent's moves
                if (data.playerId !== playerId) {
                        if (data.pass) {
                        setPassCount(prev => prev + 1);
                        if (passCount + 1 >= 2) {
                            // Both players passed, end game
                            calculateWinner();
                        }
                        } else {
                        const { row, col, color, captures: newCaptures } = data;
                        setBoard(prevBoard => {
                            const newBoard = prevBoard.map(r => [...r]);
                            newBoard[row][col] = color;
                            // Remove captured stones
                            if (newCaptures) {
                                newCaptures.forEach(([r, c]: [number, number]) => {
                                    newBoard[r][c] = null;
                                });
                                // update capture counts for the player who performed the move
                                if (newCaptures.length > 0 && data.color) {
                                    setCaptures(prev => ({
                                        ...prev,
                                        [data.color === 'black' ? 'black' : 'white']: prev[data.color === 'black' ? 'black' : 'white'] + newCaptures.length
                                    }));
                                }
                            }
                            return newBoard;
                        });
                        setPassCount(0);
                    }
                }
            }
        });

        socket.on('game:ended', (data: any) => {
            if (data.gameId === gameId) {
                setGameOver(true);
                setWinner(data.winner);
                setGameStats(currentStats => {
                    const newStats = { ...currentStats };
                    if (data.winner === 'draw') {
                        newStats.draws++;
                    } else if (data.winner === playerColor) {
                        newStats.wins++;
                    } else {
                        newStats.losses++;
                    }
                    return newStats;
                });
            }
        });

        socket.on('game:reset', (data: any) => {
            if (data.gameId === gameId) {
                setBoard(Array(BOARD_SIZE).fill(null).map(() => Array(BOARD_SIZE).fill(null)));
                setGameOver(false);
                setWinner(null);
                setIsMyTurn(data.yourTurn);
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

    const getGroup = (board: Board, row: number, col: number): [number, number][] => {
        const color = board[row][col];
        if (!color) return [];
        
        const group: [number, number][] = [];
        const visited = new Set<string>();
        const queue: [number, number][] = [[row, col]];

        while (queue.length > 0) {
            const [r, c] = queue.shift()!;
            const key = `${r},${c}`;
            if (visited.has(key)) continue;
            visited.add(key);
            group.push([r, c]);

            const directions = [[0, 1], [1, 0], [0, -1], [-1, 0]];
            directions.forEach(([dx, dy]) => {
                const newRow = r + dx;
                const newCol = c + dy;
                if (newRow >= 0 && newRow < BOARD_SIZE && newCol >= 0 && newCol < BOARD_SIZE) {
                    if (board[newRow][newCol] === color && !visited.has(`${newRow},${newCol}`)) {
                        queue.push([newRow, newCol]);
                    }
                }
            });
        }

        return group;
    };

    const findCapturedStones = (board: Board, row: number, col: number): [number, number][] => {
        const captured: [number, number][] = [];
        const directions = [[0, 1], [1, 0], [0, -1], [-1, 0]];
        for (const [dx, dy] of directions) {
            const newRow = row + dx;
            const newCol = col + dy;
            if (newRow >= 0 && newRow < BOARD_SIZE && newCol >= 0 && newCol < BOARD_SIZE) {
                const neighborColor = board[newRow][newCol];
                if (neighborColor && neighborColor !== board[row][col]) {
                    const group = getGroup(board, newRow, newCol);
                    if (!hasLiberties(board, group)) {
                        captured.push(...group);
                    }
                }
            }
        }
        return captured;
    };

    const hasLiberties = (board: Board, group: [number, number][]): boolean => {
        const directions = [[0, 1], [1, 0], [0, -1], [-1, 0]];
        
        for (const [row, col] of group) {
            for (const [dx, dy] of directions) {
                const newRow = row + dx;
                const newCol = col + dy;
                if (newRow >= 0 && newRow < BOARD_SIZE && newCol >= 0 && newCol < BOARD_SIZE) {
                    if (board[newRow][newCol] === null) return true;
                }
            }
        }
        return false;
    };

    const handleCellClick = (row: number, col: number) => {
        if (!isMyTurn || gameOver || board[row][col] !== null || !socket) return;

        const newBoard = board.map(r => [...r]);
        newBoard[row][col] = playerColor;

        const captured = findCapturedStones(newBoard, row, col);

        // Remove captured stones
        captured.forEach(([r, c]) => {
            newBoard[r][c] = null;
        });

        // Update local capture stats: this move captured stones of the opponent
        if (captured.length > 0) {
            setCaptures(prev => ({
                ...prev,
                [playerColor === 'black' ? 'black' : 'white']: prev[playerColor === 'black' ? 'black' : 'white'] + captured.length
            }));
        }

        setBoard(newBoard);
        setPassCount(0);

        socket.emit('game:move', {
            gameId,
            playerId,
            row,
            col,
            color: playerColor,
            captures: captured,
            pass: false
        });

        const localNotation = formatMove(row, col, playerColor);
        setMoveHistory(prev => prev[prev.length - 1]?.notation === localNotation ? prev : [...prev, { notation: localNotation, color: playerColor }]);

        setIsMyTurn(false);
    };

    const handlePass = () => {
        if (!isMyTurn || gameOver || !socket) return;

        const newPassCount = passCount + 1;
        setPassCount(newPassCount);

        socket.emit('game:move', {
            gameId,
            playerId,
            pass: true
        });

        const notation = `Pass`;
        setMoveHistory(prev => prev[prev.length - 1]?.notation === notation ? prev : [...prev, { notation, color: playerColor }]);

        if (newPassCount >= 2) {
            calculateWinner();
        } else {
            setIsMyTurn(false);
        }
    };

    const calculateWinner = () => {
        // Simplified scoring - just count stones
        let blackCount = 0;
        let whiteCount = 0;
        
        board.forEach(row => {
            row.forEach(cell => {
                if (cell === 'black') blackCount++;
                if (cell === 'white') whiteCount++;
            });
        });

        const winner = blackCount > whiteCount ? 'black' : whiteCount > blackCount ? 'white' : 'draw';
        setGameOver(true);
        setWinner(winner);

        if (socket) {
            socket.emit('game:end', { gameId, winner });
        }
    };

    // Render helpers — avoid complex IIFEs inside JSX so esbuild doesn't misinterpret nested braces
    const renderGridLines = () => {
        const lines: JSX.Element[] = [];
        const numLines = BOARD_SIZE; // 19
        // Compute cell size so the grid always fits inside the rectWidth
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

        // add star points (hoshi) for 19x19
        const starPoints = [3, 9, 15];
        starPoints.forEach((sx) => {
            starPoints.forEach((sy) => {
                const cx = baseX + sx * cellSize;
                const cy = baseY + sy * cellSize;
                lines.push(<circle key={`star-${sx}-${sy}`} cx={cx} cy={cy} r={3} fill="#8b6f47" />);
            });
        });
        return lines;
    };

    const renderTiles = () => {
        const tiles: JSX.Element[] = [];
        const numLines = BOARD_SIZE; // 19
        const cellSize = Math.floor(rectWidth / (numLines - 1));
        const gridWidth = (numLines - 1) * cellSize;
        const baseX = 12 + Math.round((rectWidth - gridWidth) / 2);
        const baseY = 12 + Math.round((rectWidth - gridWidth) / 2);
        const stoneSize = 22;

        for (let r = 0; r < BOARD_SIZE; r++) {
            for (let c = 0; c < BOARD_SIZE; c++) {
                const x = baseX + c * cellSize;
                const y = baseY + r * cellSize;
                const cell = board[r][c];
                const clickable = isMyTurn && !gameOver && cell === null;
                tiles.push(
                    <div key={`tile-${r}-${c}`} onClick={() => handleCellClick(r, c)} onMouseEnter={() => setHoverPos([r,c])} onMouseLeave={() => setHoverPos(null)} style={{ position: 'absolute', left: x - stoneSize / 2, top: y - stoneSize / 2, width: stoneSize, height: stoneSize, display: 'flex', justifyContent: 'center', alignItems: 'center', cursor: clickable ? 'pointer' : 'default' }}>
                        {cell && (
                            <div style={{ width: stoneSize, height: stoneSize, borderRadius: '50%', backgroundColor: cell === 'black' ? '#000' : '#fff', border: cell === 'white' ? '1px solid #333' : 'none', boxShadow: '0 1px 3px rgba(0,0,0,0.3)' }} />
                        )}
                        {!cell && hoverPos && hoverPos[0] === r && hoverPos[1] === c && isMyTurn && !gameOver ? (
                            <div style={{ width: stoneSize, height: stoneSize, borderRadius: '50%', backgroundColor: playerColor === 'black' ? 'rgba(0,0,0,0.25)' : 'rgba(255,255,255,0.85)', border: playerColor === 'white' ? '1px solid rgba(0,0,0,0.15)' : 'none', boxShadow: '0 2px 6px rgba(0,0,0,0.12)', opacity: 0.9, pointerEvents: 'none' }} />
                        ) : null}
                    </div>
                );
            }
        }
        return tiles;
    };

    const renderCoordinates = () => {
        const coordEls: JSX.Element[] = [];
        const letters = 'ABCDEFGHIJKLMNOPQRS'.split('');
        const numLines = BOARD_SIZE;
        const cellSize = Math.floor(rectWidth / (numLines - 1));
        const gridWidth = (numLines - 1) * cellSize;
        const baseX = 12 + Math.round((rectWidth - gridWidth) / 2);
        const baseY = 12 + Math.round((rectWidth - gridWidth) / 2);

        for (let c = 0; c < numLines; c++) {
            const x = baseX + c * cellSize;
                // columns: nudge characters slightly upward for a tighter fit beneath the grid
                coordEls.push(
                    <div key={`col-bottom-${c}`} style={{ position: 'absolute', left: x, top: baseY + gridWidth + 12, fontSize: 12, color: '#374151', pointerEvents: 'none', transform: 'translateX(-50%)' }}>{letters[c]}</div>
                );
        }
        for (let r = 0; r < numLines; r++) {
            const y = baseY + r * cellSize;
            // rows: move numbers slightly left so they sit closer to the grid
            // Show row numbers in a right gutter: outside the gridlines but inside the board rectangle
            // Keep them inside the rect area so they don't leak outside the board background.
            const gutterOffset = Math.max(12, Math.round(cellSize / 2)); // padding to move them outside gridlines
            const candidateLeft = baseX + gridWidth + gutterOffset;
            const boardRight = 12 + rectWidth; // section right edge
            // Clamp the left so the numbers are OUTSIDE the gridlines but INSIDE the board rectangle
            // Nudge the numbers a few pixels to the right so they don't touch the gridline.
            const minLeft = baseX + gridWidth + 9; // ensure numbers are to the right of the last grid line (nudge +3px)
            const maxLeft = boardRight - 6; // keep inside board with a small margin
            const numberLeft = Math.max(minLeft, Math.min(candidateLeft, maxLeft));
            coordEls.push(
                <div key={`row-right-${r}`} style={{ position: 'absolute', left: numberLeft, top: y, fontSize: 12, color: '#374151', pointerEvents: 'none', transform: 'translateY(-50%)' }}>{r + 1}</div>
            );
        }

        return coordEls;
    };

    const handleNewGame = () => {
        if (!socket) return;
        socket.emit('game:new', { gameId, playerId });
    };

    const handleSurrender = () => {
        if (!socket) return;
        socket.emit('game:surrender', { gameId, playerId });
        setShowSurrenderDialog(false);
    };

    const isMobile = windowWidth < 900;
    // Keep Go board consistent with Gomoku UI: slightly larger
    const boardWidth = isMobile ? Math.max(320, Math.min(420, windowWidth - 160)) : 468;
    // reduce reserved width for the right panel to make the Go board bigger
    const adjustedBoardWidth = Math.min(boardWidth, Math.max(240, windowWidth - 280));
    const rectWidth = adjustedBoardWidth - 24;
    const outerPadding = 20;
    const boardOuterHeight = adjustedBoardWidth + outerPadding * 2;

    // Convert (row,col) -> label like 'H6' (columns A-S, rows 1-19)
    const formatMove = (row: number, col: number, color?: string) => {
        const letters = 'ABCDEFGHIJKLMNOPQRS'.split('');
        const letter = letters[col] ?? '?';
        const number = row + 1;
        return `${letter}${number}`;
    };

    // Restore full Go UI with helpers so esbuild doesn't choke on complex inline IIFEs
    return (
        <div style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '20px',
            padding: '20px',
            backgroundColor: 'white',
            borderRadius: '12px',
            boxShadow: '0 4px 12px rgba(0, 0, 0, 0.06)',
            height: '100%',
            overflow: 'auto'
        }}>
            {/* Header with game info and stats */}
            <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                width: '100%'
            }}>
                <div>
                    <h2 style={{
                        margin: 0,
                        fontSize: '24px',
                        fontWeight: '700',
                        color: '#1f2937'
                    }}>Go (Weiqi)</h2>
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
                    {/* Header record box removed; stats are in the right panel like Gomoku */}
                    </div>
            </div>

            {/* Right side panel */}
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
                            <defs>
                                <filter id="boardShadowGo" x="-20%" y="-20%" width="150%" height="150%">
                                    <feDropShadow dx="0" dy="6" stdDeviation="18" floodColor="#000" floodOpacity="0.08"/>
                                </filter>
                            </defs>
                            <rect x={12} y={12} width={rectWidth} height={rectWidth} rx={8} fill="#d4a574" stroke="#8b6f47" strokeWidth={2} filter="url(#boardShadowGo)" />
                            {renderGridLines()}
                        </svg>

                        {renderTiles()}
                        {renderCoordinates()}
                    </div>
                </div>

                    {/* Game Controls */}
                    <div style={{
                        display: 'flex',
                        gap: '10px',
                        marginTop: '20px'
                    }}>
                        <button
                            onClick={handlePass}
                            disabled={gameOver || !isMyTurn}
                            style={{
                                padding: '10px 20px',
                                backgroundColor: (!gameOver && isMyTurn) ? '#ff9800' : '#555',
                                color: (!gameOver && isMyTurn) ? 'white' : '#888',
                                border: 'none',
                                borderRadius: '5px',
                                cursor: (!gameOver && isMyTurn) ? 'pointer' : 'not-allowed',
                                fontSize: '14px',
                                fontWeight: 'bold'
                            }}
                        >
                            Pass
                        </button>
                    </div>

                    <GameOutcomeBanner isGameOver={gameOver} isWinner={!!winner && winner === playerColor} isDraw={winner === 'draw'} />
                </div>

                {/* Move history + records */}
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
                    <div style={{
                        padding: '10px',
                        backgroundColor: '#f9fafb',
                        borderRadius: '8px',
                        border: '1px solid #e5e7eb'
                    }}>
                        <h3 style={{ margin: '0 0 10px 0', fontSize: '14px', fontWeight: 600, color: '#374151', textAlign: 'center'}}>Your Record</h3>
                        <div style={{ display: 'flex', gap: '8px', justifyContent: 'space-around' }}>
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
                    <div style={{ padding: '8px 12px', backgroundColor: '#f9fafb', borderRadius: '8px', border: '1px solid #e5e7eb' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: '60px' }}>
                                <div style={{ fontWeight:700, fontSize: '16px' }}>{captures.black}</div>
                                <div style={{ fontSize:10, color:'#374151' }}>Black</div>
                            </div>
                            <div style={{ textAlign: 'center', flex: 1, fontSize: 13, fontWeight: 600, color: '#374151' }}>Captures</div>
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: '60px' }}>
                                <div style={{ fontWeight:700, fontSize: '16px' }}>{captures.white}</div>
                                <div style={{ fontSize:10, color:'#374151' }}>White</div>
                            </div>
                        </div>
                    </div>
                    <div style={{ padding: '8px', backgroundColor: '#f3f4f6', borderRadius: '8px', fontSize: '14px', fontWeight: '600', color: '#374151', textAlign: 'center' }}>
                        Move #{Math.ceil(moveHistory.length / 2)} - {moveHistory.length} total
                    </div>

                    {/* Inline color-coded Move History (Gomoku-style) */}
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
                    if (socket) socket.emit('game:surrender', { gameId, playerId });
                }}
            />
        </div>
    );
}
