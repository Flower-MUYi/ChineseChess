const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.set(x, y, z); }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(p) { return this.set(p.x, p.y, p.z); }
  clone() { return new Vector3(this.x, this.y, this.z); }
  lerpVectors(a, b, t) {
    return this.set(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
  }
}
class Group {
  constructor() { this.children = []; this.visible = true; this.position = new Vector3(); this.scale = new Vector3(1, 1, 1); }
  add(p) { this.children.push(p); }
  remove(p) { const i = this.children.indexOf(p); if (i >= 0) this.children.splice(i, 1); }
}
class Color { setHex(){ return this; } copy(){ return this; } lerp(){ return this; } }

function setup({ width = 640, height = 360, top = 45, bottom = 56, insets = {} } = {}) {
  let now = 0, nextId = 0;
  const frames = new Map();
  const requestedTimeouts = [];
  const sizes = [];
  const settlements = [];
  const window = { innerWidth: width, innerHeight: height, devicePixelRatio: 3 };
  const canvas = { style: {}, classList: { add(){}, remove(){} }, getContext: () => ({
    clearRect(){}, save(){}, scale(){}, restore(){}, fillRect(){}
  }) };
  const document = { hidden: false, body: {style: {}}, getElementById: id => id === 'checkmate-fx-canvas' ? canvas : null,
    createElement: () => ({getContext: () => ({createRadialGradient: () => ({addColorStop(){}}), fillRect(){}})}),
    querySelector: selector => ({ getBoundingClientRect: () => selector === 'header'
      ? {height: top, bottom: top}
      : {height: bottom, top: window.innerHeight - bottom} }) };
  const scene = new Group();
  scene.background = new Color();
  const ctx = vm.createContext({
    window, document, getComputedStyle: () => ({getPropertyValue: key => insets[key.split('-').at(-1)] || '0'}),
    performance: { now: () => now }, requestAnimationFrame: cb => { frames.set(++nextId, cb); return nextId; },
    cancelAnimationFrame: id => frames.delete(id), setTimeout: (fn, ms) => requestedTimeouts.push({fn, ms}),
    THREE: { Vector3, Color, Group, CanvasTexture: class {}, PointLight: class {position = new Vector3();},
      Sprite: class {position = new Vector3(); scale = new Vector3(); constructor(material){this.material = material;}},
      SpriteMaterial: class {constructor(params){Object.assign(this, params);}},
      MathUtils: {clamp:(x,a,b) => Math.max(a, Math.min(x, b)), lerp:(a,b,t) => a + (b - a) * t} }
  });
  for (const n of ['constants', 'engine', 'classifier', 'textures', 'app', 'scenes3d', 'vfx-core', 'replay']) {
    const src = fs.readFileSync(path.join(__dirname, '../ChineseChessJS', `${n}.js`), 'utf8');
    vm.runInContext(src.split('\nfunction initXiangqiAppOnce')[0], ctx);
  }
  const [App, Engine, gridToWorld] = vm.runInContext('[Xiangqi3DApp, XiangqiEngine, gridToWorld]', ctx);
  const app = Object.create(App.prototype);
  const camera = { position: new Vector3(), lookAt(){}, setViewOffset(w,h,x,y){ this.offset = {w,h,x,y}; } };
  const park = new Group();
  Object.assign(app, {
    container: {style: {}}, scene, camera, renderer: {setSize(w,h){sizes.push([w,h]);}, render(){}},
    camTarget: new Vector3(0,0,.3), camSpherical: {radius:17.5,phi:.72,theta:0}, desiredSpherical:{radius:17.5,phi:.72,theta:0},
    engine: new Engine(), sfx: {playSelect(){}, playCheckmateVFXSound(){}},
    sceneRegistry: [{id:'bamboo_park',name:'竹林',bgHex:0xddece0}, {id:'ancient_battlefield',name:'战场',bgHex:0x36231a}],
    currentSceneId:'bamboo_park', parkGroup:park, trees:[], breezeParticles:[], pieceMeshes:new Map(), checkmateVFXGroup:new Group(),
    lowPowerMode:true, activeAnimations:[], shatterParticles:[], impactWaves:[], illegalWarningRings:[],
    checkmateVFXAnimations:[], checkmateHighlightRings:[], vfxAtmosphereDuration:0, vfxAtmosphereTimer:0,
    selectedRing:Object.assign(new Group(), {visible:false}),moveIndicators:[], cameraShake:0,
    _lastRenderAt:null,_lastAnimationTickAt:null,_renderFrameId:null,_renderElapsed:0,_renderBoostUntil:0,
    applyRenderQuality(){}, updateUI(){}, updateRestartButtonLabel(){}, updateTacticalGlowState(){},
    showCheckmateHighlights(){}, clearCheckmateHighlights(){}, toggleSceneModal(){}, showCenterCallout(){},
    hideCycleWarningBanner(){}, renderImperialFinalJueshaSeal2D(){}, spawnShatterFragments(){},
    showGameOverModal(winner, pattern){ settlements.push([winner, pattern.vfxType]); },
    build3DSpectacleForType(){ return null; },
    buildBattlefieldEnvironment(){ this.battlefieldGroup = new Group(); },
  });
  app.animate = app.animate.bind(app);
  app.updateViewportScale(false);
  return {
    app, window, canvas, document, sizes, settlements, requestedTimeouts, gridToWorld,
    step(ts){ now = ts; const scheduled = [...frames.values()]; frames.clear(); scheduled.forEach(fn => fn(ts)); },
    visibility(hidden){ document.hidden = hidden; if (hidden) app.pauseRenderLoop(); else app.scheduleRenderFrame(); }
  };
}

