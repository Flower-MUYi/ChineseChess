const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const source = ['constants','engine','app','share-qr','replay','online'].map(name =>
  fs.readFileSync(path.join(__dirname,'..','ChineseChessJS',name+'.js'),'utf8')).join('\n');
const noop = () => {};
const context = vm.createContext({
  document: {readyState:'loading',addEventListener:noop,getElementById:()=>null},
  window: {innerWidth:1200,addEventListener:noop},
  setTimeout:()=>1, clearTimeout:noop, btoa, atob
});
vm.runInContext(source,context);
function setup(variant='xiangqi') {
  const app=vm.runInContext('Object.create(Xiangqi3DApp.prototype)',context);
  app.engine=vm.runInContext('new XiangqiEngine()',context);
  app.engine.reset(variant);
  app.variantMode=variant;
  app.gameMode='pvp';
  app.desiredSpherical={};
  app.sfx={playSelect:noop};
  for(const key of ['updateUI','syncPiecesFromEngine','resetTelemetryUI','hideAllActionModals',
    'clearLegalMoveIndicators','hideIllegalMovePrompt','clearCheckmateHighlights','clearCheckmateVFX',
    'updateRestartButtonLabel','updatePiecesOrientation','toggleOnlineModal','setLastMoveMarkers',
    'closeModalOnly','updateReplayPanelUI','hideCycleWarningBanner','clearAllTransientVFX',
    'toggleVFXDrawer','cancelPendingAIMoves','resumeGameIfNeeded','updateTacticalGlowState']) app[key]=noop;
  app.setGameMode=mode=>{app.gameMode=mode;};
  app.showCenterCallout=message=>{app.notice=message;};
  app.executeMoveAnimated=(move,_callback,remote)=>{
    assert.ok(app.engine.getLegalMoves(move.fr,move.fc).some(v=>v.tr===move.tr&&v.tc===move.tc));
    const mover=app.engine.turn, notation=app.formatChineseMoveNotation(move);
    const {actionTag,flipped,piece}=app.engine.makeMove(move);
    app.recordReplayStep(move,notation,mover,actionTag);
    if(!remote) app.conn.send({type:'move',move,revealedType:flipped?piece.type:null});
  };
  app.initReplaySession(app.engine.board,app.engine.turn);
  return app;
}
function connect(host,guest,{handshake=true}={}) {
  const queue=[];
  const flush=()=>{while(queue.length){const [conn,msg]=queue.shift();if(conn.open)conn.emit('data',msg);}};
  const hostConn=new EventEmitter(),guestConn=new EventEmitter();
  for(const [conn,other] of [[hostConn,guestConn],[guestConn,hostConn]]){
    conn.open=true;
    conn.send=msg=>queue.push([other,JSON.parse(JSON.stringify(msg))]);
    conn.close=()=>{
      if(!conn.open)return;
      conn.open=false;other.open=false;conn.emit('close');other.emit('close');
    };
  }
  host.onlineRole='r';host.isRoomHost=true;host.roomCode='TEST';host.conn=hostConn;host.setupPeerConnection();
  guest.onlineRole='b';guest.isRoomHost=false;guest.roomCode='TEST';guest.conn=guestConn;guest.setupPeerConnection();
  if(handshake){hostConn.emit('open');guestConn.emit('open');flush();}
  return {flush,close:()=>hostConn.close()};
}
const move=(fr,fc,tr,tc)=>({fr,fc,tr,tc});
const state=app=>JSON.parse(JSON.stringify(app.exportOnlineGameState()));
test('Jieqi join uses the host deal; both reveal the same piece and preserve a hidden capture on rejoin',()=>{
  const host=setup('jieqi'), guest=setup();
  const room=connect(host,guest);
  assert.ok(host.isOnlineInRoom()&&guest.isOnlineInRoom());
  assert.equal(guest.engine.variantMode,'jieqi');
  assert.equal(guest.engine.board.flat().filter(p=>p?.isHidden).length,30);
  assert.deepEqual(state(guest),state(host));
  host.executeMoveAnimated(move(7,1,0,1));room.flush();
  assert.deepEqual(state(guest),state(host));
  assert.equal(guest.engine.history[0].flipped,true);
  assert.equal(guest.engine.capturedBlack[0].isHidden,true);
  room.close();
  const fresh=setup();const rejoined=connect(host,fresh);
  assert.deepEqual(state(fresh),state(host));
  assert.equal(fresh.engine.capturedBlack[0].realType,host.engine.capturedBlack[0].realType);
  assert.equal(fresh.replaySnapshots.length,2);
  fresh.requestRematchOnline();rejoined.flush();host.respondRematchRequest(true);rejoined.flush();
  assert.equal(fresh.engine.variantMode,'jieqi');assert.equal(fresh.engine.history.length,0);
  assert.deepEqual(state(fresh),state(host));
});
test('online replay is blocked; the opponent’s next normal move still lands on the live board',()=>{
  const host=setup(),guest=setup();const room=connect(host,guest);
  host.executeMoveAnimated(move(6,0,5,0));room.flush();
  guest.executeMoveAnimated(move(3,0,4,0));room.flush();
  const board=guest.engine.board;
  guest.openReplayPanel();
  assert.notEqual(guest.replayMode,true);assert.equal(guest.engine.board,board);
  assert.match(guest.notice,/退出联机房间/);
  host.executeMoveAnimated(move(5,0,4,0));room.flush();
  assert.deepEqual(state(guest),state(host));assert.equal(guest.engine.history.length,3);
});
test('rejoining a black-to-move endgame restores original turn/history, then real undo and rematch agree',()=>{
  const host=setup(),guest=setup();
  const original='4k4/9/9/9/4P4/9/9/9/9/4K4 b';
  assert.ok(host.loadBoardFromFEN(original));
  const room=connect(host,guest);
  guest.executeMoveAnimated(move(0,4,0,3));room.flush();
  host.executeMoveAnimated(move(4,4,3,4));room.flush();
  room.close();
  const fresh=setup('jieqi');const again=connect(host,fresh);
  assert.equal(fresh.engine.variantMode,'xiangqi');assert.equal(fresh.editorFirstTurn,'b');
  assert.equal(fresh.engine.history.length,2);assert.deepEqual(state(fresh),state(host));
  host.undoMove();again.flush();fresh.respondUndoRequest(true);again.flush();
  assert.equal(fresh.engine.history.length,1);assert.deepEqual(state(fresh),state(host));
  host.requestRematchOnline();again.flush();fresh.respondRematchRequest(true);again.flush();
  assert.equal(fresh.exportBoardToFEN(),original);assert.equal(host.exportBoardToFEN(),original);
  assert.equal(fresh.engine.history.length,0);assert.deepEqual(state(fresh),state(host));
});
test('an old standard-FEN client is asked to refresh rather than entering a divergent room',()=>{
  const host=setup('jieqi'),guest=setup();const room=connect(host,guest,{handshake:false});
  guest.conn.send({type:'guest_ready'});room.flush();
  assert.equal(host.isOnlineInRoom(),false);assert.equal(guest.isOnlineInRoom(),false);
  assert.match(host.notice,/版本不同/);assert.equal(guest.engine.variantMode,'xiangqi');
});
