import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgresql://vendor:vendor@localhost:5433/smartappt_gold_test',
      REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379',
      OTP_VERIFICATION_ENABLED: 'false',
      RATE_LIMIT_MAX_PER_IP: '100000',
      RATE_LIMIT_MAX_PER_USER: '100000',
      LOG_LEVEL: 'silent',
      // The SDKs check these when the app loads; tests never call them.
      RAZORPAY_KEY_ID: 'rzp_test_dummy',
      RAZORPAY_KEY_SECRET: 'dummy-secret',
      RAZORPAY_WEBHOOK_SECRET: 'dummy-webhook-secret',
      AWS_REGION: 'ap-south-1',
    },
  },
});
