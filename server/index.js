const express = require('express');
const http = require('http');
const socketIO = require('socket.io');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');

const app = express();
const server = http.createServer(app);
const io = socketIO(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3001;

const users = new Map();
const rooms = new Map();

io.on('connection', (socket) => {
  console.log('New client connected:', socket.id);

  socket.on('register', (username) => {
    const userId = uuidv4();
    const user = {
      id: userId,
      username,
      socketId: socket.id,
      status: 'online',
      peerId: null
    };
    
    users.set(userId, user);
    socket.userId = userId;
    
    socket.emit('registered', { userId, username });
    
    // 向所有客户端广播用户列表更新
    io.emit('users-update', Array.from(users.values()).map(u => ({
      id: u.id,
      username: u.username,
      status: u.status
    })));
    
    console.log(`User registered: ${username} (${userId})`);
  });

  socket.on('get-users', () => {
    const userList = Array.from(users.values())
      .filter(u => u.id !== socket.userId)
      .map(u => ({
        id: u.id,
        username: u.username,
        status: u.status
      }));
    socket.emit('users-list', userList);
  });

  socket.on('call-user', ({ targetUserId, signalData }) => {
    const targetUser = users.get(targetUserId);
    const callingUser = users.get(socket.userId);
    
    if (targetUser && callingUser) {
      io.to(targetUser.socketId).emit('incoming-call', {
        from: {
          id: callingUser.id,
          username: callingUser.username
        },
        signalData
      });
      console.log(`Call from ${callingUser.username} to ${targetUser.username}`);
    }
  });

  socket.on('accept-call', ({ callerId, signalData }) => {
    const callerUser = users.get(callerId);
    
    if (callerUser) {
      io.to(callerUser.socketId).emit('call-accepted', {
        signalData
      });
      console.log(`Call accepted between users`);
    }
  });

  socket.on('relay-message', ({ targetUserId, message }) => {
    const targetUser = users.get(targetUserId);
    const sender = users.get(socket.userId);
    
    if (targetUser && sender) {
      io.to(targetUser.socketId).emit('relay-message', {
        from: {
          id: sender.id,
          username: sender.username
        },
        message,
        timestamp: new Date().toISOString()
      });
    }
  });

  socket.on('ice-candidate', ({ targetUserId, candidate }) => {
    const targetUser = users.get(targetUserId);
    
    if (targetUser) {
      io.to(targetUser.socketId).emit('ice-candidate', {
        candidate,
        from: socket.userId
      });
    }
  });

  socket.on('disconnect', () => {
    if (socket.userId) {
      const user = users.get(socket.userId);
      if (user) {
        users.delete(socket.userId);
        
        io.emit('users-update', Array.from(users.values()).map(u => ({
          id: u.id,
          username: u.username,
          status: u.status
        })));
        
        console.log(`User disconnected: ${user.username}`);
      }
    }
  });
});

app.get('/health', (req, res) => {
  res.json({
    status: 'online',
    users: users.size,
    timestamp: new Date().toISOString()
  });
});

server.listen(PORT, () => {
  console.log(`Signal server running on port ${PORT}`);
});