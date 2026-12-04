const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function load(context, file) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../ChineseChessJS', file), 'utf8'), context, { filename: file });
}

function setup(protocol = 'https:') {
  const workers = [];
  const timers = new Map();
  const revoked = [];
  class Worker {
    constructor(url) {
      this.url = url;
      workers.push(this);
    }
    postMessage(data) { this.data = data; }
    terminate() { this.terminated = true; }
  }
  const context = vm.createContext({
    window: { location: { protocol } },
    document: { getElementById: () => null },
    Worker,
    Blob,
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL: url => revoked.push(url) },
    setTimeout(fn, delay) {
      const id = Symbol();
      timers.set(id, { fn, delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); }
  });
  for (const file of ['constants.js', 'engine.js', 'ai-worker.js', 'app.js', 'share-qr.js']) load(context, file);
  const app = vm.runInContext('Object.create(Xiangqi3DApp.prototype)', context);
  app.engine = vm.runInContext('new XiangqiEngine()', context);
  for (const method of [
    'updateUI', 'updateTelemetryUI', 'resetTelemetryUI', 'hideCycleWarningBanner',
    'hideIllegalMovePrompt', 'closeModalOnly', 'toggleVFXDrawer', 'clearCheckmateHighlights',
    'clearCheckmateVFX', 'clearAllTransientVFX', 'syncPiecesFromEngine', 'updatePiecesOrientation',
    'updateRestartButtonLabel', 'initReplaySession', 'setLastMoveMarkers', 'updateTacticalGlowState',
    'clearLegalMoveIndicators', 'updateReplayPanelUI', 'setReplayControlsEnabled'
  ]) app[method] = () => {};
  app.sfx = { playSelect() {} };
  return { app, workers, timers, revoked };
}

function moveKey(move) {
  return [move.fr, move.fc, move.tr, move.tc].join(',');
}

test('starts the URL worker on HTTPS and releases the Blob URL on file pages', () => {
  const online = setup();
  online.app.initAIWorker();
  assert.match(online.workers[0].url, /^ChineseChessJS\/ai-worker\.js/);
  const local = setup('file:');
  local.app.initAIWorker();
  assert.equal(local.workers[0].url, 'blob:test');
  assert.deepEqual(local.revoked, ['blob:test']);
});

test('normal result clears its timeout and delivers one move', () => {
  const { app, workers, timers } = setup();
  const delivered = [];
  app.requestAIMove('r', 'easy', move => delivered.push(move));
  const move = app.engine.getAllLegalMoves('r')[0];
  workers[0].onmessage({ data: { type: 'progress' } });
  assert.equal(timers.size, 1);
  workers[0].onmessage({ data: { type: 'result', move } });
  workers[0].onmessage({ data: { type: 'result', move } });
  assert.deepEqual(delivered, [move]);
  assert.equal(timers.size, 0);
});

for (const failure of ['timeout', 'worker error']) {
  test(failure + ' uses a legal alternative and ignores a late result', () => {
    const { app, workers, timers } = setup();
    const legal = app.engine.getAllLegalMoves('r');
    app.engine.getForbiddenRepetitionMoves = () => [legal[0]];
    const delivered = [];
    app.requestAIMove('r', 'easy', move => delivered.push(move));
    if (failure === 'timeout') {
      const [{ fn, delay }] = timers.values();
      assert.equal(delay, 5000);
      fn();
    } else {
      workers[0].onerror();
    }
    assert.equal(workers[0].terminated, true);
    assert.equal(timers.size, 0);
    assert.equal(delivered.length, 1);
    assert.ok(legal.some(move => moveKey(move) === moveKey(delivered[0])));
    assert.notEqual(moveKey(delivered[0]), moveKey(legal[0]));
    workers[0].onmessage({ data: { type: 'result', move: legal[0] } });
    assert.equal(delivered.length, 1);
  });
}

for (const action of ['undoMove', 'restartGame', 'jumpToReplayStep']) {
  test(action + ' cancels pending AI work before replacing the position', () => {
    const { app, workers, timers } = setup();
    const startingBoard = JSON.stringify(app.engine.board);
    const startingPosition = app.engine.getPositionKey(app.engine.board, 'r');
    app.engine.makeMove(app.engine.getAllLegalMoves('r')[0]);
    const snapshot = { board: JSON.parse(startingBoard), turn: 'r' };
    app.gameMode = 'pvp';
    app.replaySnapshots = [snapshot];
    app.replayStepIndex = 0;
    app.replayMode = action === 'jumpToReplayStep';
    app.requestAIMove('b', 'easy', () => assert.fail('stale callback'));
    app[action](...(app.replayMode ? [0] : []));
    assert.equal(workers[0].terminated, true);
    assert.equal(timers.size, 0);
    assert.equal(app.engine.turn, 'r');
    assert.equal(app.engine.getPositionKey(app.engine.board, 'r'), startingPosition);
    if (action !== 'restartGame') assert.equal(JSON.stringify(app.engine.board), startingBoard);
    workers[0].onmessage({ data: { type: 'result', move: null } });
  });
}

for (const variant of ['xiangqi', 'jieqi']) {
  test(variant + ' worker chooses a legal opening move and undo restores the position', () => {
    const { app } = setup();
    const { engine } = app;
    engine.reset(variant);
    const before = JSON.stringify(engine.board);
    const moves = engine.getAllLegalMoves('r');
    const hiddenMove = moves.find(move => engine.board[move.fr][move.fc].isHidden);
    const forbiddenMoves = hiddenMove ? moves.filter(move => move !== hiddenMove) : [];
    const output = [];
    const self = { postMessage: message => output.push(message) };
    load(vm.createContext({ self }), 'ai-worker.js');
    self.onmessage({ data: { board: engine.cloneBoard(engine.board), turn: 'r', difficulty: 'easy', variantMode: variant, forbiddenMoves } });
    const result = output.at(-1);
    assert.equal(result.type, 'result');
    assert.ok(moves.some(move => moveKey(move) === moveKey(result.move)));
    const played = engine.makeMove(result.move);
    assert.equal(played.flipped, variant === 'jieqi');
    assert.equal(engine.turn, 'b');
    engine.undoLastMove();
    assert.equal(engine.turn, 'r');
    assert.equal(engine.history.length, 0);
    assert.equal(JSON.stringify(engine.board), before);
  });
}


test('horse leg, elephant eye, cannon screen and facing generals', () => {
  const { app: { engine } } = setup();
  engine.board = Array.from({ length: 10 }, () => Array(9).fill(null));
  function place(r, c, type, color = 'r') {
    engine.board[r][c] = { type, color };
  }
  function canMove(fr, fc, tr, tc) {
    return engine.getLegalMoves(fr, fc).some(move => move.tr === tr && move.tc === tc);
  }

  place(0, 4, 'k', 'b');
  place(9, 4, 'k');
  place(5, 4, 'r');
  assert.equal(canMove(5, 4, 5, 3), false);

  place(7, 1, 'n');
  assert.equal(canMove(7, 1, 5, 2), true);
  place(6, 1, 'p');
  assert.equal(canMove(7, 1, 5, 2), false);

  place(9, 2, 'b');
  assert.equal(canMove(9, 2, 7, 0), true);
  place(8, 1, 'p');
  assert.equal(canMove(9, 2, 7, 0), false);

  place(7, 7, 'c');
  place(2, 7, 'r', 'b');
  assert.equal(canMove(7, 7, 2, 7), false);
  place(5, 7, 'p');
  assert.equal(canMove(7, 7, 2, 7), true);
});
