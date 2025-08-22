const express = require('express');
const http = require('http');
const socketIO = require('socket.io');
const cors = require('cors');
const axios = require('axios');
const crypto = require('crypto');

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
const BLOCKCHAIN_API = 'http://localhost:3002';

// 内存中的用户映射 (socketId -> 区块链地址)
const socketToAddress = new Map();
const addressToSocket = new Map();

// 生成模拟的钱包地址 (实际应用中用户会通过MetaMask等钱包连接)
function generateWalletAddress() {
  return '0x' + crypto.randomBytes(20).toString('hex');
}

// 调用区块链API
async function callBlockchainAPI(endpoint, method = 'GET', data = null) {
  try {
    const config = {
      method,
      url: `${BLOCKCHAIN_API}${endpoint}`,
      headers: { 'Content-Type': 'application/json' }
    };
    if (data) config.data = data;
    
    const response = await axios(config);
    return response.data;
  } catch (error) {
    console.error(`Blockchain API error: ${error.message}`);
    return { success: false, message: error.message };
  }
}

io.on('connection', (socket) => {
  console.log('New client connected:', socket.id);

  // 用户注册 - 集成区块链身份
  socket.on('register', async (username) => {
    try {
      // 生成或使用用户的区块链地址
      const address = generateWalletAddress();
      const publicKey = crypto.randomBytes(32).toString('hex'); // 模拟公钥
      
      // 在区块链上注册用户
      const registerResult = await callBlockchainAPI('/users/register', 'POST', {
        address,
        username,
        public_key: publicKey
      });

      if (registerResult.success) {
        // 存储映射关系
        socketToAddress.set(socket.id, address);
        addressToSocket.set(address, socket.id);
        
        // 更新用户在线状态到区块链
        await callBlockchainAPI('/users/status', 'POST', {
          address,
          username,
          status: 'online',
          node_id: socket.id
        });

        socket.emit('registered', {
          userId: address,
          username,
          address,
          message: '已注册到区块链网络'
        });

        // 广播在线用户更新
        await broadcastOnlineUsers();
        
        console.log(`User registered on blockchain: ${username} (${address})`);
      } else {
        socket.emit('registration-failed', {
          message: '区块链注册失败: ' + registerResult.message
        });
      }
    } catch (error) {
      console.error('Registration error:', error);
      socket.emit('registration-failed', {
        message: '注册过程中发生错误'
      });
    }
  });

  // 获取在线用户列表
  socket.on('get-users', async () => {
    try {
      const result = await callBlockchainAPI('/users/online');
      if (result.success) {
        const currentAddress = socketToAddress.get(socket.id);
        const filteredUsers = result.data.filter(user => user.address !== currentAddress);
        socket.emit('users-list', filteredUsers);
      }
    } catch (error) {
      console.error('Get users error:', error);
    }
  });

  // P2P连接请求
  socket.on('call-user', async ({ targetUserId, signalData }) => {
    try {
      const fromAddress = socketToAddress.get(socket.id);
      const targetSocketId = addressToSocket.get(targetUserId);
      
      if (targetSocketId && fromAddress) {
        // 记录连接尝试到区块链
        await callBlockchainAPI('/connections', 'POST', {
          from_address: fromAddress,
          to_address: targetUserId,
          connection_type: 'p2p_attempt'
        });

        // 获取发起者信息
        const userResult = await callBlockchainAPI(`/users/${fromAddress}`);
        
        io.to(targetSocketId).emit('incoming-call', {
          from: {
            id: fromAddress,
            username: userResult.data?.username || 'Unknown',
            address: fromAddress
          },
          signalData
        });
        
        console.log(`P2P call from ${fromAddress} to ${targetUserId}`);
      }
    } catch (error) {
      console.error('Call user error:', error);
    }
  });

  // 接受P2P连接
  socket.on('accept-call', async ({ callerId, signalData }) => {
    try {
      const toAddress = socketToAddress.get(socket.id);
      const callerSocketId = addressToSocket.get(callerId);
      
      if (callerSocketId && toAddress) {
        // 记录成功连接到区块链
        await callBlockchainAPI('/connections', 'POST', {
          from_address: callerId,
          to_address: toAddress,
          connection_type: 'p2p_success'
        });

        io.to(callerSocketId).emit('call-accepted', { signalData });
        
        console.log(`P2P connection established: ${callerId} ↔ ${toAddress}`);
      }
    } catch (error) {
      console.error('Accept call error:', error);
    }
  });

  // 中继消息 (降级方案)
  socket.on('relay-message', async ({ targetUserId, message }) => {
    try {
      const fromAddress = socketToAddress.get(socket.id);
      const targetSocketId = addressToSocket.get(targetUserId);
      
      if (targetSocketId && fromAddress) {
        const userResult = await callBlockchainAPI(`/users/${fromAddress}`);
        
        io.to(targetSocketId).emit('relay-message', {
          from: {
            id: fromAddress,
            username: userResult.data?.username || 'Unknown',
            address: fromAddress
          },
          message,
          timestamp: new Date().toISOString()
        });
        
        // 给发送消息的用户发放代币奖励 (较少)
        // await issueMessageReward(fromAddress);
      }
    } catch (error) {
      console.error('Relay message error:', error);
    }
  });

  // ICE候选交换
  socket.on('ice-candidate', ({ targetUserId, candidate }) => {
    const targetSocketId = addressToSocket.get(targetUserId);
    if (targetSocketId) {
      const fromAddress = socketToAddress.get(socket.id);
      io.to(targetSocketId).emit('ice-candidate', {
        candidate,
        from: fromAddress
      });
    }
  });

  // 用户断开连接
  socket.on('disconnect', async () => {
    try {
      const address = socketToAddress.get(socket.id);
      if (address) {
        // 更新区块链上的离线状态
        await callBlockchainAPI('/users/status', 'POST', {
          address,
          username: '',
          status: 'offline',
          node_id: socket.id
        });

        // 清理映射
        socketToAddress.delete(socket.id);
        addressToSocket.delete(address);
        
        // 广播用户列表更新
        await broadcastOnlineUsers();
        
        console.log(`User disconnected: ${address}`);
      }
    } catch (error) {
      console.error('Disconnect error:', error);
    }
  });
});

// 广播在线用户列表
async function broadcastOnlineUsers() {
  try {
    const result = await callBlockchainAPI('/users/online');
    if (result.success) {
      io.emit('users-update', result.data);
    }
  } catch (error) {
    console.error('Broadcast users error:', error);
  }
}

// 健康检查 + 区块链状态
app.get('/health', async (req, res) => {
  try {
    const blockchainStats = await callBlockchainAPI('/blockchain/stats');
    res.json({
      signal_server: 'online',
      connected_clients: io.engine.clientsCount,
      blockchain_connected: blockchainStats.success,
      blockchain_stats: blockchainStats.data || null,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.json({
      signal_server: 'online',
      connected_clients: io.engine.clientsCount,
      blockchain_connected: false,
      error: error.message,
      timestamp: new Date().toISOString()
    });
  }
});

// 区块链统计接口
app.get('/blockchain/stats', async (req, res) => {
  try {
    const stats = await callBlockchainAPI('/blockchain/stats');
    res.json(stats);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

server.listen(PORT, () => {
  console.log(`🚀 Blockchain Signal Server running on port ${PORT}`);
  console.log(`📡 Connected to ChatBlockchain API at ${BLOCKCHAIN_API}`);
});