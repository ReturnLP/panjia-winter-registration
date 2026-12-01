import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildRunningHeats,
  seededShuffle,
  splitIntoHeats,
  spreadByClass
} from '../public/order-book.js';

function runner(index, overrides = {}) {
  return {
    id: `entry-${index}`,
    grade: 5,
    classNo: (index % 7) + 1,
    gender: '男',
    gradeName: '五年级',
    distance: '900米',
    ...overrides
  };
}

function adjacentClassConflicts(entries) {
  let conflicts = 0;
  for (let index = 1; index < entries.length; index += 1) {
    if (entries[index].classNo === entries[index - 1].classNo) conflicts += 1;
  }
  return conflicts;
}

test('randomized running positions keep same-class students apart', () => {
  const entries = Array.from({ length: 14 }, (_, index) => runner(index));
  const arranged = spreadByClass(entries, 'class-separation-seed');
  assert.equal(arranged.length, 14);
  assert.equal(adjacentClassConflicts(arranged), 0);
  assert.notDeepEqual(
    arranged.map((entry) => entry.id),
    entries.map((entry) => entry.id)
  );
});

test('same seed is stable and a different seed changes the draw', () => {
  const entries = Array.from({ length: 14 }, (_, index) => runner(index));
  const first = seededShuffle(entries, 'seed-a');
  const repeated = seededShuffle(entries, 'seed-a');
  const second = seededShuffle(entries, 'seed-b');
  assert.deepEqual(first.map((entry) => entry.id), repeated.map((entry) => entry.id));
  assert.notDeepEqual(first.map((entry) => entry.id), second.map((entry) => entry.id));
});

test('running heats separate grades and genders and stay at or below fourteen', () => {
  const entries = [
    ...Array.from({ length: 28 }, (_, index) => runner(index)),
    ...Array.from({ length: 14 }, (_, index) => runner(index + 28, {
      grade: 6,
      gradeName: '六年级',
      gender: '女'
    }))
  ];
  const heats = buildRunningHeats(entries, 'heat-seed');
  assert.equal(heats.length, 3);
  assert.ok(heats.every((heat) => heat.entries.length <= 14));
  assert.deepEqual(
    heats.map((heat) => heat.entries.length),
    [14, 14, 14]
  );
  assert.ok(heats.every((heat) => new Set(heat.entries.map((entry) => entry.grade)).size === 1));
  assert.ok(heats.every((heat) => new Set(heat.entries.map((entry) => entry.gender)).size === 1));
});

test('oversized groups split into balanced heats under the fourteen-person cap', () => {
  const entries = Array.from({ length: 25 }, (_, index) => runner(index));
  assert.deepEqual(
    splitIntoHeats(entries).map((heat) => heat.length),
    [13, 12]
  );
});
