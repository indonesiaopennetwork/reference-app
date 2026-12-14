import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  // Relative asset URLs so one build works both at a domain root and behind
  // ion-landing-page's /tsp/remiges/oleh-oleh/ proxy -- see basePath in
  // src/auth.js.
  base: './',
  plugins: [react(), tailwindcss()],
  server: {
    port: 5175,
    // Dev-server proxy: forwards /api/* to the BAP application, as nginx.conf
    // does in Docker. The console's API is the BAP's /api/v1/qr/*.
    proxy: {
      '/api': {
        target: 'http://localhost:8083',
        changeOrigin: true,
      }
    }
  }
})
