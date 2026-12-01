import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createRegistrationServer } from '../src/app.mjs';

test('public registration is stored and visible only after admin login', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'panjia-registration-'));
  const server = await createRegistrationServer({
    dbPath: join(directory, 'test.db'),
    adminPassword: 'correct-horse-battery-staple'
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  context.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });

  const orderBookModule = await fetch(`${baseUrl}/order-book.js`);
  assert.equal(orderBookModule.status, 200);

  const createResponse = await fetch(`${baseUrl}/api/registrations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      project: 'single',
      grade: 3,
      classNo: 2,
      name: '测试学生',
      gender: '女'
    })
  });
  assert.equal(createResponse.status, 201);

  const unauthorized = await fetch(`${baseUrl}/api/admin/registrations`);
  assert.equal(unauthorized.status, 401);

  const badLogin = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'wrong-password' })
  });
  assert.equal(badLogin.status, 401);

  const loginResponse = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'correct-horse-battery-staple' })
  });
  assert.equal(loginResponse.status, 200);
  const cookie = loginResponse.headers.get('set-cookie').split(';')[0];

  const entriesResponse = await fetch(`${baseUrl}/api/admin/registrations`, {
    headers: { Cookie: cookie }
  });
  assert.equal(entriesResponse.status, 200);
  const payload = await entriesResponse.json();
  assert.equal(payload.entries.length, 1);
  assert.equal(payload.entries[0].name, '测试学生');
  assert.equal(payload.entries[0].classNo, 2);
});
