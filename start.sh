#!/bin/bash

echo "启动 ChatMaster P2P 聊天系统..."
echo "================================"

# 启动信号服务器
echo "启动信号服务器 (端口 3001)..."
node server/index.js &
SERVER_PID=$!

# 等待服务器启动
sleep 2

# 启动客户端
echo "启动客户端 (端口 3000)..."
cd client && npm start &
CLIENT_PID=$!

echo "================================"
echo "系统已启动！"
echo "信号服务器: http://localhost:3001"
echo "客户端: http://localhost:3000"
echo ""
echo "按 Ctrl+C 停止所有服务"
echo "================================"

# 等待用户中断
wait $SERVER_PID $CLIENT_PID