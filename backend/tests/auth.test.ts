// Signing in by phone: OTP (switched off in tests, as on demo environments), M-PIN, refresh, sign-out.
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { API, app, prisma, society, type Society } from './helpers';

let s: Society;
beforeAll(async () => { s = await society(); });

describe('sign-in', () => {
  it('OTP request and verify give tokens and the person', async () => {
    const resident = s.residents[0];
    const phone = (await prisma.user.findUniqueOrThrow({ where: { id: resident.id } })).phone;
    const req1 = await request(app).post(`${API}/auth/otp/request`).send({ phone }).expect(200);
    expect(req1.body.data.otp_required).toBe(false);
    const v = await request(app).post(`${API}/auth/otp/verify`).send({ phone, otp: '0000' }).expect(200);
    expect(v.body.data.access_token).toBeTruthy();
    expect(v.body.data.refresh_token).toBeTruthy();
    expect(v.body.data.user).toMatchObject({ id: resident.id, role: 'RESIDENT', association_id: s.associationId, unit_id: resident.unit_id });

    const me = await request(app).get(`${API}/auth/me`).set('Authorization', `Bearer ${v.body.data.access_token}`).expect(200);
    expect(me.body.data.id).toBe(resident.id);

    // M-PIN: set it, then sign in with it; a wrong one is refused.
    await request(app).post(`${API}/auth/mpin/set`).set('Authorization', `Bearer ${v.body.data.access_token}`).send({ mpin: '4321' }).expect(200);
    expect((await request(app).get(`${API}/auth/mpin/status`).query({ phone }).expect(200)).body.data.has_mpin).toBe(true);
    const m = await request(app).post(`${API}/auth/mpin/verify`).send({ phone, mpin: '4321' }).expect(200);
    expect(m.body.data.access_token).toBeTruthy();
    const wrong = await request(app).post(`${API}/auth/mpin/verify`).send({ phone, mpin: '1111' });
    expect(wrong.status).toBeGreaterThanOrEqual(400);

    // Refresh gives a new access token; signing out ends the refresh tokens.
    const r = await request(app).post(`${API}/auth/token/refresh`).send({ refresh_token: v.body.data.refresh_token }).expect(200);
    expect(r.body.data.access_token).toBeTruthy();
    await request(app).post(`${API}/auth/logout`).set('Authorization', `Bearer ${v.body.data.access_token}`).expect(200);
    const after = await request(app).post(`${API}/auth/token/refresh`).send({ refresh_token: v.body.data.refresh_token });
    expect(after.status).toBe(401);
  });

  it('an unknown phone number cannot sign in', async () => {
    const r = await request(app).post(`${API}/auth/otp/verify`).send({ phone: '+919000000001', otp: '0000' });
    expect([401, 404]).toContain(r.status);
  });

  it('a deactivated person is refused even with a valid token', async () => {
    const c = s.committee;
    const phone = (await prisma.user.findUniqueOrThrow({ where: { id: c.id } })).phone;
    const v = await request(app).post(`${API}/auth/otp/verify`).send({ phone, otp: '0000' }).expect(200);
    await prisma.user.update({ where: { id: c.id }, data: { is_active: false } });
    await request(app).get(`${API}/auth/me`).set('Authorization', `Bearer ${v.body.data.access_token}`).expect(401);
    await prisma.user.update({ where: { id: c.id }, data: { is_active: true } });
  });
});
