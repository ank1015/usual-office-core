import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { canvasRuntime } from '@usual-office/editor/vite';
export default defineConfig({ plugins: [react(), canvasRuntime()], build: { target: 'es2022' } });
