import pino from 'pino';
import { env } from '../config/env.js';

const prettyTransport = {
  target: 'pino-pretty',
  options: { colorize: true, translateTime: 'HH:MM:ss' },
};

export const logger = pino({
  level: env.LOG_LEVEL,
  ...(process.env.NODE_ENV === 'production' ? {} : { transport: prettyTransport }),
});

export function childLogger(bindings: Record<string, unknown>) {
  return logger.child(bindings);
}
