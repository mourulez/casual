import { defineConfig } from 'vite'

export default defineConfig({
  // Rutas relativas: funciona en usuario.github.io/casual/ y en un dominio propio.
  base: './',
  // three.js ocupa por sí solo más que el límite de aviso por defecto.
  build: { chunkSizeWarningLimit: 900 },
})
