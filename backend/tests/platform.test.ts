// The app's outer behaviour that web and mobile clients rely on: health, error bodies, security headers, sign-in needed.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { API, app, society } from './helpers';

describe('platform', () => {
  it('answers the health check without signing in', async () => {
    const r = await request(app).get('/health').expect(200);
    expect(r.body.status).toBe('ok');
  });

  it('sends security headers', async () => {
    const r = await request(app).get(`${API}/auth/me`);
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-powered-by']).toBeUndefined();
  });

  it('needs a token on protected routes (401 with a readable body)', async () => {
    const r = await request(app).get(`${API}/auth/me`).expect(401);
    expect(r.body.status).toBe(401);
    expect(typeof r.body.title).toBe('string');
    expect(typeof r.body.detail).toBe('string');
  });

  it('rejects a forged token', async () => {
    await request(app).get(`${API}/auth/me`).set('Authorization', 'Bearer not.a.token').expect(401);
  });

  it('answers unknown routes with 404', async () => {
    const r = await request(app).get(`${API}/no-such-thing`).expect(404);
    expect(r.body.status).toBe(404);
  });

  it('explains invalid input (400) with the field in the message', async () => {
    const r = await request(app).post(`${API}/auth/otp/request`).send({ phone: '12' }).expect(400);
    expect(r.body.status).toBe(400);
    expect(r.body.message).toMatch(/phone/);
    expect(r.body.detail).toMatch(/phone/);
  });
});

describe('Integrata Standard set-up', () => {
  it('answers /api/health when the database is reachable', async () => {
    const r = await request(app).get('/api/health').expect(200);
    expect(r.body.ok).toBe(true);
  });

  it('marks API answers no-store', async () => {
    const r = await request(app).get(`${API}/auth/me`);
    expect(r.headers['cache-control']).toBe('no-store');
  });

  it('errors carry `error` and `code` beside the fields the apps read today', async () => {
    const r = await request(app).post(`${API}/auth/otp/request`).send({ phone: '12' }).expect(400);
    expect(r.body).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    expect(r.body.error).toMatch(/phone/);
    const nf = await request(app).get(`${API}/no-such-thing`).expect(404);
    expect(nf.body.code).toBe('NOT_FOUND');
  });

  it('a body that is not valid JSON is a 400, not a 500', async () => {
    const r = await request(app).post(`${API}/auth/otp/request`).set('Content-Type', 'application/json').send('{"phone":').expect(400);
    expect(r.body.error).toBe('The request could not be read.');
  });
});

describe('platform owner alert', () => {
  it('emails PLATFORM_ALERT_EMAILS when an association registers, without holding up the sign-up', async () => {
    const { default: logger } = await import('../src/utils/logger');
    const seen = vi.spyOn(logger, 'info');
    process.env.PLATFORM_ALERT_EMAILS = 'owner@integratatech.test';
    try {
      const s = await society('Lake View Residency');
      await vi.waitFor(() => expect(seen.mock.calls.some(([m]) => String(m).includes('to owner@integratatech.test: New SmartAppt Gold sign-up: Lake View Residency'))).toBe(true));
      const call = seen.mock.calls.find(([m]) => String(m).includes('New SmartAppt Gold sign-up'))!;
      const text = (call[1] as { text: string }).text;
      expect(text).toContain('Asha Manager (');
      expect(text).toContain('Where: Chennai, Tamil Nadu');
      expect(text).toContain('Plan: Free trial, trial until');
      expect(s.manager.association_id).toBeTruthy();
    } finally {
      delete process.env.PLATFORM_ALERT_EMAILS;
      seen.mockRestore();
    }
  });
});