function project(frame, pose, target, p) {
  const s = Math.sin, c = Math.cos;
  const x = p.x - target.x, y = p.y - target.y, z = p.z - target.z;
  const viewX = x * c(pose.theta) - z * s(pose.theta);
  const viewY = -c(pose.phi) * s(pose.theta) * x + s(pose.phi) * y - c(pose.phi) * c(pose.theta) * z;
  const depth = pose.radius - (x * s(pose.phi) * s(pose.theta) + y * c(pose.phi) + z * s(pose.phi) * c(pose.theta));
  const focal = frame.height / (2 * Math.tan(frame.fov * Math.PI / 360));
  return { x: frame.cx + viewX * focal / depth, y: frame.cy - viewY * focal / depth };
}

function assertInFrame(frame, point, note) {
  assert.ok(point.x > frame.left && point.x < frame.right && point.y > frame.top && point.y < frame.bottom,
    `${note}: ${JSON.stringify(point)} outside playable frame ${JSON.stringify(frame)}`);
}

function playEnding(app, type = 'double_chariot') {
  const drill = app.getCheckmateEndgameDrill(type);
  const {board,turn} = app.parseFENToBoard(drill.fen);
  app.engine.board = board;
  app.engine.turn = turn;
  app.engine.clearCapturesAndHistory();
  app.engine.makeMove(drill.move);
  app.onTurnFinished();
}

test('short landscape camera reserves the toolbars and keeps an entire top-row cannon capture in frame', () => {
  for (const [width,height] of [[640,360],[844,300],[360,800],[1280,800]]) {
    const {app, sizes, gridToWorld} = setup({width,height,top:56,bottom:62,insets:{left:'22px'}});
    assert.deepEqual(sizes.at(-1),[width,height]); // No artificial minimum blank area or cropping.
    const frame = app.playableFrame;
    assert.ok(frame.left >= 22 && frame.top >= 56 && frame.bottom < height - 62);
    assert.equal(width * 0.5 - app.camera.offset.x, frame.cx);
    assert.equal(height * 0.5 - app.camera.offset.y, frame.cy);
    for (let i = 0; i <= 100; i++) {
      const p = app.computePieceMotionTransform('c', gridToWorld(0,6), gridToWorld(0,8), true, false, i / 100);
      for (const dx of [-.48,.48]) for (const dy of [0,.4]) for (const dz of [-.48,.48]) {
        assertInFrame(frame, project(frame,app.camSpherical,app.camTarget,{x:p.x+dx,y:p.y+dy,z:p.z+dz}), `frame ${i} ${width}×${height}`);
      }
    }
  }
});

test('rotation during the cinematic restores a board camera fitted to the new screen', () => {
  const {app, window, gridToWorld} = setup({width: 800, height: 360});
  app._savedCamBeforeVFX=app.captureViewportCamera();
  const originalRadius=app.desiredSpherical.radius;
  app.desiredSpherical.radius=9.5; // Cinematic cut with its own lens, not the restored value.
  app.vfxAtmosphereTimer=5;
  window.innerWidth=360;window.innerHeight=800;
  app.updateViewportScale(true);
  assert.equal(app.desiredSpherical.radius,9.5);
  app.clearCheckmateVFX();
  assert.ok(app.desiredSpherical.radius > originalRadius);
  assert.equal(app.camTarget.z,-.18);
  for (const c of [0,8]) assertInFrame(app.playableFrame, project(app.playableFrame,app.desiredSpherical,app.camTarget,gridToWorld(9,c)), 'near corner');
});

