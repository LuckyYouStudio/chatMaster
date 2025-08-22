import React, { useState, useEffect, useRef } from 'react';
import io from 'socket.io-client';
import Peer from 'simple-peer';
import './App.css';

const SIGNAL_SERVER = 'http://localhost:3001';

function App() {
  const [socket, setSocket] = useState(null);
  const [username, setUsername] = useState('');
  const [userId, setUserId] = useState('');
  const [userAddress, setUserAddress] = useState('');
  const [isRegistered, setIsRegistered] = useState(false);
  const [users, setUsers] = useState([]);
  const [messages, setMessages] = useState([]);
  const [currentMessage, setCurrentMessage] = useState('');
  const [selectedUser, setSelectedUser] = useState(null);
  const [, setPeer] = useState(null);
  const [isConnected, setIsConnected] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState('');
  
  const messagesEndRef = useRef(null);
  const peerRef = useRef(null);

  useEffect(() => {
    const newSocket = io(SIGNAL_SERVER);
    setSocket(newSocket);

    newSocket.on('registered', ({ userId, username, address, message }) => {
      setUserId(userId);
      setUserAddress(address);
      setIsRegistered(true);
      setConnectionStatus(message || '已连接到区块链网络');
      
      // 注册成功后请求用户列表
      newSocket.emit('get-users');
    });

    newSocket.on('registration-failed', ({ message }) => {
      setConnectionStatus('注册失败: ' + message);
      alert('注册失败: ' + message);
    });

    newSocket.on('users-update', (usersList) => {
      setUsers(usersList);
    });

    newSocket.on('users-list', (usersList) => {
      setUsers(usersList);
    });

    newSocket.on('incoming-call', ({ from, signalData }) => {
      setConnectionStatus(`收到来自 ${from.username} 的连接请求`);
      
      const peer = new Peer({
        initiator: false,
        trickle: false
      });

      peer.on('signal', (data) => {
        newSocket.emit('accept-call', {
          callerId: from.id,
          signalData: data
        });
      });

      peer.on('connect', () => {
        setIsConnected(true);
        setSelectedUser(from);
        setConnectionStatus(`已与 ${from.username} 建立P2P连接`);
      });

      peer.on('data', (data) => {
        const message = JSON.parse(data.toString());
        setMessages(prev => [...prev, {
          ...message,
          from: from.username,
          isOwn: false
        }]);
      });

      peer.on('error', (err) => {
        console.error('Peer error:', err);
        setConnectionStatus('P2P连接错误');
      });

      peer.signal(signalData);
      peerRef.current = peer;
      setPeer(peer);
    });

    newSocket.on('call-accepted', ({ signalData }) => {
      if (peerRef.current) {
        peerRef.current.signal(signalData);
        setConnectionStatus('对方已接受连接');
      }
    });

    newSocket.on('relay-message', ({ from, message, timestamp }) => {
      setMessages(prev => [...prev, {
        text: message,
        from: from.username,
        timestamp,
        isOwn: false,
        isRelayed: true
      }]);
    });

    newSocket.on('ice-candidate', ({ candidate, from }) => {
      if (peerRef.current) {
        peerRef.current.signal(candidate);
      }
    });

    return () => {
      newSocket.close();
      if (peerRef.current) {
        peerRef.current.destroy();
      }
    };
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleRegister = () => {
    if (username.trim() && socket) {
      socket.emit('register', username);
    }
  };

  const connectToUser = (targetUser) => {
    setSelectedUser(targetUser);
    setConnectionStatus(`正在连接到 ${targetUser.username}...`);
    
    const peer = new Peer({
      initiator: true,
      trickle: false
    });

    peer.on('signal', (data) => {
      socket.emit('call-user', {
        targetUserId: targetUser.address || targetUser.id,
        signalData: data
      });
    });

    peer.on('connect', () => {
      setIsConnected(true);
      setConnectionStatus(`已与 ${targetUser.username} 建立P2P连接`);
    });

    peer.on('data', (data) => {
      const message = JSON.parse(data.toString());
      setMessages(prev => [...prev, {
        ...message,
        from: targetUser.username,
        isOwn: false
      }]);
    });

    peer.on('error', (err) => {
      console.error('Peer error:', err);
      setConnectionStatus('P2P连接失败，使用服务器中继');
      setIsConnected(false);
    });

    peerRef.current = peer;
    setPeer(peer);
  };

  const sendMessage = () => {
    if (!currentMessage.trim() || !selectedUser) return;

    const messageData = {
      text: currentMessage,
      timestamp: new Date().toISOString()
    };

    if (isConnected && peerRef.current) {
      peerRef.current.send(JSON.stringify(messageData));
      setMessages(prev => [...prev, {
        ...messageData,
        from: username,
        isOwn: true
      }]);
    } else {
      socket.emit('relay-message', {
        targetUserId: selectedUser.address || selectedUser.id,
        message: currentMessage
      });
      setMessages(prev => [...prev, {
        ...messageData,
        from: username,
        isOwn: true,
        isRelayed: true
      }]);
    }

    setCurrentMessage('');
  };

  const handleKeyPress = (e) => {
    if (e.key === 'Enter') {
      sendMessage();
    }
  };

  if (!isRegistered) {
    return (
      <div className="login-container">
        <div className="login-box">
          <h1>ChatMaster P2P</h1>
          <p>去中心化点对点聊天</p>
          <input
            type="text"
            placeholder="输入用户名"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            onKeyPress={(e) => e.key === 'Enter' && handleRegister()}
          />
          <button onClick={handleRegister}>进入聊天</button>
        </div>
      </div>
    );
  }

  return (
    <div className="app">
      <div className="sidebar">
        <div className="user-info">
          <h3>{username}</h3>
          <span className="address">🔗 {userAddress ? userAddress.slice(0, 10) + '...' : '未连接'}</span>
          <span className="status">{connectionStatus}</span>
        </div>
        <div className="users-list">
          <h4>在线用户</h4>
          {users.filter(user => user.address !== userAddress).map(user => (
            <div
              key={user.id}
              className={`user-item ${selectedUser?.id === user.id ? 'selected' : ''}`}
              onClick={() => connectToUser(user)}
            >
              <span className="user-status"></span>
              {user.username}
            </div>
          ))}
        </div>
      </div>
      
      <div className="chat-container">
        {selectedUser ? (
          <>
            <div className="chat-header">
              <h3>{selectedUser.username}</h3>
              <span className={`connection-type ${isConnected ? 'p2p' : 'relay'}`}>
                {isConnected ? 'P2P直连' : '服务器中继'}
              </span>
            </div>
            <div className="messages-container">
              {messages.map((msg, index) => (
                <div key={index} className={`message ${msg.isOwn ? 'own' : ''}`}>
                  <div className="message-content">
                    <span className="message-from">{msg.from}</span>
                    <p>{msg.text}</p>
                    <span className="message-time">
                      {new Date(msg.timestamp).toLocaleTimeString()}
                      {msg.isRelayed && ' (中继)'}
                    </span>
                  </div>
                </div>
              ))}
              <div ref={messagesEndRef} />
            </div>
            <div className="message-input">
              <input
                type="text"
                placeholder="输入消息..."
                value={currentMessage}
                onChange={(e) => setCurrentMessage(e.target.value)}
                onKeyPress={handleKeyPress}
              />
              <button onClick={sendMessage}>发送</button>
            </div>
          </>
        ) : (
          <div className="no-chat">
            <h3>选择一个用户开始聊天</h3>
            <p>点击左侧在线用户列表中的用户建立P2P连接</p>
          </div>
        )}
      </div>
    </div>
  );
}

export default App;
