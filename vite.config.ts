import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  // `npm run demo`: Firestore is replaced by a copy kept in the browser's
  // own storage (src/demo/firestoreShim.ts). Normal builds are unchanged.
  ...(mode === 'demo'
    ? {
        resolve: {
          alias: [
            {
              find: /^firebase\/firestore$/,
              replacement: fileURLToPath(new URL('./src/demo/firestoreShim.ts', import.meta.url)),
            },
          ],
        },
      }
    : {}),
}))
