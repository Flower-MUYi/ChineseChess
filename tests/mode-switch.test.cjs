const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = ['constants', 'engine', 'app', 'online', 'replay', 'vfx-core']
  .map(name => fs.readFileSync(path.join(__dirname, '../ChineseChessJS', name + '.js'), 'utf8')).join('\n');
function setup() {
  const dialog = { open: false, showModal() { this.open = true; }, close() { this.open = false; } };
  const fields = new Map(['title', 'message', 'apply', 'cancel'].map(k => ['match-change-' + k, { focus() {} }]));
  fields.set('match-change-dialog', dialog);
  const c = vm.createContext({ document: { readyState: 'loading', addEventListener() {},
    getElementById: id => fields.get(id) || null }, window: { addEventListener() {} }, Peer() {}, URL, setTimeout, clearTimeout });
  vm.runInContext(source, c);
  const a = vm.runInContext('Object.create(Xiangqi3DApp.prototype)', c);
  a.engine = vm.runInContext('new XiangqiEngine()', c);
  a.variantMode = 'xiangqi'; a.gameMode = 'pvp';
  a.variantRegistry = [{ id: 'xiangqi', name: '象棋' }, { id: 'jieqi', name: '揭棋' }];
  a.sfx = { playSelect() {} };
  for (const k of ['updateUI', 'updatePiecesOrientation', 'updateTacticalGlowState', 'resetTelemetryUI', 'showCenterCallout']) a[k] = () => {};
  const play = () => a.engine.makeMove(a.engine.getLegalMoves(6, 0).find(m => m.tr === 5));
  const key = () => JSON.stringify([a.engine.board, a.engine.history, a.engine.turn]);
  return { a, dialog, play, key, fields };
}

test('re-selecting either existing rule is a no-op, including custom and hidden positions', () => {
  for (const rule of ['xiangqi', 'jieqi']) {
    const { a, dialog, key } = setup();
    a.variantMode = a.engine.variantMode = rule;
    a.engine.reset(rule);
    a.customEndgameSnapshot = a.engine.cloneBoard();
    const before = key(), sameEngine = a.engine;
    a.restartGame = () => assert.fail('same rule must not redeal hidden pieces');
    a.selectChessVariant(rule);
    assert.equal(dialog.open, false); assert.equal(a.engine, sameEngine); assert.equal(key(), before);
  }
});

test('Esc keeps the live board and history; confirming replaces it once', () => {
  const { a, dialog, key, play } = setup(); play();
  const before = key(); let resets = 0;
  a.restartGame = () => { resets++; a.engine.variantMode = a.variantMode; a.engine.reset(a.variantMode); };
  a.selectChessVariant('jieqi'); assert.equal(dialog.open, true); assert.equal(key(), before);
  dialog.oncancel({ preventDefault() {} });
  assert.equal(dialog.open, false); assert.equal(a.variantMode, 'xiangqi'); assert.equal(key(), before);
  a.selectChessVariant('jieqi'); a.resolveMatchChange(true); a.resolveMatchChange(true);
  assert.equal(resets, 1); assert.equal(a.variantMode, 'jieqi'); assert.equal(a.engine.history.length, 0);
});

test('changing a thinking opponent preserves every piece and cancels only the outgoing AI; repeated choices are inert', () => {
  const { a, play, key } = setup(); play();
  const before = key(); let aborted = 0, restarted = 0;
  a.gameMode = 'easy'; a.isBusy = true; a.activeAIRequest = { payload: { difficulty: 'easy' } };
  a.cancelPendingAIMoves = () => { aborted++; a.activeAIRequest = null; };
  a.onTurnFinished = () => { restarted++; };
  a.requestGameMode('easy'); assert.equal(aborted, 0);
  a.requestGameMode('hard'); assert.equal(a.gameMode, 'hard'); assert.equal(key(), before);
  assert.equal(aborted, 1); assert.equal(restarted, 1);
  a.requestGameMode('pvp'); assert.equal(restarted, 1);
  a.onlineRole = 'r'; a.requestGameMode('easy'); assert.equal(a.gameMode, 'pvp');
});

test('canceling a change during workshop or replay does not exit it or discard the draft', () => {
  for (const kind of ['endgameEditor', 'replayMode']) {
    const { a, dialog, key } = setup(); const before = key();
    a[kind] = true;
    a.exitEndgameEditor = a.exitReplayMode = () => assert.fail('canceled change exited study');
    a.selectChessVariant('jieqi'); assert.equal(dialog.open, true);
    a.resolveMatchChange(false); assert.equal(a[kind], true); assert.equal(key(), before);
  }
});

test('room number and QR invitations share confirmation; invited FEN never touches a board before joining', () => {
  const { a, dialog, key, play, fields } = setup(); play();
  const before = key(); const joins = [];
  a.joinOnlineRoom = code => joins.push(code);
  a.loadBoardFromFEN = () => assert.fail('scanning must not pre-load an invite FEN');
  fields.set('join-room-input', { value: 'BAD', focus() {} });
  a.joinOnlineRoomFromInput(); assert.equal(dialog.open, false); assert.deepEqual(joins, []);
  fields.get('join-room-input').value = 'ab1234';
  a.joinOnlineRoomFromInput(); assert.equal(dialog.open, true); a.resolveMatchChange(false);
  a.handleScannedQRText('https://example.com/?room=ab1234&fen=unsafe-preview');
  assert.equal(dialog.open, true); assert.equal(key(), before); assert.deepEqual(joins, []);
  a.resolveMatchChange(true); assert.deepEqual(joins, ['AB1234']);
  a.onlineRole = 'r'; a.handleScannedQRText('ab1234'); assert.equal(dialog.open, false); assert.equal(joins.length, 1);
});

test('leaving a waiting room needs explicit agreement, and a stale confirmation cannot close a new room', () => {
  const { a, dialog } = setup(); let exits = 0;
  a.disconnectOnline = () => { exits++; }; a.onlineRole = 'r'; a._onlineSessionToken = 1;
  a.requestLeaveOnlineRoom(); assert.equal(dialog.open, true); a.resolveMatchChange(false); assert.equal(exits, 0);
  a.requestLeaveOnlineRoom(); a._onlineSessionToken++; a.resolveMatchChange(true); assert.equal(exits, 0);
  a.requestLeaveOnlineRoom(); a.resolveMatchChange(true); assert.equal(exits, 1);
});

test('drills never discard a live game without consent; untouched and completed drills can be browsed directly', () => {
  const { a, dialog, key, play } = setup(); let starts = 0;
  a.startUltimateDrill = () => { starts++; a._drillStartSnapshot = a.customEndgameSnapshot = {}; };
  a.previewUltimateVFX('double_chariot'); assert.equal(starts, 1); assert.equal(dialog.open, false);
  a.previewUltimateVFX('horse_cannon'); assert.equal(starts, 2);
  play(); a.gameOver = true; a.previewUltimateVFX('royal_gaze'); assert.equal(starts, 3);
  a.gameOver = false; a.customEndgameSnapshot = null; const before = key();
  a.previewUltimateVFX('royal_gaze'); assert.equal(dialog.open, true);
  a.resolveMatchChange(false); assert.equal(starts, 3); assert.equal(key(), before);
  a.onlineRole = 'b'; a.previewUltimateVFX('royal_gaze'); assert.equal(dialog.open, false); assert.equal(starts, 3);
});
