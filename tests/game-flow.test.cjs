const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = ['constants', 'engine', 'classifier', 'app', 'scenes3d', 'share-qr', 'replay']
  .map(f => fs.readFileSync(path.join(__dirname, '../ChineseChessJS', `${f}.js`), 'utf8')).join('\n');

function setup() {
  const timers = new Map();
  let id = 0;
  const context = vm.createContext({
    window: { innerWidth: 1200, addEventListener() {} },
    document: { readyState: 'loading', addEventListener() {}, getElementById() { return null; } },
    setTimeout(callback, delay) { timers.set(++id, { callback, delay }); return id; },
    clearTimeout(timer) { timers.delete(timer); }
  });
  vm.runInContext(source, context);
  const app = vm.runInContext('Object.create(Xiangqi3DApp.prototype)', context);
  app.engine = vm.runInContext('new XiangqiEngine()', context);
  app.sfx = { playSelect() {}, playCheck() {} };
  app.editorFirstTurn = 'r';
  app.gameMode = 'pvp';
  app.variantMode = 'xiangqi';
  app.pieceMeshes = new Map();
  for (const key of ['updateUI', 'clearLegalMoveIndicators', 'clearCheckmateVFX', 'clearCheckmateHighlights',
    'syncPiecesFromEngine', 'updateRestartButtonLabel', 'setLastMoveMarkers', 'showCenterCallout',
    'resetTelemetryUI', 'updatePiecesOrientation', 'updateTacticalGlowState', 'toggleVFXDrawer',
    'clearAllTransientVFX', 'hideCycleWarningBanner', 'hideIllegalMovePrompt', 'showActionBurstPopup',
    'clearGrandmasterHint3D', 'showCheckmateHighlights']) app[key] = () => {};
  app.triggerCheckmateVFX = (pattern, winner) => { app.settlement = { pattern, winner }; };
  app.initReplaySession();
  function play(fr, fc, tr, tc) {
    const move = app.engine.getLegalMoves(fr, fc).find(m => m.tr === tr && m.tc === tc);
    assert.ok(move);
    assert.equal(app.engine.board[fr][fc].color, app.engine.turn);
    const notation = app.formatChineseMoveNotation(move);
    const side = app.engine.turn;
    const { actionTag } = app.engine.makeMove(move);
    app.recordReplayStep(move, notation, side, actionTag);
  }
  return { app, timers, play, window: context.window };
}

test('confirmed new game cancels both a displayed hint and a delayed frame already dispatched', () => {
  const { app, timers, play, window } = setup();
  window.confirm = () => true;
  play(6, 0, 5, 0);
  play(3, 0, 4, 0);
  const hint = app.engine.getLegalMoves(5, 0).find(m => m.tr === 4);
  assert.ok(hint);
  app.requestAIMove = (_, __, callback) => callback(hint);
  app.requestRedGrandmasterMove();
  const [timer, { callback }] = Array.from(timers.entries()).find(([, t]) => t.delay === 650);
  app.handleRestartButton();
  assert.equal(timers.has(timer), false);
  assert.equal(app.engine.board[5][0], null);
  assert.doesNotThrow(callback);
  assert.equal(app.isBusy, false);
  assert.equal(app.engine.history.length, 0);
});

test('a response from a cancelled worker cannot consume the next request', () => {
  const { app, play } = setup();
  function installWorker() {
    const worker = { requests: [], aborted: false, postMessage(m) { this.requests.push(m); },
      terminate() { this.aborted = true; } };
    app.aiWorker = worker;
    app.bindAIWorkerEvents(worker);
    return worker;
  }
  app.initAIWorker = installWorker;
  const oldWorker = installWorker();
  play(6, 0, 5, 0);
  const results = [];
  app.requestAIMove('b', 'hard', move => results.push(['old', move]));
  const oldMessage = oldWorker.onmessage;
  app.restartGame();
  assert.equal(oldWorker.aborted, true);
  play(6, 2, 5, 2);
  app.requestAIMove('b', 'hard', move => results.push(['new', move]));
  assert.notEqual(app.aiWorker, oldWorker);
  assert.equal(app.aiWorker.requests.length, 1);
  oldMessage({ data: { type: 'result', move: { fr: 4, fc: 0, tr: 5, tc: 0 } } });
  assert.deepEqual(results, []);
  const legal = { fr: 3, fc: 0, tr: 4, tc: 0 };
  app.aiWorker.onmessage({ data: { type: 'result', move: legal } });
  assert.deepEqual(results, [['new', legal]]);
});

test('switching positions invalidates an already scheduled main-thread fallback', () => {
  const { app, timers, window } = setup();
  app.initAIWorker = () => {};
  let calls = 0;
  window.runXiangqiAIEngine = () => { calls++; return { move: null }; };
  app.requestAIMove('r', 'hard', () => assert.fail('stale callback'));
  const task = Array.from(timers.values()).find(t => t.delay === 30);
  app.restartGame();
  task.callback();
  assert.equal(calls, 0);
});

test('undoing the only opening ply of a black-to-move AI game resumes the AI', () => {
  const { app, play } = setup();
  const requested = [];
  app.requestAIMove = color => requested.push(color);
  app.enterEndgameEditor();
  app.toggleEditorTurn();
  app.exitEndgameEditor(true);
  assert.deepEqual(requested, ['b']);
  play(3, 0, 4, 0);
  app.onTurnFinished();
  app.undoMove();
  assert.equal(app.engine.history.length, 0);
  assert.equal(app.engine.turn, 'b');
  assert.equal(app.isBusy, true);
  assert.deepEqual(requested, ['b', 'b']);
});

test('entering the workshop from replay and cancelling restores the live game and exact history', () => {
  const { app, play } = setup();
  play(6, 0, 5, 0);
  play(3, 0, 4, 0);
  const before = app.exportBoardToFEN();
  app.openReplayPanel();
  assert.equal(app.engine.history.length, 0);
  app.enterEndgameEditor();
  app.exitEndgameEditor(false);
  assert.equal(app.exportBoardToFEN(), before);
  assert.equal(app.engine.history.length, 2);
  assert.equal(app.replayMoves.length, 2);
  play(6, 2, 5, 2);
  assert.equal(app.engine.history.length, 3);
  assert.equal(app.replayMoves.length, 3);
});

test('a legal terminal red-to-move position settles immediately on load, workshop start and reset', () => {
  const { app } = setup();
  const stalemate = '3k5/5r3/9/9/9/9/9/9/8r/4K4 w';
  assert.equal(app.loadBoardFromFEN(stalemate), true);
  assert.equal(app.engine.isInCheck('r'), false);
  assert.equal(app.engine.hasAnyLegalMove('r'), false);
  assert.equal(app.gameOver, true);
  assert.equal(app.replayOutcome.winnerColor, 'b');

  app.enterEndgameEditor();
  app.exitEndgameEditor(true);
  assert.equal(app.gameOver, true);
  assert.equal(app.settlement.winner, 'b');

  app.replayEndgame();
  assert.equal(app.gameOver, true);
  assert.equal(app.replayOutcome.winnerColor, 'b');
});
