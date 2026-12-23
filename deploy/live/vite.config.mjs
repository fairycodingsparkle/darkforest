import { fileURLToPath } from 'node:url'
const modules = fileURLToPath(new URL('../../web/node_modules/', import.meta.url))

// Use the normal viewer's locked dependencies and only same-origin requests.
export default {
  publicDir: false,
  envDir: false,
  define: { 'import.meta.env.VITE_API_URL': '""', 'import.meta.env.VITE_EXHIBITION': '"0"' },
  resolve: { alias: { react: modules + 'react', 'react-dom': modules + 'react-dom', '@fontsource': modules + '@fontsource' } },
}
