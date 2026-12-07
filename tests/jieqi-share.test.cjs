const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const sources = ['constants', 'engine', 'app', 'share-qr', 'replay'].map(f =>
  fs.readFileSync(path.join(__dirname, '../ChineseChessJS', f + '.js'), 'utf8')).join('\n');
const plain = v => JSON.parse(JSON.stringify(v, (k, x) => k === 'id' ? undefined : x));
function setup(variant = 'jieqi') {
  const glyphs = [], strokes = [], qrLinks = [], view = {};
  const classList = { toggle(k, val){ this[k] = val; }, add(k){ this[k] = true; }, remove(k){ this[k] = false; } };
  for (const id of ['jieqi-poster-tier','jieqi-poster-options','share-poster-img','share-poster-qr','share-qr-notice'])
    view[id] = {classList: Object.create(classList), querySelector: () => ({ width: 220 })};
  function canvas() {
    const state = {globalAlpha: 1}, stack = [];
    const ctx = new Proxy(state, { get(o, k) {
      if (k === 'save') return () => stack.push({...o});
      if (k === 'restore') return () => Object.assign(o, stack.pop());
      if (k === 'stroke') return () => strokes.push(o.globalAlpha);
      if (k === 'measureText') return () => ({width: 100});
      if (k === 'createRadialGradient' || k === 'createLinearGradient') return () => ({addColorStop(){}});
      return o[k] ?? (()=>{});
    } });
    return { getContext: () => ctx, toDataURL: () => 'data:image/png;base64,AQ==' };
  }
  const document = {getElementById: id => view[id], createElement:canvas, readyState:'loading', addEventListener(){}};
  function QRCode(el, opts){ qrLinks.push(opts.text); }
  const ctx = vm.createContext({document, URL, btoa, atob, Blob, QRCode, setTimeout(){},
    window: { location:{ href:'https://example.org/ChineseChess.html?room=old' }, addEventListener(){} },
    logGlyph(context, char, x,y, size) { glyphs.push({char, x, y, size, alpha:context.globalAlpha}); }
  });
  vm.runInContext(sources + '\ndrawCalligraphicGlyph = (...a) => logGlyph(...a);', ctx);
  const app = vm.runInContext('Object.create(Xiangqi3DApp.prototype)', ctx);
  app.engine = vm.runInContext('new XiangqiEngine()', ctx);
  app.engine.reset(variant);
  app.variantMode = variant;
  app.sfx = {playSelect(){}};
  for (const method of ['clearLegalMoveIndicators','clearCheckmateVFX','clearCheckmateHighlights','syncPiecesFromEngine',
    'updateUI','updateRestartButtonLabel','setLastMoveMarkers','resetTelemetryUI','closeModalOnly','hideAllActionModals','hideIllegalMovePrompt'])
    app[method] = () => {};
  app.setGameMode = (mode) => {app.gameMode = mode;};
  app.initReplaySession(app.engine.board, app.engine.turn);
  return {app, glyphs, strokes, qrLinks, view};
}
function move(app, fr, fc, tr, tc) {
  const m = app.engine.getLegalMoves(fr,fc).find(m=>m.tr===tr && m.tc===tc);
  assert.ok(m, 'fixture move legal');
  const notation = app.formatChineseMoveNotation(m), mover=app.engine.turn;
  const res = app.engine.makeMove(m);
  app.recordReplayStep(m,notation,mover,res.actionTag);
}
const data = app => new URL(app.currentShareUrl).searchParams.get('replay');
test('live link and both poster choices restore the original hidden deal, flips, capture and side',()=>{
  const {app, glyphs, strokes, qrLinks, view} = setup();
  // Cannon jumps the opposing cannon to capture a hidden horse-position piece.
  move(app,7,1,0,1);
  const final = plain(app.engine.board), initial = plain(app.replaySnapshots[0].board);
  assert.equal(app.engine.capturedBlack[0].isHidden,true);
  app.shareCurrentBoard();
  const link = app.currentShareUrl;
  const hidden = app.engine.board.flat().filter(p=>p?.isHidden);
  assert.equal(glyphs.filter(g=>g.size===42).length,0);
  assert.equal(strokes.filter(alpha => alpha === 0.18).length, 0);
  strokes.length = 0;
  app.setJieqiPosterTier('ghost');
  assert.deepEqual(glyphs.filter(g=>g.size===42).map(g=>[g.char,g.alpha]), Array.from(hidden, p=>[p.realChar,0.82]));
  assert.equal(strokes.filter(alpha => alpha === 0.18).length, hidden.length * 9);
  glyphs.length=0;
  strokes.length=0;
  app.setJieqiPosterTier('hidden');
  assert.equal(strokes.filter(alpha => alpha === 0.18).length, 0);
  assert.equal(glyphs.filter(g=>g.size===42).length,0);
  assert.equal(app.currentShareUrl,link);
  assert.deepEqual(qrLinks,[link,link,link]);
  assert.equal(view['jieqi-poster-options'].classList.hidden,false);
  const receiver=setup('xiangqi').app;
  assert.equal(receiver.loadSharedReplayFromParam(data(app)),true);
  assert.equal(receiver.replayMode,false);
  assert.equal(receiver.gameOver,false);
  assert.equal(receiver.engine.variantMode,'jieqi');
  assert.equal(receiver.engine.turn,'b');
  assert.deepEqual(plain(receiver.engine.board),final);
  assert.equal(receiver.engine.history[0].flipped,true);
  assert.deepEqual(plain(receiver.engine.capturedBlack),plain(app.engine.capturedBlack));
  receiver.engine.undoLastMove();
  assert.deepEqual(plain(receiver.engine.board),initial);
});
test('replay opens at the hidden start, reveals the same pieces in order and preserves real result',()=>{
  const {app}=setup();
  move(app,6,0,5,0);
  move(app,3,0,4,0);
  app.recordReplayOutcome('draw','和棋');
  app.shareReplay();
  const recv=setup('xiangqi').app;
  assert.equal(recv.loadSharedReplayFromParam(data(app)),true);
  assert.equal(recv.replayMode,true);
  assert.equal(recv.replayOutcome.winnerColor,'draw');
  for (let i=0; i<app.replaySnapshots.length; i++){
    recv.jumpToReplayStep(i);
    assert.deepEqual(plain(recv.engine.board),plain(app.replaySnapshots[i].board));
    assert.equal(recv.engine.turn,app.replaySnapshots[i].turn);
  }
  recv.exitReplayMode(true);
  assert.equal(recv.gameOver,true);
  assert.deepEqual(plain(recv.engine.board),plain(app.engine.board));
});
test('live snapshot share works before first move, bad move or duplicate square is atomic',()=>{
  const {app}=setup(); app.shareCurrentBoard();
  const receiver=setup('xiangqi').app;
  const prior=receiver.engine, parts=data(app).split('.');
  assert.equal(receiver.loadSharedReplayFromParam(data(app)+'//'),false);
  parts[5]=btoa(String.fromCharCode(0,1)).replace(/=$/,''); // wrong mover or friendly capture
  assert.equal(receiver.loadSharedReplayFromParam(parts.join('.')),false);
  parts[4]=parts[4].slice(0,4)+parts[4]; parts[5]='';
  assert.equal(receiver.loadSharedReplayFromParam(parts.join('.')),false);
  assert.equal(receiver.engine,prior);
  assert.equal(receiver.loadSharedReplayFromParam(data(app)),true);
  assert.deepEqual(plain(receiver.engine.board),plain(app.engine.board));
  assert.equal(receiver.replaySnapshots.length,1);
});
test('traditional position stays plain FEN and replay v2 / v2e open as xiangqi',()=>{
  const {app,view}=setup('xiangqi');
  app.shareCurrentBoard();
  assert.equal(new URL(app.currentShareUrl).searchParams.has('fen'),true);
  assert.equal(view['jieqi-poster-options'].classList.hidden,true);
  move(app,6,4,5,4);
  app.recordReplayOutcome('r','胜');app.shareReplay();
  const standard=data(app);
  assert.match(standard,/^v2\.r\./);
  for(const encoded of [standard, 'v2e.r.'+encodeURIComponent(app.replayInitialFEN)+'.'+standard.split('.')[2]]){
    const recv=setup().app;
    assert.equal(recv.loadSharedReplayFromParam(encoded),true);
    assert.equal(recv.engine.variantMode,'xiangqi');
    assert.equal(recv.replayOutcome.winnerColor,'r');
  }
});

test('without a local QR, a Jieqi poster visibly offers a working copy-link fallback',()=>{
  const {app, view}=setup();
  view['share-poster-qr'].querySelector = () => null;
  app.shareCurrentBoard();
  assert.equal(view['share-qr-notice'].classList.hidden,false);
  assert.equal(setup().app.loadSharedReplayFromParam(data(app)),true);
});
