function createRandom(seed) {
  let state = 2166136261;
  const text = String(seed);
  for (let index = 0; index < text.length; index += 1) {
    state ^= text.charCodeAt(index);
    state = Math.imul(state, 16777619);
  }
  return () => {
    state += 0x6D2B79F5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function seededShuffle(items, seed) {
  const result = [...items];
  const random = createRandom(seed);
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

function classKey(entry) {
  return `${entry.grade}-${entry.classNo}`;
}

function entriesByClass(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const key = classKey(entry);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  return groups;
}

export function spreadByClass(entries, seed) {
  if (entries.length < 2) return [...entries];

  const groups = entriesByClass(entries);
  for (const [key, list] of groups) {
    groups.set(key, seededShuffle(list, `${seed}:class:${key}`));
  }

  const output = [];
  let round = 0;
  while (output.length < entries.length) {
    const available = [...groups.keys()].filter((key) => groups.get(key).length > 0);
    const order = seededShuffle(available, `${seed}:round:${round}`);
    const previousClass = output.length
      ? classKey(output[output.length - 1])
      : null;

    if (order[0] === previousClass && order.length > 1) {
      const swapIndex = order.findIndex((key, index) => index > 0 && key !== previousClass);
      [order[0], order[swapIndex]] = [order[swapIndex], order[0]];
    }

    for (const key of order) {
      const next = groups.get(key).shift();
      if (next) output.push(next);
    }
    round += 1;
  }
  return output;
}

export function splitIntoHeats(entries, maxHeatSize = 14) {
  if (entries.length <= maxHeatSize) return [entries];
  const heatCount = Math.ceil(entries.length / maxHeatSize);
  const baseSize = Math.floor(entries.length / heatCount);
  const remainder = entries.length % heatCount;
  const heats = [];
  let offset = 0;

  for (let index = 0; index < heatCount; index += 1) {
    const size = baseSize + (index < remainder ? 1 : 0);
    heats.push(entries.slice(offset, offset + size));
    offset += size;
  }
  return heats;
}

export function buildRunningHeats(entries, seed) {
  const groups = new Map();
  for (const entry of entries) {
    const key = `${entry.grade}-${entry.gender}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }

  const sortedKeys = [...groups.keys()].sort((left, right) => {
    const [leftGrade, leftGender] = left.split('-');
    const [rightGrade, rightGender] = right.split('-');
    return Number(leftGrade) - Number(rightGrade) ||
      (leftGender === rightGender ? 0 : leftGender === '男' ? -1 : 1);
  });

  const heats = [];
  for (const key of sortedKeys) {
    const groupEntries = groups.get(key);
    const first = groupEntries[0];
    const groupedEntries = spreadByClass(
      groupEntries,
      `${seed}:run-group:${key}`
    );
    const groupHeats = splitIntoHeats(groupedEntries);

    groupHeats.forEach((heatEntries, index) => {
      heats.push({
        entries: spreadByClass(
          heatEntries,
          `${seed}:run-heat:${key}:${index}`
        ),
        gradeName: first.gradeName,
        gender: first.gender,
        distance: first.distance,
        heatNumber: index + 1,
        heatCount: groupHeats.length
      });
    });
  }
  return heats;
}
