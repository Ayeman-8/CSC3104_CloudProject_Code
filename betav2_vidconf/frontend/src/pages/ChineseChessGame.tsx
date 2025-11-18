import React, { useState, useEffect } from 'react';
import GameHeader from '../components/GameHeader';
import ConfirmModal, { FlagIcon } from '../components/ConfirmModal';
import { Socket } from 'socket.io-client';

// Add keyframe animation for capture indicator and some UI helpers (scrollbar, hover effects)
const styleSheet = document.createElement('style');
styleSheet.textContent = `
    @keyframes pulse {
        0%, 100% {
            transform: scale(1);
            opacity: 0.8;
        }
        50% {
            transform: scale(1.1);
            opacity: 1;
        }
    }

    /* Custom scrollbar for move history */
    .chess-move-list::-webkit-scrollbar {
        width: 10px;
    }
    .chess-move-list::-webkit-scrollbar-track {
        background: transparent;
        border-radius: 6px;
    }
    .chess-move-list::-webkit-scrollbar-thumb {
        background: rgba(0,0,0,0.12);
        border-radius: 6px;
    }

    /* Hover / elevation for pieces */
    .chess-board-piece {
        transition: transform 160ms ease, box-shadow 160ms ease;
        will-change: transform;
    }
    .chess-board-piece:hover {
        transform: translateY(-4px) scale(1.03);
        box-shadow: 0 10px 24px rgba(0,0,0,0.22);
    }

    /* Move list backgrounds helpers (fallback for non-inline styling) */
    .move-red { background-color: #fef2f2; }
    .move-black { background-color: #f9fafb; }
`;
if (!document.head.querySelector('style[data-xiangqi]')) {
    styleSheet.setAttribute('data-xiangqi', 'true');
    document.head.appendChild(styleSheet);
}

interface ChineseChessGameProps {
    gameId: string | number;
    socket: Socket | null;
    isPlayerTurn: boolean;
    playerId: number;
    playerColor: 'red' | 'black';
}

type PieceType = 'general' | 'advisor' | 'elephant' | 'horse' | 'chariot' | 'cannon' | 'soldier';
type PieceColor = 'red' | 'black';

interface Piece {
    type: PieceType;
    color: PieceColor;
}

type Cell = Piece | null;
type Board = Cell[][];

interface GameStats {
    wins: number;
    draws: number;
    losses: number;
}

const PIECE_SYMBOLS: Record<PieceType, { red: string; black: string }> = {
    general: { red: '帥', black: '將' },
    advisor: { red: '仕', black: '士' },
    elephant: { red: '相', black: '象' },
    horse: { red: '傌', black: '馬' },
    chariot: { red: '俥', black: '車' },
    cannon: { red: '炮', black: '砲' },
    soldier: { red: '兵', black: '卒' }
};

