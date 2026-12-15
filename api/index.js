// Entry serverless Vercel: seluruh /api/* diteruskan ke Express app yang sama
// dengan server lokal (lihat rewrites di vercel.json).
import app from '../server/index.js';

export default app;
