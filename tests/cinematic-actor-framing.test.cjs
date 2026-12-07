const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ctx = vm.createContext({ Xiangqi3DApp: class {} });
vm.runInContext(fs.readFileSync(path.join(__dirname, '../ChineseChessJS/vfx-core.js'), 'utf8'), ctx);
const cameraHelpers = ctx.Xiangqi3DApp.prototype;
const solve = (points, limitX, limitY, state = { x: 0, y: 0, retreat: 0 }, dt = 0.016) =>
  cameraHelpers.solveCinematicFraming(consume => points.forEach(p => consume(...p)), limitX, limitY, 0.35, state, dt);

function assertFits(points, shift, halfX, halfY) {
  for (const [x, y, z] of points) {
    const depth = z + shift.retreat;
    assert.ok(depth >= 0.35 - 1e-10, 'not through the near plane');
    assert.ok(Math.abs(x - shift.x) <= halfX * depth + 1e-10, 'within horizontal safe area');
    assert.ok(Math.abs(y - shift.y) <= halfY * depth + 1e-10, 'within vertical safe area');
  }
}

test('already-safe actor leaves the authored close-up unchanged', () => {
  const actor = [[-0.9, -0.5, 4.4], [1.15, 1.4, 5.1]];
  const shift = solve(actor, 0.36, 0.29);
  assert.deepEqual(shift, { x: 0, y: 0, retreat: 0 });
});

test('a single rising or falling actor gets a small translation instead of a gratuitous zoom', () => {
  const rising = [[-0.5, 2.05, 3], [0.5, 3.0, 3.5]];
  const falling = rising.map(([x, y, z]) => [x, -y, z]);
  const up = solve(rising, 0.42, 0.31);
  const down = solve(falling, 0.42, 0.31);
  assert.ok(up.y > 0);
  assert.equal(down.y, -up.y);
  assert.equal(up.retreat, 0);
  assert.equal(down.retreat, 0);
  assertFits(rising, up, 0.42, 0.31);
  assertFits(falling, down, 0.42, 0.31);
});

test('multiple focal actors at different depths fit the real safe aperture in landscape and portrait', () => {
  // Includes a high weapon tip, a forward cannon low in frame, and a wide chariot.
  const action = [[0.94, 6.2, 8], [2.8, -1.9, 1.4], [-5, 0.3, 9], [3.5, -0.4, 1.0]];
  for (const [halfX, halfY] of [[0.76, 0.26], [0.22, 0.38], [0.62, 0.35]]) {
    const shift = solve(action, halfX, halfY);
    assert.ok(shift.retreat > 0);
    assertFits(action, shift, halfX, halfY);
  }
});

test('fit applies on the same frame but its release damps rather than jumping', () => {
  const split = [[-4, -3, 1], [3, 4, 2.8]];
  const shift = solve(split, 0.3, 0.3);
  const before = { ...shift };
  const gentle = [[0, 0, 12]];
  solve(gentle, 0.3, 0.3, shift);
  assert.ok(shift.retreat < before.retreat && shift.retreat > 0);
  for (let i = 0; i < 100; i++) solve(gentle, 0.3, 0.3, shift);
  assert.ok(shift.retreat < 1e-5);
  assertFits(gentle, shift, 0.3, 0.3);
  solve(split, 0.3, 0.3, shift);
  assertFits(split, shift, 0.3, 0.3);
});

test('a point initially behind the camera is brought back in front of the near plane', () => {
  const actors = [[0, 0, -3], [0.4, 0.6, 3.1]];
  assertFits(actors, solve(actors, 0.5, 0.5), 0.5, 0.5);
});
