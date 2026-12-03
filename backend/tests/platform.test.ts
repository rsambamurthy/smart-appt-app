// The app's outer behaviour that web and mobile clients rely on: health, error bodies, security headers, sign-in needed.
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { API, app } from './helpers';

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