test('wide and tall framing fits shot bounds; 天地炮 cover reaches opaque at both cuts', () => {
  for (const [width,height] of [[360,800],[640,360],[1280,800]]) {
    const {app} = setup({width,height});
    const worldTarget = {x:0,y:17.5,z:0};
    const shot = {radius:14.8,phi:2.68,theta:.25};
    const ring = Array.from({length:64}, (_,i) => ({x:8.8*Math.cos(i*Math.PI/32),y:15.9,z:8.8*Math.sin(i*Math.PI/32)}));
    assert.ok(ring.some(p => {
      const q = project(app.playableFrame,shot,worldTarget,p);
      return q.x < app.playableFrame.left || q.x > app.playableFrame.right || q.y < app.playableFrame.top || q.y > app.playableFrame.bottom;
    }), 'old fixed framing should crop the ring');
    shot.radius = app.fitCameraRadius(worldTarget,shot,ring,app.playableFrame,6);
    for (const p of ring) assertInFrame(app.playableFrame,project(app.playableFrame,shot,worldTarget,p),'cloud ring');
    const tall = app.cinematicFramingBox({x:0,y:4.2,z:2.3},1.9,3,.95);
    shot.radius = app.fitCameraRadius({x:0,y:2,z:0},shot,tall,app.playableFrame,6);
    for (const p of tall) assertInFrame(app.playableFrame,project(app.playableFrame,shot,{x:0,y:2,z:0},p),'tall actor');
    assert.equal(app.getCinematicCutAlpha(.472,.444,.458,.489,.525),1);
    assert.equal(app.getCinematicCutAlpha(.75,.723,.735,.763,.802),1);
    assert.equal(app.getCinematicCutAlpha(.81,.723,.735,.763,.802),0);
  }
});

test('2D overlay respects power quality and the actual viewport pixels', () => {
  const {app,canvas} = setup({width:844,height:300});
  assert.equal(app.ensureCheckmateFXCanvas().dpr,1.25);
  assert.equal(canvas.width,1055);
  assert.equal(canvas.height,375);
  app.lowPowerMode=false;
  assert.equal(app.ensureCheckmateFXCanvas().dpr,2);
  assert.equal(canvas.width,1688);
  assert.equal(canvas.style.height,'300px');
});

test('a slow cinematic pauses when hidden, settles only once after playback and switches scenery safely', () => {
  const T = setup();
  const {app,settlements,requestedTimeouts} = T;
  playEnding(app);
  assert.equal(requestedTimeouts.length,0);
  app.switchScene('ancient_battlefield');
  assert.equal(app.currentSceneId,'bamboo_park');
  assert.equal(app.battlefieldGroup,undefined);
  T.visibility(false);
  for (let t=0; t <= 2500; t+=250) T.step(t); // 4 FPS: simulated playback is only 1s in.
  assert.ok(app.vfxAtmosphereTimer > 5);
  assert.deepEqual(settlements,[]);
  const timeLeft = app.vfxAtmosphereTimer;
  T.visibility(true); T.step(30000);
  assert.equal(app.vfxAtmosphereTimer,timeLeft);
  assert.deepEqual(settlements,[]);
  T.visibility(false); T.step(31000);
  assert.equal(app.vfxAtmosphereTimer,timeLeft);
  for (let t=31250; t <= 53500; t+=250) T.step(t);
  assert.deepEqual(settlements,[['r','double_chariot']]);
  assert.equal(app.currentSceneId,'ancient_battlefield');
  assert.equal(app.parkGroup.visible,false);
  assert.equal(app.battlefieldGroup.visible,true);
});

test('cancelling a cinematic drops stale settlement and deferred scene choices', () => {
  const T = setup();
  playEnding(T.app);
  T.app.switchScene('ancient_battlefield');
  T.app.clearCheckmateVFX();
  T.app.finishCheckmateVFX();
  assert.deepEqual(T.settlements,[]);
  assert.equal(T.app.currentSceneId,'bamboo_park');
});
