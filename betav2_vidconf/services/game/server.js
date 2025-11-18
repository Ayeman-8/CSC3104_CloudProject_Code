const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { Pool } = require('pg');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const redis = require('redis');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

app.use(cors());
app.use(express.json());

// PostgreSQL connection
const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgresql://user:password@postgres:5432/vidconf'
});

// Redis connection
const redisClient = redis.createClient({
  url: process.env.REDIS_URL || 'redis://redis:6379'
});

redisClient.on('error', (err) => console.error('Redis Client Error', err));
redisClient.connect();

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';

// Authentication middleware
function auth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token provided' });
  
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

// Available games
const AVAILABLE_GAMES = [
  { id: 'chess', name: 'International Chess', icon: '♟️' },
  { id: 'chinese-chess', name: 'Chinese Chess (Xiangqi)', icon: '🐴' },
  { id: 'go', name: 'Go (Weiqi)', icon: '⚫' },
  { id: 'gomoku', name: 'Gomoku', icon: '⚪' },
  { id: 'congkak', name: 'Congkak', icon: '🪨' },
  { id: 'carrom', name: 'Carrom', icon: '🎯' }
];

// Get available games
app.get('/api/game/available', auth, (req, res) => {
  res.json({ games: AVAILABLE_GAMES });
});

// Send game request
app.post('/api/game/request', auth, async (req, res) => {
  try {
    const { sessionId, gameType, toUserId } = req.body;
    
    // Validate game type
    if (!AVAILABLE_GAMES.find(g => g.id === gameType)) {
      return res.status(400).json({ error: 'Invalid game type' });
    }
    
    // Get requester name from profiles
    const requester = await pool.query(
      'SELECT p.name FROM users u JOIN profiles p ON u.id = p.user_id WHERE u.id = $1',
      [req.user.id]
    );
    
    const requesterName = requester.rows[0]?.name || 'Someone';
    
    // Generate unique request ID
    const requestId = `${sessionId}-${req.user.id}-${Date.now()}`;
    
    // Store game request in Redis temporarily (1 hour expiry)
    await redisClient.set(
      `game:request:${requestId}`,
      JSON.stringify({
        requestId,
        sessionId,
        requesterId: req.user.id,
        recipientId: toUserId,
        gameType,
        status: 'pending',
        createdAt: new Date().toISOString()
      }),
      { EX: 3600 }
    );
    
    // Notify recipient via WebSocket
    const gameRequestData = {
      requestId,
      from: req.user.id,
      fromName: requesterName,
      gameType,
      gameName: AVAILABLE_GAMES.find(g => g.id === gameType)?.name,
      sessionId
    };
    console.log(`Emitting game request to user-${toUserId}:`, gameRequestData);
    io.to(`user-${toUserId}`).emit('game:request', gameRequestData);
    
    res.json({ success: true, requestId });
  } catch (err) {
    console.error('Error creating game request:', err);
    res.status(500).json({ error: 'Failed to create game request' });
  }
});

// Respond to game request (accept/decline)
app.post('/api/game/respond', auth, async (req, res) => {
  try {
    const { requestId, response } = req.body; // response: 'accept' or 'decline'
    
    if (!['accept', 'decline'].includes(response)) {
      return res.status(400).json({ error: 'Invalid response' });
    }
    
    // Get game request from Redis
    const requestData = await redisClient.get(`game:request:${requestId}`);
    if (!requestData) {
      return res.status(404).json({ error: 'Game request not found' });
    }
    
    const gameRequest = JSON.parse(requestData);
    
    if (gameRequest.recipientId !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized' });
    }
    
    if (gameRequest.status !== 'pending') {
      return res.status(400).json({ error: 'Request already responded to' });
    }
    
    // Update request status
    gameRequest.status = response === 'accept' ? 'accepted' : 'declined';
    await redisClient.set(`game:request:${requestId}`, JSON.stringify(gameRequest), { EX: 3600 });
    
    if (response === 'accept') {
      // Generate unique game ID
      const gameId = `${gameRequest.sessionId}-${Date.now()}`;
      
      // Create active game in Redis (expires after 4 hours)
      const activeGame = {
        id: gameId,
        sessionId: gameRequest.sessionId,
        gameType: gameRequest.gameType,
        player1Id: gameRequest.requesterId,
        player2Id: gameRequest.recipientId,
        gameState: { moves: [], currentTurn: gameRequest.requesterId },
        status: 'active',
        createdAt: new Date().toISOString()
      };
      
      await redisClient.set(
        `game:${gameId}`,
        JSON.stringify(activeGame),
        { EX: 3600 * 4 }
      );
      
      // Notify both players
      io.to(`user-${gameRequest.requesterId}`).emit('game:started', {
        gameId,
        gameType: gameRequest.gameType,
        playerId: gameRequest.requesterId,
        opponentId: gameRequest.recipientId,
        yourTurn: true
      });
      
      io.to(`user-${gameRequest.recipientId}`).emit('game:started', {
        gameId,
        gameType: gameRequest.gameType,
        playerId: gameRequest.recipientId,
        opponentId: gameRequest.requesterId,
        yourTurn: false
      });
      
      res.json({ success: true, gameId, status: 'started' });
    } else {
      // Notify requester of decline
      io.to(`user-${gameRequest.requesterId}`).emit('game:declined', {
        requestId,
        gameType: gameRequest.gameType
      });
      
      res.json({ success: true, status: 'declined' });
    }
  } catch (err) {
    console.error('Error responding to game request:', err);
    res.status(500).json({ error: 'Failed to respond to game request' });
  }
});

