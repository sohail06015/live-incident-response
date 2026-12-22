import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const backend = process.env.BACKEND_URL ?? 'http://localhost:4000';
// Only what a participant or the operator's incident pages need. The control
// API, the raw telemetry and the bug switch are not reachable from this origin.
const proxy = {
  '/api/incident': backend,
  '/api/operator': backend,
  '/socket.io': { target: backend, ws: true, headers: { 'x-incident-origin': '1' } },
};

export default defineConfig({
  plugins: [react()],
  server: { port: 4020, proxy },
  preview: { port: 4020, proxy },
});
