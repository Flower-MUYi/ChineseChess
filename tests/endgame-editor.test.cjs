const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const code = ['constants.js','engine.js','replay.js'].map(f=>fs.readFileSync(path.join(__dirname,'../ChineseChessJS',f),'utf8')).join('\n');
function setup() {
  const ui = { 'eval-bar-red': {style:{width:'62%'}}, 'ai-telemetry-text':{textContent:'深8'} };
  const context=vm.createContext({document:{getElementById:id=>ui[id]||null},setTimeout(){},window:{addEventListener(){}}});
  vm.runInContext('class Xiangqi3DApp {}\n'+code, context);
  const app=vm.runInContext([
    'const app = new Xiangqi3DApp();',
    'app.engine = new XiangqiEngine();',
    'app.editorFirstTurn = RED;',
    "for (const key of ['clearLegalMoveIndicators','clearCheckmateVFX','clearCheckmateHighlights','syncPiecesFromEngine','updateUI','updateRestartButtonLabel','setLastMoveMarkers','showCenterCallout','initReplaySession','setGameMode']) app[key] = () => {};",
    "app.showIllegalMovePrompt = msg => { app.problem = msg; };",
    "app.resetTelemetryUI = () => { document.getElementById('ai-telemetry-text').textContent = '残局'; };",
    'app.sfx = {playSelect(){}};',
    'app;'
  ].join('\n'),context);
  return {app,ui};
}
test('closing the workshop discards changes and preserves the running game',()=>{
  const {app,ui}=setup();
  const engine=app.engine;
  const move=engine.getLegalMoves(6,4)[0];
  engine.makeMove(move);
  const board=engine.board, history=engine.history, turn=engine.turn;
  assert.equal(history.length,1);
  app.enterEndgameEditor();
  assert.notEqual(app.engine,engine);
  app.clearEditorBoard();
  app.editBoardSquare(9,4);
  app.toggleEditorTurn();
  app.exitEndgameEditor(false);
  assert.equal(app.engine,engine);
  assert.equal(app.engine.board,board);
  assert.equal(app.engine.history,history);
  assert.equal(app.engine.turn,turn);
  assert.equal(app.engine.history.length,1);
  assert.equal(ui['ai-telemetry-text'].textContent,'深8');
});
test('start keeps the draft only when each side has one king',()=>{
  const {app}=setup();
  const engine=app.engine;
  app.enterEndgameEditor();
  const draft=app.engine;
  app.chooseEditorPiece('r','k');
  app.editBoardSquare(9,3);
  app.exitEndgameEditor(true);
  assert.equal(app.endgameEditor,true);
  assert.match(app.problem.message,/各有一枚/);
  app.editBoardSquare(9,3);
  app.exitEndgameEditor(true);
  assert.equal(app.endgameEditor,false);
  assert.equal(app.engine,draft);
  assert.notEqual(app.engine,engine);
  assert.equal(app.engine.history.length,0);
});
test('FEN accepts w/r/b and rejects bad turns or duplicate kings',()=>{
  const {app}=setup();
  const base='4k4/9/9/9/9/9/9/9/9/';
  assert.equal(app.parseFENToBoard(base+'4K4 w').turn,'r');
  assert.equal(app.parseFENToBoard(base+'4K4 r').turn,'r');
  assert.equal(app.parseFENToBoard(base+'4K4 b').turn,'b');
  assert.equal(app.parseFENToBoard(base+'4K4 invalid'),null);
  assert.equal(app.parseFENToBoard(base+'3KK4 w'),null);
});
