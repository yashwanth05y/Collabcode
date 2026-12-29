const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const { YSocketIO } = require('y-socket.io/dist/server');
require('dotenv').config();

const app = express();
const server = http.createServer(app);

const configuredOrigins = (process.env.FRONTEND_URL || '')
  .split(',')
  .map(o => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

const isAllowedOrigin = (origin) => {
  if (!origin) return true;
  const cleanOrigin = origin.replace(/\/+$/, '');
  if (configuredOrigins.includes(cleanOrigin)) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(cleanOrigin)) return true;
  if (/^https:\/\/[a-z0-9-]+\.netlify\.app$/i.test(cleanOrigin)) return true;
  return false;
};

const corsOriginHandler = (origin, callback) => {
  if (isAllowedOrigin(origin)) {
    return callback(null, true);
  }
  return callback(new Error(`CORS blocked for origin: ${origin}`));
};

// Initialize Socket.io
const io = new Server(server, {
  cors: {
    origin: corsOriginHandler,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    credentials: true
  }
});

// Initialize Yjs Socket.io Backend for CRDT Sync
const ysocketio = new YSocketIO(io);
ysocketio.initialize();

// Initialize Security Socket Handlers
const { registerSecuritySocket } = require('./src/sockets/securitySocket');
registerSecuritySocket(io);

// Middleware
app.use(cors({
  origin: corsOriginHandler,
  credentials: true
}));
app.use(express.json());

// Routes
const authRoutes     = require('./src/routes/authRoutes');
const executionRoutes = require('./src/routes/executionRoutes');
const aiRoutes       = require('./src/routes/aiRoutes');
const historyRoutes  = require('./src/routes/historyRoutes');
const securityRoutes = require('./src/routes/securityRoutes');
const livekitRoutes  = require('./src/routes/livekitRoutes');
app.use('/api/auth', authRoutes);
app.use('/api/execute', executionRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/history', historyRoutes);
app.use('/api/security', securityRoutes);
app.use('/api/livekit', livekitRoutes);

app.get('/api/health', (req, res) => {
  res.json({ status: 'Platform is running perfectly!' });
});

// In-memory room state for questions, locks, and secure mode
const roomQuestions = new Map();
const roomLocks = new Map();
const roomSecureModes = new Map();

// Socket.io standard connection handling for Custom Events (Presence, Chat)
io.on('connection', (socket) => {
  console.log('New client connected:', socket.id);

  // Presence logic
  socket.on('join-room-presence', ({ roomId, username, color }) => {
    socket.join(`presence-${roomId}`);
    console.log(`${username} joined presence room ${roomId}`);
    
    // Send existing room state to the newly joined client
    if (roomQuestions.has(roomId)) {
      socket.emit('interview-question-updated', roomQuestions.get(roomId));
    }
    if (roomLocks.has(roomId)) {
      socket.emit('room-lock-changed', { isLocked: roomLocks.get(roomId) });
    }
    if (roomSecureModes.has(roomId)) {
      socket.emit('secure-mode-changed', roomSecureModes.get(roomId));
    }

    // Broadcast to others in the room
    socket.to(`presence-${roomId}`).emit('user-joined', { 
      socketId: socket.id, 
      username, 
      color 
    });
  });

  socket.on('cursor-move', ({ roomId, cursor, username, color }) => {
    socket.to(`presence-${roomId}`).emit('cursor-update', { 
      socketId: socket.id, 
      cursor, 
      username, 
      color 
    });
  });

  socket.on('send-chat', (data) => {
    socket.to(`presence-${data.roomId}`).emit('chat-message', data);
  });

  socket.on('toggle-lock', ({ roomId, isLocked }) => {
    roomLocks.set(roomId, isLocked);
    console.log(`Room ${roomId} lock set to ${isLocked}`);
    socket.to(`presence-${roomId}`).emit('room-lock-changed', { isLocked });
  });

  socket.on('update-interview-question', ({ roomId, problem }) => {
    roomQuestions.set(roomId, problem);
    console.log(`Room ${roomId} question updated: ${problem?.title}`);
    socket.to(`presence-${roomId}`).emit('interview-question-updated', problem);
  });

  socket.on('timer-action', ({ roomId, action, timeLeft }) => {
    socket.to(`presence-${roomId}`).emit('timer-updated', { action, timeLeft });
  });

  socket.on('secure-mode-changed', ({ roomId, enabled, settings }) => {
    if (enabled) {
      roomSecureModes.set(roomId, { enabled: true, settings });
    } else {
      roomSecureModes.delete(roomId);
    }
    socket.to(`presence-${roomId}`).emit('secure-mode-changed', {
      enabled: !!enabled,
      settings: enabled ? settings : null
    });
  });

  // ── WebRTC Video Call Signaling Handlers ───────────────────────
  socket.on('join-video-call', ({ roomId, username, role }) => {
    socket.join(`call-${roomId}`);
    socket.data = { ...socket.data, roomId, username, role };
    console.log(`[VideoCall] ${username} (${role}) joined call room: ${roomId}`);

    // Notify other peers already in the call room
    socket.to(`call-${roomId}`).emit('peer-joined-call', {
      socketId: socket.id,
      username,
      role
    });
  });

  socket.on('webrtc-offer', ({ to, offer, username, role }) => {
    io.to(to).emit('webrtc-offer', {
      from: socket.id,
      offer,
      username,
      role
    });
  });

  socket.on('webrtc-answer', ({ to, answer }) => {
    io.to(to).emit('webrtc-answer', {
      from: socket.id,
      answer
    });
  });

  socket.on('webrtc-ice-candidate', ({ to, candidate }) => {
    io.to(to).emit('webrtc-ice-candidate', {
      from: socket.id,
      candidate
    });
  });

  socket.on('track-status-changed', ({ roomId, trackType, enabled }) => {
    socket.to(`call-${roomId}`).emit('remote-track-status-changed', {
      socketId: socket.id,
      trackType,
      enabled
    });
  });

  socket.on('leave-video-call', ({ roomId }) => {
    socket.leave(`call-${roomId}`);
    socket.to(`call-${roomId}`).emit('peer-left-call', { socketId: socket.id });
  });

  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
    if (socket.data?.roomId) {
      socket.to(`call-${socket.data.roomId}`).emit('peer-left-call', { socketId: socket.id });
    }
  });
});

// Connect to MongoDB gracefully
mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 })
  .then(() => {
    console.log('Connected to MongoDB');
  })
  .catch(err => {
    console.warn('⚠️ MongoDB connection failed:', err.message, 'Launching in IN-MEMORY MOCK mode.');
  });

// Always listen regardless of DB state
const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
