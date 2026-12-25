import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const local = { host: '127.0.0.1', port: 5173, strictPort: true, cors: false }
export default defineConfig({ plugins: [react()], server: local, preview: local })
