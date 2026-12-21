import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// In development the game server is reached through this proxy, so no address needs configuring.
const target = process.env.DARKFOREST_SERVER ?? 'http://127.0.0.1:8700'
const proxy = Object.fromEntries(['/v1', '/rules.md', '/agents.md', '/client.py', '/health'].map(p => [p, { target, changeOrigin: true }]))

export default defineConfig({ plugins: [react()], server: { port: 5173, proxy }, preview: { port: 4173, proxy } })