export function ChineseChessGame({ gameId, socket, isPlayerTurn: initialTurn, playerId, playerColor }: ChineseChessGameProps) {
    const [showHelp, setShowHelp] = useState(false);
    const [board, setBoard] = useState<Board>(initializeBoard());
    const [selectedPos, setSelectedPos] = useState<[number, number] | null>(null);
    const [validMoves, setValidMoves] = useState<[number, number][]>([]);
    const [moveHistory, setMoveHistory] = useState<string[]>([]);
    const [isMyTurn, setIsMyTurn] = useState(initialTurn);
    const [gameOver, setGameOver] = useState(false);
    const [winner, setWinner] = useState<'red' | 'black' | 'draw' | null>(null);
    const [showSurrenderDialog, setShowSurrenderDialog] = useState(false);
    const [gameStats, setGameStats] = useState<GameStats>({ wins: 0, draws: 0, losses: 0 });

    function initializeBoard(): Board {
        const board: Board = Array(10).fill(null).map(() => Array(9).fill(null));
        
        // Black pieces (top)
        board[0][0] = { type: 'chariot', color: 'black' };
        board[0][1] = { type: 'horse', color: 'black' };
        board[0][2] = { type: 'elephant', color: 'black' };
        board[0][3] = { type: 'advisor', color: 'black' };
        board[0][4] = { type: 'general', color: 'black' };
        board[0][5] = { type: 'advisor', color: 'black' };
        board[0][6] = { type: 'elephant', color: 'black' };
        board[0][7] = { type: 'horse', color: 'black' };
        board[0][8] = { type: 'chariot', color: 'black' };
        board[2][1] = { type: 'cannon', color: 'black' };
        board[2][7] = { type: 'cannon', color: 'black' };
        for (let i = 0; i < 9; i += 2) {
            board[3][i] = { type: 'soldier', color: 'black' };
        }

        // Red pieces (bottom)
        board[9][0] = { type: 'chariot', color: 'red' };
        board[9][1] = { type: 'horse', color: 'red' };
        board[9][2] = { type: 'elephant', color: 'red' };
        board[9][3] = { type: 'advisor', color: 'red' };
        board[9][4] = { type: 'general', color: 'red' };
        board[9][5] = { type: 'advisor', color: 'red' };
        board[9][6] = { type: 'elephant', color: 'red' };
        board[9][7] = { type: 'horse', color: 'red' };
        board[9][8] = { type: 'chariot', color: 'red' };
        board[7][1] = { type: 'cannon', color: 'red' };
        board[7][7] = { type: 'cannon', color: 'red' };
        for (let i = 0; i < 9; i += 2) {
            board[6][i] = { type: 'soldier', color: 'red' };
        }

        return board;
    }

    function getValidMoves(row: number, col: number, piece: Piece, currentBoard: Board): [number, number][] {
        const moves: [number, number][] = [];
        const { type, color } = piece;

        switch (type) {
            case 'general':
                // Can only move within palace (3x3 area)
                const palaceRows = color === 'red' ? [7, 8, 9] : [0, 1, 2];
                const palaceCols = [3, 4, 5];
                const genDirections = [[0, 1], [0, -1], [1, 0], [-1, 0]];
                for (const [dr, dc] of genDirections) {
                    const newRow = row + dr;
                    const newCol = col + dc;
                    if (palaceRows.includes(newRow) && palaceCols.includes(newCol)) {
                        const target = currentBoard[newRow][newCol];
                        if (!target || target.color !== color) {
                            moves.push([newRow, newCol]);
                        }
                    }
                }
                break;

            case 'advisor':
                // Diagonal moves within palace
                const advPalaceRows = color === 'red' ? [7, 8, 9] : [0, 1, 2];
                const advPalaceCols = [3, 4, 5];
                const advDirections = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
                for (const [dr, dc] of advDirections) {
                    const newRow = row + dr;
                    const newCol = col + dc;
                    if (advPalaceRows.includes(newRow) && advPalaceCols.includes(newCol)) {
                        const target = currentBoard[newRow][newCol];
                        if (!target || target.color !== color) {
                            moves.push([newRow, newCol]);
                        }
                    }
                }
                break;

            case 'elephant':
                // Diagonal 2 steps, cannot cross river
                const elephantRows = color === 'red' ? [5, 6, 7, 8, 9] : [0, 1, 2, 3, 4];
                const eleDirections = [[2, 2], [2, -2], [-2, 2], [-2, -2]];
                for (const [dr, dc] of eleDirections) {
                    const newRow = row + dr;
                    const newCol = col + dc;
                    const blockRow = row + dr / 2;
                    const blockCol = col + dc / 2;
                    if (newRow >= 0 && newRow < 10 && newCol >= 0 && newCol < 9 &&
                        elephantRows.includes(newRow) &&
                        !currentBoard[blockRow][blockCol]) {
                        const target = currentBoard[newRow][newCol];
                        if (!target || target.color !== color) {
                            moves.push([newRow, newCol]);
                        }
                    }
                }
                break;

            case 'horse':
                // L-shaped moves
                const horseDirections = [
                    [2, 1, 1, 0], [2, -1, 1, 0], [-2, 1, -1, 0], [-2, -1, -1, 0],
                    [1, 2, 0, 1], [1, -2, 0, -1], [-1, 2, 0, 1], [-1, -2, 0, -1]
                ];
                for (const [dr, dc, blockR, blockC] of horseDirections) {
                    const newRow = row + dr;
                    const newCol = col + dc;
                    const blockRow = row + blockR;
                    const blockCol = col + blockC;
                    if (newRow >= 0 && newRow < 10 && newCol >= 0 && newCol < 9 &&
                        !currentBoard[blockRow][blockCol]) {
                        const target = currentBoard[newRow][newCol];
                        if (!target || target.color !== color) {
                            moves.push([newRow, newCol]);
                        }
                    }
                }
                break;

            case 'chariot':
                // Straight lines any distance
                const charDirections = [[0, 1], [0, -1], [1, 0], [-1, 0]];
                for (const [dr, dc] of charDirections) {
                    for (let i = 1; i < 10; i++) {
                        const newRow = row + dr * i;
                        const newCol = col + dc * i;
                        if (newRow < 0 || newRow >= 10 || newCol < 0 || newCol >= 9) break;
                        const target = currentBoard[newRow][newCol];
                        if (target) {
                            if (target.color !== color) moves.push([newRow, newCol]);
                            break;
                        }
                        moves.push([newRow, newCol]);
                    }
                }
                break;

            case 'cannon':
                // Like chariot but must jump over one piece to capture
                const canDirections = [[0, 1], [0, -1], [1, 0], [-1, 0]];
                for (const [dr, dc] of canDirections) {
                    let jumped = false;
                    for (let i = 1; i < 10; i++) {
                        const newRow = row + dr * i;
                        const newCol = col + dc * i;
                        if (newRow < 0 || newRow >= 10 || newCol < 0 || newCol >= 9) break;
                        const target = currentBoard[newRow][newCol];
                        if (!jumped) {
                            if (target) {
                                jumped = true;
                            } else {
                                moves.push([newRow, newCol]);
                            }
                        } else {
                            if (target) {
                                if (target.color !== color) moves.push([newRow, newCol]);
                                break;
                            }
                        }
                    }
                }
                break;

            case 'soldier':
                // Forward only until crossing river, then can move sideways
                const forward = color === 'red' ? -1 : 1;
                const crossedRiver = color === 'red' ? row <= 4 : row >= 5;
                
                // Forward move
                const fwdRow = row + forward;
                if (fwdRow >= 0 && fwdRow < 10) {
                    const target = currentBoard[fwdRow][col];
                    if (!target || target.color !== color) {
                        moves.push([fwdRow, col]);
                    }
                }
                
                // Sideways moves if crossed river
                if (crossedRiver) {
                    for (const dc of [-1, 1]) {
                        const newCol = col + dc;
                        if (newCol >= 0 && newCol < 9) {
                            const target = currentBoard[row][newCol];
                            if (!target || target.color !== color) {
                                moves.push([row, newCol]);
                            }
                        }
                    }
                }
                break;
        }

        return moves;
    }

    function formatMove(fromRow: number, fromCol: number, toRow: number, toCol: number, piece: Piece): string {
        const pieceSymbols = {
            'general': piece.color === 'red' ? '帥' : '將',
            'advisor': piece.color === 'red' ? '仕' : '士',
            'elephant': piece.color === 'red' ? '相' : '象',
            'horse': piece.color === 'red' ? '傌' : '馬',
            'chariot': piece.color === 'red' ? '俥' : '車',
            'cannon': piece.color === 'red' ? '炮' : '砲',
            'soldier': piece.color === 'red' ? '兵' : '卒'
        };
        return `${pieceSymbols[piece.type]} ${String.fromCharCode(97 + fromCol)}${9 - fromRow} → ${String.fromCharCode(97 + toCol)}${9 - toRow}`;
    }

    useEffect(() => {
        if (!socket) return;

        socket.on('game:move', (data: any) => {
            if (data.gameId === gameId) {
                console.log('ChineseChess: Received move', data);
                console.log('ChineseChess: My playerId:', playerId);
                console.log('ChineseChess: Move by playerId:', data.playerId);
                console.log('ChineseChess: nextTurn from server:', data.nextTurn);
                console.log('ChineseChess: My color:', playerColor);
                
                // Only update board if this is the opponent's move
                if (data.playerId !== playerId) {
                    console.log('ChineseChess: This is opponent move, updating board');
                    const { fromRow, fromCol, toRow, toCol } = data;
                    setBoard(prevBoard => {
                        const newBoard = prevBoard.map(r => [...r]);
                        newBoard[toRow][toCol] = newBoard[fromRow][fromCol];
                        newBoard[fromRow][fromCol] = null;
                        return newBoard;
                    });
                    // Add opponent's move to history
                    if (data.moveNotation) {
                        setMoveHistory(prev => [...prev, data.moveNotation]);
                    }
                } else {
                    console.log('ChineseChess: This is my own move, skipping board update');
                }
                // Always update turn state
                const newIsMyTurn = data.nextTurn === playerId;
                console.log('ChineseChess: Setting isMyTurn to:', newIsMyTurn);
                setIsMyTurn(newIsMyTurn);
            }
        });

        socket.on('game:ended', (data: any) => {
            if (data.gameId === gameId) {
                console.log('ChineseChess: Game ended', { winner: data.winner, myColor: playerColor });
                setGameOver(true);
                setIsMyTurn(false); // Clear turn state when game ends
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
                console.log('ChineseChess: Game reset', { currentTurn: data.currentTurn, myPlayerId: playerId });
                setBoard(initializeBoard());
                setGameOver(false);
                setWinner(null);
                setSelectedPos(null);
                setValidMoves([]);
                setMoveHistory([]);
                // Determine if it's my turn based on currentTurn from server
                const isMyTurnNow = data.currentTurn === playerId;
                console.log('ChineseChess: Setting isMyTurn to:', isMyTurnNow);
                setIsMyTurn(isMyTurnNow);
            }
        });

        return () => {
            socket.off('game:move');
            socket.off('game:ended');
            socket.off('game:reset');
        };
    }, [socket, gameId, playerId, playerColor]);

    const isValidMove = (fromRow: number, fromCol: number, toRow: number, toCol: number, piece: Piece): boolean => {
        // Simplified validation - in production, implement full Xiangqi rules
        if (toRow < 0 || toRow >= 10 || toCol < 0 || toCol >= 9) return false;
        
        const targetPiece = board[toRow][toCol];
        if (targetPiece && targetPiece.color === piece.color) return false;

        // Basic movement rules (simplified)
        const rowDiff = Math.abs(toRow - fromRow);
        const colDiff = Math.abs(toCol - fromCol);

        switch (piece.type) {
            case 'general':
                // Must stay in palace (3x3 area)
                const inPalace = (toCol >= 3 && toCol <= 5) && 
                                ((piece.color === 'red' && toRow >= 7) || 
                                 (piece.color === 'black' && toRow <= 2));
                return inPalace && (rowDiff + colDiff === 1);
            
            case 'advisor':
                // Diagonal moves in palace
                return rowDiff === 1 && colDiff === 1;
            
            case 'soldier':
                // Move forward, can move sideways after crossing river
                if (piece.color === 'red') {
                    if (fromRow > 4) return toRow === fromRow - 1 && toCol === fromCol;
                    return (toRow === fromRow - 1 && toCol === fromCol) || 
                           (toRow === fromRow && colDiff === 1);
                } else {
                    if (fromRow < 5) return toRow === fromRow + 1 && toCol === fromCol;
                    return (toRow === fromRow + 1 && toCol === fromCol) || 
                           (toRow === fromRow && colDiff === 1);
                }
            
            default:
                // Simplified - allow any valid board move
                return true;
        }
    };

    const handleCellClick = (row: number, col: number) => {
        if (!isMyTurn || gameOver || !socket) return;

        const piece = board[row][col];

        if (selectedPos) {
            const [fromRow, fromCol] = selectedPos;
            const selectedPiece = board[fromRow][fromCol];

            // Check if clicked position is a valid move
            const isValid = validMoves.some(([r, c]) => r === row && c === col);

            if (selectedPiece && isValid) {
                const newBoard = board.map(r => [...r]);
                const capturedPiece = newBoard[row][col];
                newBoard[row][col] = selectedPiece;
                newBoard[fromRow][fromCol] = null;
                setBoard(newBoard);

                // Add to move history
                const moveNotation = formatMove(fromRow, fromCol, row, col, selectedPiece);
                setMoveHistory(prev => [...prev, moveNotation]);

                const hasWinner = capturedPiece?.type === 'general';

                console.log('ChineseChess: Sending move to server', {
                    gameId,
                    playerId,
                    fromRow,
                    fromCol,
                    toRow: row,
                    toCol: col,
                    hasWinner,
                    myColor: playerColor
                });

                socket.emit('game:move', {
                    gameId,
                    playerId,
                    fromRow,
                    fromCol,
                    toRow: row,
                    toCol: col,
                    hasWinner,
                    moveNotation
                });

                if (hasWinner) {
                    setGameOver(true);
                    setWinner(playerColor);
                } else {
                    setIsMyTurn(false);
                }
            }
            setSelectedPos(null);
            setValidMoves([]);
        } else if (piece && piece.color === playerColor) {
            setSelectedPos([row, col]);
            const moves = getValidMoves(row, col, piece, board);
            setValidMoves(moves);
        }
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

    // Board geometry and layout constants
    const rectX = 12, rectY = 12, rectW = 536, rectH = 596;
    const cellSize = 60;
    const numVerticalLines = 9; // columns
    const numHorizontalLines = 10; // rows
    const gridWidth = (numVerticalLines - 1) * cellSize;
    const gridHeight = (numHorizontalLines - 1) * cellSize;
    const baseX = rectX + Math.round((rectW - gridWidth) / 2);
    const baseY = rectY + Math.round((rectH - gridHeight) / 2);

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
                    🀄 Chinese Chess (Xiangqi)
                </h2>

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
            {/* Main content: Board + Sidebar */}
            
            <div style={{
                display: 'flex',
                gap: '20px',
                alignItems: 'flex-start'
            }}>
                {/* Chinese Chess Board - positioned on intersections */}
                <div style={{ position: 'relative', width: 560, height: 620, transform: playerColor === 'black' ? 'rotate(180deg)' : 'none' }}>
                    <svg width={560} height={620} viewBox="0 0 560 620" style={{ display: 'block' }}>
                        <defs>
                            <linearGradient id="boardGrad" x1="0" y1="0" x2="1" y2="1">
                                <stop offset="0%" stopColor="#f0e6d6" />
                                <stop offset="100%" stopColor="#d9c2a4" />
                            </linearGradient>
                            <filter id="boardShadow" x="-20%" y="-20%" width="150%" height="150%">
                                <feDropShadow dx="0" dy="6" stdDeviation="18" floodColor="#000" floodOpacity="0.08"/>
                            </filter>
                        </defs>
                        {/* Board background */}
                        <rect x={12} y={12} width={536} height={596} rx={12} fill="url(#boardGrad)" filter="url(#boardShadow)" stroke="#bba88a" strokeWidth={1} />
                        {/* Outer/inner grid lines */}
                        {[...Array(numHorizontalLines)].map((_, row) => {
                            const y = baseY + row * cellSize;
                            return (
                                <line key={`h-${row}`} x1={baseX} y1={y} x2={baseX + gridWidth} y2={y} stroke="#4a3820" strokeWidth={row === 0 || row === numHorizontalLines - 1 ? 2 : 1.2} />
                            );
                        })}

                        {/* Vertical lines with river gap between row4 and row5 */}
                        {[...Array(numVerticalLines)].map((_, col) => {
                            const x = baseX + col * cellSize;
                            return (
                                <g key={`v-${col}`}>
                                    <line x1={x} y1={baseY} x2={x} y2={baseY + 4 * cellSize} stroke="#4a3820" strokeWidth={1.2} />
                                    <line x1={x} y1={baseY + 5 * cellSize} x2={x} y2={baseY + gridHeight} stroke="#4a3820" strokeWidth={1.2} />
                                </g>
                            );
                        })}

                        {/* River text */}
                        <text
                            x={baseX + gridWidth / 2}
                            // Put the label in the gap between row 4 and 5: baseY + 4*cellSize + cellSize/2
                            y={baseY + 4 * cellSize + cellSize / 2}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fontSize={24}
                            fill="#4a3820"
                            fontWeight={700}
                            transform={playerColor === 'black' ? `rotate(180 ${baseX + gridWidth / 2} ${baseY + 4 * cellSize + cellSize/2})` : undefined}
                        >
                            楚河 • 漢界
                        </text>
                        {/* Palace diagonals - top palace */}
                        <line x1={baseX + 3 * cellSize} y1={baseY} x2={baseX + 5 * cellSize} y2={baseY + 2 * cellSize} stroke="#4a3820" strokeWidth="2" />
                        <line x1={baseX + 5 * cellSize} y1={baseY} x2={baseX + 3 * cellSize} y2={baseY + 2 * cellSize} stroke="#4a3820" strokeWidth="2" />
                        {/* Palace diagonals - bottom palace (mirror of top) */}
                        <line x1={baseX + 3 * cellSize} y1={baseY + 7 * cellSize} x2={baseX + 5 * cellSize} y2={baseY + 9 * cellSize} stroke="#4a3820" strokeWidth="2" />
                        <line x1={baseX + 5 * cellSize} y1={baseY + 7 * cellSize} x2={baseX + 3 * cellSize} y2={baseY + 9 * cellSize} stroke="#4a3820" strokeWidth="2" />

                        {/* Cannon/Horse position markers */}
                        {[
                            [1,2], [7,2], [0,3], [2,3], [4,3], [6,3], [8,3],
                            [1,7], [7,7], [0,6], [2,6], [4,6], [6,6], [8,6]
                        ].map(([col, row], idx) => {
                            const cx = baseX + col * cellSize;
                            const cy = baseY + row * cellSize;
                            return (
                                <g key={`marker${idx}`}>
                                    <line x1={cx-6} y1={cy-6} x2={cx-2} y2={cy-6} stroke="#4a3820" strokeWidth="1.5" />
                                    <line x1={cx-6} y1={cy-6} x2={cx-6} y2={cy-2} stroke="#4a3820" strokeWidth="1.5" />
                                    <line x1={cx+6} y1={cy-6} x2={cx+2} y2={cy-6} stroke="#4a3820" strokeWidth="1.5" />
                                    <line x1={cx+6} y1={cy-6} x2={cx+6} y2={cy-2} stroke="#4a3820" strokeWidth="1.5" />
                                    <line x1={cx-6} y1={cy+6} x2={cx-2} y2={cy+6} stroke="#4a3820" strokeWidth="1.5" />
                                    <line x1={cx-6} y1={cy+6} x2={cx-6} y2={cy+2} stroke="#4a3820" strokeWidth="1.5" />
                                    <line x1={cx+6} y1={cy+6} x2={cx+2} y2={cy+6} stroke="#4a3820" strokeWidth="1.5" />
                                    <line x1={cx+6} y1={cy+6} x2={cx+6} y2={cy+2} stroke="#4a3820" strokeWidth="1.5" />
                                </g>
                            );
                        })}
                    </svg>

                    {/* Overlay tiles (pieces and interactions) */}
                    {(() => {
                        const tiles: JSX.Element[] = [];
                        for (let r = 0; r < board.length; r++) {
                            for (let c = 0; c < board[r].length; c++) {
                                const piece = board[r][c];
                                const isSelected = selectedPos && selectedPos[0] === r && selectedPos[1] === c;
                                const isValidMove = validMoves.some(([rr, cc]) => rr === r && cc === c);
                                // Center pieces on SVG intersections - match grid lines at 20 + col*60
                                const x = baseX + c * cellSize;
                                const y = baseY + r * cellSize;

                                tiles.push(
                                    <div
                                        key={`tile-${r}-${c}`}
                                        onClick={() => handleCellClick(r, c)}
                                        style={{
                                            position: 'absolute',
                                            left: x - 25,
                                            top: y - 25,
                                            width: '50px',
                                            height: '50px',
                                            cursor: isMyTurn && !gameOver ? 'pointer' : 'default',
                                            display: 'flex',
                                            justifyContent: 'center',
                                            alignItems: 'center'
                                        }}
                                    >
                                        {/* Valid move indicator for empty squares */}
                                        {isValidMove && !piece && (
                                            <div style={{
                                                width: '20px',
                                                height: '20px',
                                                borderRadius: '50%',
                                                backgroundColor: 'rgba(34, 197, 94, 0.7)',
                                                boxShadow: '0 0 0 3px rgba(34, 197, 94, 0.2)',
                                                // controlled by board rotation, don't rotate per-piece
                                                transition: 'all 0.2s'
                                            }} />
                                        )}

                                        {/* Capture indicator - red ring with animation */}
                                        {isValidMove && piece && piece.color !== playerColor && (
                                            <>
                                                <div style={{
                                                    position: 'absolute',
                                                    width: '52px',
                                                    height: '52px',
                                                    borderRadius: '50%',
                                                    border: '4px solid rgba(239, 68, 68, 0.8)',
                                                    animation: 'pulse 1.5s ease-in-out infinite',
                                                    // no per-piece rotation; entire board flips for black players
                                                }} />
                                                <div style={{
                                                    position: 'absolute',
                                                    width: '48px',
                                                    height: '48px',
                                                    borderRadius: '50%',
                                                    border: '3px solid #ef4444',
                                                    // no per-piece rotation; entire board flips for black players
                                                    boxShadow: '0 0 8px rgba(239, 68, 68, 0.6)'
                                                }} />
                                                {[0, 90, 180, 270].map((angle, idx) => (
                                                    <div
                                                        key={idx}
                                                        style={{
                                                            position: 'absolute',
                                                            width: '8px',
                                                            height: '8px',
                                                            backgroundColor: '#ef4444',
                                                            borderRadius: '50%',
                                                                        transform: `rotate(${angle}deg) translateY(-28px)`,
                                                            boxShadow: '0 0 4px rgba(239, 68, 68, 0.8)'
                                                        }}
                                                    />
                                                ))}
                                            </>
                                        )}

                                        {/* Piece */}
                                        {piece && (
                                            <div className="chess-board-piece" style={{
                                                width: '46px',
                                                height: '46px',
                                                borderRadius: '50%',
                                                background: piece.color === 'red'
                                                    ? 'radial-gradient(circle at 30% 30%, #ff8888, #ff6b6b 40%, #e63946)'
                                                    : 'radial-gradient(circle at 30% 30%, #4a4a4a, #2d2d2d 40%, #1a1a1a)',
                                                border: isSelected
                                                    ? '3px solid #fbbf24'
                                                    : piece.color === 'red'
                                                        ? '2.5px solid #8b0000'
                                                        : '2.5px solid #000',
                                                display: 'flex',
                                                justifyContent: 'center',
                                                alignItems: 'center',
                                                fontSize: '24px',
                                                fontWeight: 'bold',
                                                color: '#fff',
                                                textShadow: '1px 1px 2px rgba(0,0,0,0.5)',
                                                boxShadow: isSelected
                                                    ? '0 4px 12px rgba(251, 191, 36, 0.5), inset 0 2px 4px rgba(255,255,255,0.2)'
                                                    : '0 3px 6px rgba(0,0,0,0.4), inset 0 2px 4px rgba(255,255,255,0.2)',
                                                // keep piece text upright when board is rotated
                                                transform: playerColor === 'black' ? 'rotate(180deg)' : 'none',
                                                transformOrigin: 'center center',
                                                transition: 'all 0.2s',
                                                cursor: isMyTurn && !gameOver ? 'pointer' : 'default'
                                            }}>
                                                {PIECE_SYMBOLS[piece.type][piece.color]}
                                            </div>
                                        )}
                                    </div>
                                );
                            }
                        }
                        return tiles;
                    })()}
                </div>

                {/* Sidebar with Stats and Move History */}
                <div style={{
                    flex: 1,
                    minWidth: '250px',
                    height: '620px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px'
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
                                <div style={{ fontSize: '11px', color: '#15803d', marginTop: '2px' }}>
                                    Wins
                                </div>
                            </div>
                            <div style={{
                                flex: 1,
                                textAlign: 'center',
                                padding: '8px',
                                backgroundColor: '#fef3c7',
                                borderRadius: '6px',
                                border: '1px solid #fcd34d'
                            }}>
                                <div style={{ fontSize: '20px', fontWeight: '700', color: '#ca8a04' }}>
                                    {gameStats.draws}
                                </div>
                                <div style={{ fontSize: '11px', color: '#a16207', marginTop: '2px' }}>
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
                                <div style={{ fontSize: '11px', color: '#b91c1c', marginTop: '2px' }}>
                                    Losses
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* removed duplicate How to Win banner (help is in header) */}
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
                        <h2 style={{ fontSize: '20px', fontWeight: 700, margin: '0 0 12px 0', color: '#1e40af' }}>Chinese Chess (Xiangqi) Rules</h2>
                        <ul style={{ paddingLeft: 18, margin: 0 }}>
                            <li><b>Goal:</b> Capture your opponent's General (帥/將).</li>
                            <li><b>Turns:</b> Players alternate turns, moving one piece per turn.</li>
                            <li><b>Check:</b> You may not leave your General in check.</li>
                        </ul>
                        <h3 style={{ fontSize: '16px', fontWeight: 700, margin: '12px 0 6px 0', color: '#1e40af' }}>Piece Movements</h3>
                        <ul style={{ paddingLeft: 18, margin: 0, fontSize: '14px' }}>
                            <li><b>General:</b> One point orthogonally inside the palace.</li>
                            <li><b>Advisor:</b> Diagonal move within the palace.</li>
                            <li><b>Elephant:</b> Two points diagonally; cannot cross the river.</li>
                            <li><b>Horse:</b> Orthogonal then diagonal (leg-block rule applies).</li>
                            <li><b>Chariot:</b> Rook-like movement along ranks and files.</li>
                            <li><b>Cannon:</b> Rook-like movement; capture by jumping exactly one piece.</li>
                            <li><b>Soldier:</b> Forwards one; after crossing river may move sideways.</li>
                        </ul>
                    </div>
                </div>
            )}

                    {/* Move Count */}
                    <div style={{
                        padding: '10px 15px',
                        backgroundColor: '#f9fafb',
                        borderRadius: '8px',
                        border: '1px solid #e5e7eb',
                        textAlign: 'center',
                        fontSize: '13px',
                        fontWeight: '600',
                        color: '#6b7280'
                    }}>
                        Move #{Math.floor(moveHistory.length / 2) + (moveHistory.length % 2)} • {moveHistory.length} total
                    </div>

                    {/* Move History */}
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
                        <h3 style={{
                            margin: '0 0 10px 0',
                            fontSize: '14px',
                            fontWeight: '600',
                            color: '#374151'
                        }}>
                            Move History ({moveHistory.length} moves)
                        </h3>
                        {moveHistory.length === 0 ? (
                            <div style={{
                                flex: 1,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: '#9ca3af',
                                fontSize: '13px',
                                paddingBottom: '12px'
                            }}>
                                No moves yet
                            </div>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', overflowY: 'auto', flex: 1 }}>
                                {moveHistory.map((move, index) => {
                                    const playerColor = index % 2 === 0 ? 'Red' : 'Black';
                                    const isRed = index % 2 === 0;
                                    const isLatest = index === moveHistory.length - 1;
                                    
                                    // Background colors
                                    let bgColor = 'white';
                                    if (isLatest) {
                                        bgColor = isRed ? '#fee2e2' : '#e5e7eb';
                                    } else {
                                        bgColor = isRed ? '#fef2f2' : '#f9fafb';
                                    }
                                    
                                    return (
                                        <div
                                            key={index}
                                            style={{
                                                height: '48px',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                padding: '8px 16px',
                                                backgroundColor: bgColor,
                                                borderRadius: '4px',
                                                fontSize: '12px',
                                                color: '#1f2937',
                                                border: '1px solid ' + (isLatest ? (isRed ? '#fca5a5' : '#818cf8') : (isRed ? '#fecaca' : '#e5e7eb')),
                                                gap: '8px',
                                            }}
                                        >
                                            <span style={{ fontWeight: '600', color: '#6b7280' }}>
                                                {index + 1}.
                                            </span>
                                            <span style={{ 
                                                fontWeight: '700', 
                                                color: isRed ? '#dc2626' : '#1f2937',
                                                minWidth: '45px'
                                            }}>
                                                {playerColor}
                                            </span>
                                            <span>{move}</span>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Surrender Confirmation Dialog */}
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
                    if (socket) socket.emit('game:surrender', { gameId, playerId });
                    setShowSurrenderDialog(false);
                }}
            />
            
        </div>
    );
}
