import express from 'express';
import { env } from './config/env.js';

const app = express();

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.listen(env.PORT, '0.0.0.0', () => {
  console.log(`Postula escuchando en http://localhost:${env.PORT}`);
});
