import type { FastifyPluginAsync } from 'fastify';
import { homePage } from '../views/home.js';

export const homeRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', async (_req, reply) => reply.type('text/html; charset=utf-8').send(homePage()));
};
