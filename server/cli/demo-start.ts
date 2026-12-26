/** Starts the practice copy on its own port, so it can never be mistaken for the real one. */
process.env.DATA_DIR = process.env.DATA_DIR || 'data-demo';
process.env.PORT = '3002';
process.env.HOST = '127.0.0.1';
await import('../main.ts');
export {};
