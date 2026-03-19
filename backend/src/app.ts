import express from 'express';
import cors from 'cors';
import claimRoutes from './routes/claim.routes';
import authRoutes from './routes/auth.routes';
import { errorHandler } from './middlewares/errorHandler';

const app = express();

app.use(cors());
app.use(express.json());

app.use('/api/auth', authRoutes);
app.use('/api/claims', claimRoutes);

// Error Handler
app.use(errorHandler);

export default app;
