import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number(process.env.RELAY_PORT || 8787);
const HOST = process.env.RELAY_HOST || '127.0.0.1';

/** @type {Map<string, Set<WebSocket>>} */
const rooms = new Map();

function getRoom(name) {
  let set = rooms.get(name);
  if (!set) {
    set = new Set();
    rooms.set(name, set);
  }
  return set;
}

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    let totalClients = 0;
    for (const set of rooms.values()) totalClients += set.size;
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(JSON.stringify({ status: 'ok', rooms: rooms.size, clients: totalClients }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Cross-Site DOM Portal WebSocket Relay Server\n');
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws, req) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const roomName = url.searchParams.get('room') || 'portal-lab';
  const room = getRoom(roomName);
  room.add(ws);

  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    const text = data.toString();
    // Broadcast to all other peers in the same room
    for (const peer of room) {
      if (peer !== ws && peer.readyState === WebSocket.OPEN) {
        peer.send(text);
      }
    }
  });

  ws.on('close', () => {
    room.delete(ws);
    if (room.size === 0) {
      rooms.delete(roomName);
    }
  });

  ws.on('error', () => {
    room.delete(ws);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[relay] WebSocket relay listening on ws://${HOST}:${PORT}`);
});

function shutdown() {
  wss.close(() => {
    server.close(() => process.exit(0));
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
