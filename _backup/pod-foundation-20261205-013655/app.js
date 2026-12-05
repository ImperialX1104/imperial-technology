import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import pinoHttp from 'pino-http';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import api from './routes/api.js';
import githubDeploymentRouter from './routes/github-deployment.js';
import { notFound, errorHandler } from './middleware/errors.js';

export const app = express();
if (env.TRUST_PROXY === '1') app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' }, hsts: env.NODE_ENV === 'production' ? { maxAge: 31536000, includeSubDomains: true } : false, referrerPolicy: { policy: 'no-referrer' } }));
app.use(cors({ origin: env.CLIENT_ORIGIN, methods:['GET','POST','PATCH','DELETE','OPTIONS'], allowedHeaders:['Content-Type','Authorization'], credentials:false, maxAge:600 }));
app.use(express.json({ limit:'32kb', strict:true, verify(req, res, buf) { if (req.originalUrl.split('?')[0] === '/api/webhooks/github/deployment') req.rawBody = Buffer.from(buf); } }));
app.use(pinoHttp({ logger, redact:['req.headers.authorization'] }));
app.use('/api', (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); res.setHeader('Pragma', 'no-cache'); next(); });
app.use('/api', rateLimit({ windowMs: 15*60*1000, limit: 180, standardHeaders:'draft-7', legacyHeaders:false, message:{ error:'Too many requests. Please try again later.' } }));
app.use('/api/access-requests', rateLimit({ windowMs: 60*60*1000, limit: 5, standardHeaders:'draft-7', legacyHeaders:false, message:{ error:'Request limit reached. Please try again later.' } }));
app.use('/api/webhooks/github/deployment', githubDeploymentRouter);
app.use('/api', api);
app.use(notFound);
app.use(errorHandler);

