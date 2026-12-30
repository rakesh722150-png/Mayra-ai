const WebSocket = require('ws');

const ws = new WebSocket('ws://localhost:3000/live');

ws.on('open', () => {
  console.log('connected');
  ws.send(JSON.stringify({ type: 'init', history: [] }));
  
  // send some fake audio data
  setTimeout(() => {
    ws.send(JSON.stringify({ audio: Buffer.alloc(100).toString('base64') }));
  }, 1000);
});

ws.on('message', (data) => {
  console.log('received:', JSON.parse(data.toString()).type);
});

ws.on('error', (err) => {
  console.error('err:', err);
});