// Get active game
app.get('/api/game/:gameId', auth, async (req, res) => {
  try {
    const { gameId } = req.params;
    
    // Get from Redis
    const gameData = await redisClient.get(`game:${gameId}`);
    if (!gameData) {
      return res.status(404).json({ error: 'Game not found' });
    }
    
    const game = JSON.parse(gameData);
    
    // Verify user is a player
    if (game.player1Id !== req.user.id && game.player2Id !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized' });
    }
    
    res.json({ game });
  } catch (err) {
    console.error('Error fetching game:', err);
    res.status(500).json({ error: 'Failed to fetch game' });
  }
});

// WebSocket connection handling
io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);
  console.log('Socket handshake:', socket.handshake.auth);
  
  // Join user-specific room for notifications
  socket.on('join:user', (userId) => {
    socket.join(`user-${userId}`);
    console.log(`User ${userId} joined their room`);
  });
  
  // Join game room
  socket.on('join:game', (gameId) => {
    socket.join(`game-${gameId}`);
    console.log(`Client joined game ${gameId}`);
  });
  
  // Handle game move
  socket.on('game:move', async (data) => {
    try {
      const { gameId, playerId, userId } = data;
      const currentPlayerId = playerId || userId; // Support both field names
      
      console.log('Server: Received game:move', {
        gameId,
        playerId,
        userId,
        currentPlayerId
      });
      
      // Get current game state from Redis
      const gameData = await redisClient.get(`game:${gameId}`);
      if (!gameData) {
        socket.emit('game:error', { error: 'Game not found' });
        return;
      }
      
      const game = JSON.parse(gameData);
      console.log('Server: Game state', {
        player1Id: game.player1Id,
        player2Id: game.player2Id,
        gameType: game.gameType
      });
      
      // Determine next turn
      const nextTurn = game.player1Id === currentPlayerId ? game.player2Id : game.player1Id;
      console.log('Server: Next turn will be player:', nextTurn);
      
      // Broadcast the move to all players in the game room
      // Include both currentTurn (for chess) and nextTurn (for other games)
      io.to(`game-${gameId}`).emit('game:move', {
        gameId,
        ...data,
        currentTurn: nextTurn,  // For chess compatibility
        nextTurn: nextTurn       // For other games
      });
      
      console.log('Server: Broadcasted move to game room', gameId);
      
      // Check if there's a winner
      if (data.hasWinner) {
        // Determine winner based on game type
        let winner;
        if (data.winner) {
          winner = data.winner;
        } else {
          // For games that send hasWinner but not winner, the current player wins
          winner = game.player1Id === currentPlayerId ? 
                  (game.gameType === 'chinese-chess' ? 'red' : game.gameType === 'congkak' ? 'player1' : 'white') : 
                  (game.gameType === 'chinese-chess' ? 'black' : game.gameType === 'congkak' ? 'player2' : 'black');
        }
        
        // Notify about game end
        io.to(`game-${gameId}`).emit('game:ended', {
          gameId,
          winner: winner,
          reason: 'win'
        });
      }
      
    } catch (err) {
      console.error('Error handling game move:', err);
      socket.emit('game:error', { error: 'Failed to process move' });
    }
  });
  
  // Handle game end
  socket.on('game:end', async (data) => {
    try {
      const { gameId, winnerId, reason } = data;
      
      // Get game and mark as ended (don't delete so it can be restarted)
      const gameData = await redisClient.get(`game:${gameId}`);
      if (gameData) {
        const game = JSON.parse(gameData);
        game.gameState.ended = true;
        game.gameState.winner = winnerId;
        game.gameState.endReason = reason;
        await redisClient.set(`game:${gameId}`, JSON.stringify(game), { EX: 3600 * 4 });
      }
      
      // Notify all players
      io.to(`game-${gameId}`).emit('game:ended', {
        gameId,
        winnerId,
        reason
      });
      
      console.log(`Game ${gameId} ended. Winner: ${winnerId}, Reason: ${reason}`);
    } catch (err) {
      console.error('Error ending game:', err);
    }
  });

  // Handle surrender
  socket.on('game:surrender', async (data) => {
    try {
      const { gameId, playerId } = data;
      
      // Get current game state
      const gameData = await redisClient.get(`game:${gameId}`);
      if (!gameData) {
        socket.emit('game:error', { error: 'Game not found' });
        return;
      }
      
      const game = JSON.parse(gameData);
      const winnerId = game.player1Id === playerId ? game.player2Id : game.player1Id;
      
      // Determine winner color based on game type
      let winnerColor;
      if (game.gameType === 'chinese-chess') {
        // Player 1 is red, player 2 is black
        winnerColor = winnerId === game.player1Id ? 'red' : 'black';
      } else if (game.gameType === 'congkak') {
        winnerColor = winnerId === game.player1Id ? 'player1' : 'player2';
      } else {
        // For chess, gomoku, go, carrom: player 1 is white, player 2 is black
        winnerColor = winnerId === game.player1Id ? 'white' : 'black';
      }
      
      // DON'T delete game - just mark it as ended so it can be restarted
      game.gameState.ended = true;
      game.gameState.winner = winnerId;
      game.gameState.endReason = 'surrender';
      await redisClient.set(`game:${gameId}`, JSON.stringify(game), { EX: 3600 * 4 });
      
      // Notify all players with winner color
      io.to(`game-${gameId}`).emit('game:ended', {
        gameId,
        winnerId,
        winner: winnerColor,  // Send color instead of ID
        reason: 'surrender'
      });
      
      console.log(`Game ${gameId} - Player ${playerId} surrendered. Winner: ${winnerId} (${winnerColor})`);
    } catch (err) {
      console.error('Error handling surrender:', err);
    }
  });

  // Handle new game request
  socket.on('game:new', async (data) => {
    try {
      const { gameId } = data;
      
      // Get current game to preserve players
      const gameData = await redisClient.get(`game:${gameId}`);
      if (!gameData) {
        socket.emit('game:error', { error: 'Game not found' });
        return;
      }
      
      const game = JSON.parse(gameData);
      
      // Swap player positions for next round (alternate colors)
      const temp = game.player1Id;
      game.player1Id = game.player2Id;
      game.player2Id = temp;
      
      // Reset game state
      game.gameState = {
        currentTurn: game.player1Id, // White (player1) always starts
        moves: [],
        startedAt: new Date().toISOString()
      };
      
      // Update Redis
      await redisClient.set(`game:${gameId}`, JSON.stringify(game), { EX: 3600 * 4 });
      
      // Notify all players to reset with swapped colors
      io.to(`game-${gameId}`).emit('game:reset', {
        gameId,
        currentTurn: game.player1Id,
        player1Id: game.player1Id,
        player2Id: game.player2Id
      });
      
      console.log(`Game ${gameId} reset for new game with swapped colors`);
    } catch (err) {
      console.error('Error starting new game:', err);
    }
  });

  // Handle player exiting the game
  socket.on('game:exit', async (data) => {
    try {
      const { gameId, playerId } = data;
      
      // Get current game state
      const gameData = await redisClient.get(`game:${gameId}`);
      if (!gameData) {
        console.log(`Game ${gameId} not found for exit`);
        return;
      }
      
      const game = JSON.parse(gameData);
      
      // Track who has exited
      if (!game.exitedPlayers) {
        game.exitedPlayers = [];
      }
      
      if (!game.exitedPlayers.includes(playerId)) {
        game.exitedPlayers.push(playerId);
      }
      
      // Notify the other player
      io.to(`game-${gameId}`).emit('game:opponent-exited', {
        gameId,
        playerId
      });
      
      // If both players have exited, delete the game session
      const bothPlayersExited = game.exitedPlayers.length >= 2;
      
      if (bothPlayersExited) {
        await redisClient.del(`game:${gameId}`);
        console.log(`Game ${gameId} deleted - both players exited`);
      } else {
        // Update game with exited players list
        await redisClient.set(`game:${gameId}`, JSON.stringify(game), { EX: 3600 * 4 });
        console.log(`Game ${gameId} - Player ${playerId} exited. Waiting for other player.`);
      }
    } catch (err) {
      console.error('Error handling game exit:', err);
    }
  });
  
  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
  });
});

const PORT = process.env.PORT || 3009;
server.listen(PORT, () => {
  console.log(`Game service running on port ${PORT}`);
});
