// Runs before each test file: signing keys for the access tokens (config/jwt.ts reads them when the test file imports
// the app, after this) and the Redis connection the app opens in index.ts (OTP limits, rate limits, the notification
// queue).
import { generateKeyPairSync } from 'node:crypto';
import { afterAll, beforeAll } from 'vitest';
import prisma from '../src/config/database';
import redis from '../src/config/redis';

if (!process.env.JWT_PRIVATE_KEY_BASE64) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  process.env.JWT_PRIVATE_KEY_BASE64 = Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' }) as string).toString('base64');
  process.env.JWT_PUBLIC_KEY_BASE64 = Buffer.from(publicKey.export({ type: 'spki', format: 'pem' }) as string).toString('base64');
}

beforeAll(async () => {
  if (redis.status === 'wait') await redis.connect().catch(() => {});
});

afterAll(async () => {
  await prisma.$disconnect();
  redis.disconnect();
});
