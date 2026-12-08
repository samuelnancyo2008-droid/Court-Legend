import os from 'node:os';
import { createTennisServer } from './server.js';

function getLanAddresses(): string[] {
  const nets = os.networkInterfaces();
  const addrs: string[] = [];
  for (const list of Object.values(nets)) {
    if (!list) continue;
    for (const net of list) {
      if (net.family === 'IPv4' && !net.internal) {
        addrs.push(net.address);
      }
    }
  }
  return addrs;
}

const server = await createTennisServer();
console.log(`[Court Legends 3D] Server bereit auf http://localhost:${server.port}`);
for (const ip of getLanAddresses()) {
  console.log(`[Court Legends 3D] WLAN-Zugriff (z. B. iPhone): http://${ip}:${server.port}`);
}

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Court Legends 3D] Beende Server (${signal})...`);
  try {
    await server.close();
  } finally {
    process.exit(0);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
