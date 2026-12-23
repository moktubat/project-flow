import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(({ command }) => {
  // A build is always for production, also when NODE_ENV=development is set in .env or at the host.
  // Otherwise visitors get React's slow development version, which does everything on start twice.
  if (command === 'build') process.env.NODE_ENV = process.env.VITE_USER_NODE_ENV = 'production';
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
