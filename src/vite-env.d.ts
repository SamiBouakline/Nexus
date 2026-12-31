/// <reference types="vite/client" />

// Vite serves CSS imports as side effects; keep TypeScript aware of the asset module.
declare module "*.css";
