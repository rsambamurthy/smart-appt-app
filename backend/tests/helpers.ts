/**
 * Shared test set-up for the API safety net: a new association per test file (through the public registration, so it
 * gets its free trial and chart of accounts like a real one), people with each role, and their access tokens.
 */
import request from 'supertest';
import { UserRole } from '@prisma/client';
import { app } from '../src/app';
import prisma from '../src/config/database';
import { signAccessToken } from '../src/config/jwt';

export { app, prisma };
export const API = '/api/v1';

let seq = Math.floor(Math.random() * 9e6);
/** A fresh Indian mobile number (+91 and 10 digits). */
export const newPhone = () => `+919${String(1e8 + (seq++ % 9e8)).slice(-9)}`;

type Who = { id: string; association_id: string; role: UserRole; unit_id: string | null };
export const tokenFor = (u: Who) => signAccessToken({ sub: u.id, aid: u.association_id, role: u.role, unit_id: u.unit_id });

/** A client that sends a person's token on every call. */
export function as(u: Who | null) {
  const auth = (r: request.Test) => (u ? r.set('Authorization', `Bearer ${tokenFor(u)}`) : r);
  return {
    get: (url: string) => auth(request(app).get(url)),
    post: (url: string, body?: object) => auth(request(app).post(url)).send(body ?? {}),
    put: (url: string, body?: object) => auth(request(app).put(url)).send(body ?? {}),
    patch: (url: string, body?: object) => auth(request(app).patch(url)).send(body ?? {}),
    del: (url: string) => auth(request(app).delete(url)),
  };
}

export interface Society {
  associationId: string;
  manager: Who;
  treasurer: Who;
  committee: Who;
  units: { id: string; flat_number: string }[];
  residents: Who[];
}

/** Registers an association and adds a treasurer, a committee member, three flats and a resident in each. */
export async function society(name = `Test Residency ${seq}`): Promise<Society> {
  const adminPhone = newPhone();
  const r = await request(app).post(`${API}/associations/register`).send({ name, city: 'Chennai', state: 'Tamil Nadu', pincode: '600001', admin_name: 'Asha Manager', admin_phone: adminPhone });
  if (r.status >= 300) throw new Error(`register failed ${r.status}: ${JSON.stringify(r.body)}`);
  const manager = await prisma.user.findFirstOrThrow({ where: { phone: adminPhone, deleted_at: null } });
  const associationId = manager.association_id;
  const make = (role: UserRole, name: string, unit_id: string | null = null) =>
    prisma.user.create({ data: { association_id: associationId, phone: newPhone(), name, role, unit_id, is_active: true, is_owner: !!unit_id } });
  const treasurer = await make(UserRole.TREASURER, 'Kavya Treasurer');
  const committee = await make(UserRole.COMMITTEE, 'Ravi Committee');
  const units = [];
  for (const [i, flat] of ['A-101', 'A-102', 'B-201'].entries()) {
    units.push(await prisma.unit.create({ data: { association_id: associationId, flat_number: flat, block: flat[0], floor: i + 1, area_sqft: 1000 + i * 100, unit_type: '2BHK' } }));
  }
  const residents = [];
  for (const u of units) residents.push(await make(UserRole.RESIDENT, `Resident ${u.flat_number}`, u.id));
  return { associationId, manager, treasurer, committee, units: units.map((u) => ({ id: u.id, flat_number: u.flat_number })), residents };
}

/** Today as YYYY-MM-DD. */
export const today = () => new Date().toISOString().slice(0, 10);
