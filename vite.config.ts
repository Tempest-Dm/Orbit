import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { openService } from './server/runtime.mjs';

const service: Plugin = {
  name: 'orbit-accounts',
  configureServer(server) {
    const { api, close } = openService(loadEnv('development', '.', 'ORBIT_'), true);
    server.httpServer?.once('close', close);
    server.middlewares.use((req, res, next) => {
      if (
        !['127.0.0.1', '::ffff:127.0.0.1', '::1'].includes(req.socket.remoteAddress || '') ||
        req.headers.host !== '127.0.0.1:5500'
      ) {
        res.writeHead(403).end('Abra http://127.0.0.1:5500/');
        return;
      }
      api(req, res)
        .then((handled) => {
          if (!handled) next();
        })
        .catch(next);
    });
  },
};
export default defineConfig({
  plugins: [react(), service],
  server: {
    host: '127.0.0.1',
    port: 5500,
    strictPort: true,
    cors: false,
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/*.sqlite*', '**/data/**'] },
  },
});
