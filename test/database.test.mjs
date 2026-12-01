import assert from 'node:assert/strict';
import test from 'node:test';
import { RegistrationDatabase, ValidationError } from '../src/database.mjs';

function registration(overrides = {}) {
  return {
    project: 'run',
    grade: 5,
    classNo: 1,
    name: `学生${Math.random().toString(36).slice(2, 8)}`,
    gender: '男',
    role: '',
    pairNo: null,
    ...overrides
  };
}

test('enforces gender quotas and duplicate entries', () => {
  const database = new RegistrationDatabase(':memory:');
  try {
    database.createRegistration(registration({ name: '张同学' }));
    assert.throws(
      () => database.createRegistration(registration({ name: '张同学' })),
      (error) => error instanceof ValidationError && error.code === 'DUPLICATE'
    );
    database.createRegistration(registration({ name: '李同学' }));
    assert.throws(
      () => database.createRegistration(registration({ name: '王同学' })),
      (error) => error instanceof ValidationError && error.code === 'QUOTA_FULL'
    );
    assert.equal(database.listRegistrations().length, 2);
  } finally {
    database.close();
  }
});

test('enforces long-rope role limits', () => {
  const database = new RegistrationDatabase(':memory:');
  try {
    for (let index = 1; index <= 2; index += 1) {
      database.createRegistration(registration({
        project: 'long',
        grade: 4,
        classNo: 3,
        name: `摇绳${index}`,
        gender: '',
        role: '摇绳'
      }));
    }
    assert.throws(
      () => database.createRegistration(registration({
        project: 'long',
        grade: 4,
        classNo: 3,
        name: '额外摇绳',
        gender: '',
        role: '摇绳'
      })),
      (error) => error instanceof ValidationError && error.code === 'QUOTA_FULL'
    );
  } finally {
    database.close();
  }
});

test('enforces two students per double-rope pair', () => {
  const database = new RegistrationDatabase(':memory:');
  try {
    for (let index = 1; index <= 2; index += 1) {
      database.createRegistration(registration({
        project: 'double',
        grade: 2,
        classNo: 1,
        name: `双人${index}`,
        gender: '',
        pairNo: 1
      }));
    }
    assert.throws(
      () => database.createRegistration(registration({
        project: 'double',
        grade: 2,
        classNo: 1,
        name: '第三位',
        gender: '',
        pairNo: 1
      })),
      (error) => error instanceof ValidationError && error.code === 'QUOTA_FULL'
    );
  } finally {
    database.close();
  }
});
