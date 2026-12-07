const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require('node:path').join(__dirname, '../ChineseChessJS/app.js'), 'utf8');

function eventTarget(extra = {}) {
  const listeners = {};
  return {
    ...extra,
    addEventListener(name, cb) { (listeners[name] ??= []).push(cb); },
    emit(name, event = {}) { for (const cb of listeners[name] || []) cb({ ...event, type: name }); },
  };
}
function setup({coarse = false, preference = null} = {}) {
  let now = 0, nextId = 0, renders = 0, disposed = 0;
  const pending = new Map(), attrs = {}, calls = {};
  const canvas = eventTarget();
  const window = eventTarget({devicePixelRatio: 3, matchMedia: () => ({matches: coarse})});
  const document = eventTarget({
    hidden: false, body: {style: {}},
    getElementById: (id) => id === 'scene-options-list' ? {after() {}} : null,
    createElement: () => eventTarget({setAttribute(key,value) {attrs[key]=value;},append(){}}),
  });
  const localStorage = { getItem: () => preference, setItem(_key, value) {preference = value;} };
  const context = {
    window, document, localStorage, RED: 'r', performance: {now: () => now},
    requestAnimationFrame: cb => { pending.set(++nextId, cb); return nextId; },
    cancelAnimationFrame: id => pending.delete(id),
    SoundEffects: class { init(){} playSelect(){} }, XiangqiEngine: class {},
    THREE: {
      MathUtils: {lerp:(a,b,t)=>a+(b-a)*t, clamp:(x,a,b)=>Math.max(a, Math.min(x,b))},
      Color: class {}, Raycaster: class {}, Vector2: class {}, Vector3: class {}, Plane: class {}, Group: class {},
    }
  };
  const App = vm.runInNewContext(source + '\nXiangqi3DApp', context);
  const shadow = {mapSize: {x:512,y:512,set(x,y){this.x=x;this.y=y;}}, map:null};
  Object.assign(App.prototype, {
    initThree() {
      let dpr = 1;
      this.renderer = {
        domElement: canvas, getPixelRatio: () => dpr, setPixelRatio: (next) => {dpr=next;},
        render() { renders++; shadow.map ??= {dispose() {disposed++;}}; }
      };
      this.sunLight = {shadow, color: {setHex(){}}};
      this.applyRenderQuality();
      this.scene = {add() {}};
      this.camera = {position: {set(){}},lookAt(){}};
      this.camSpherical = {radius:17.5,phi:.72,theta:0};
      this.desiredSpherical = {...this.camSpherical};
      this.camTarget = {x:0,y:0,z:.3};
    },
    buildParkEnvironment() { calls.park = (calls.park || 0)+1; this.parkGroup={visible:true}; this.trees=[]; this.breezeParticles=[]; },
    buildBattlefieldEnvironment() { calls.battlefield = (calls.battlefield || 0)+1; this.battlefieldGroup={visible:true}; this.battlefieldEmbers=[]; },
    buildImperialStudyEnvironment() { calls.study = (calls.study || 0)+1; this.studyGroup={visible:true}; },
    buildInteractionMarkers() { this.selectedRing={visible:false}; this.moveIndicators=[]; },
    initAIWorker(){}, buildChessboard3D(){}, syncPiecesFromEngine(){}, updateRestartButtonLabel(){}, updateUI(){}, checkURLParams(){},
    toggleSceneModal(){}, showCenterCallout(){}, handleBoardClick(){},
  });
  const app = new App();
  return {app,calls,attrs,shadow,canvas,window,document,pending,
    renderCount:()=>renders, disposedCount:()=>disposed, preference:()=>preference,
    step(ts){now=ts;const frame=[...pending];pending.clear();for(const [_id,cb] of frame) cb(ts);},
    visibility(hidden){document.hidden=hidden;document.emit('visibilitychange');},
    startTime(ts){now=ts;},
  };
}

test('startup builds bamboo only; switches lazily, then reuses groups and preserves match state', () => {
  const {app,calls} = setup();
  const engine = app.engine;
  assert.deepEqual(calls,{park:1});
  app.switchScene('ancient_battlefield');
  const battlefield=app.battlefieldGroup;
  assert.deepEqual(calls,{park:1,battlefield:1});
  assert.equal(app.parkGroup.visible,false);
  assert.equal(battlefield.visible,true);
  app.switchScene('imperial_study');
  assert.equal(battlefield.visible,false);
  assert.equal(app.studyGroup.visible,true);
  app.switchScene('ancient_battlefield');
  assert.equal(app.battlefieldGroup,battlefield);
  assert.equal(app.studyGroup.visible,false);
  assert.equal(battlefield.visible,true);
  app.switchScene('bamboo_park');
  assert.equal(app.parkGroup.visible,true);
  assert.equal(battlefield.visible,false);
  assert.deepEqual(calls,{park:1,battlefield:1,study:1});
  assert.equal(app.engine,engine);
});

test('mobile defaults to low power, desktop stays high, persisted override and live buffer sizes', () => {
  const mobile=setup({coarse:true});const {app,attrs,shadow}=mobile;
  assert.equal(app.lowPowerMode,true);
  assert.equal(attrs['aria-pressed'],'true');
  assert.equal(app.renderer.getPixelRatio(),1.25);
  assert.equal(shadow.mapSize.x,1024);
  mobile.step(0);
  app.renderQualityButton.emit('click');
  assert.equal(app.lowPowerMode,false);
  assert.equal(attrs['aria-pressed'],'false');
  assert.equal(mobile.preference(),'quality');
  assert.equal(app.renderer.getPixelRatio(),2);
  assert.equal(shadow.mapSize.x,2048);
  assert.equal(mobile.disposedCount(),1);
  assert.equal(shadow.map,null);
  assert.equal(setup({coarse:true,preference:mobile.preference()}).app.lowPowerMode,false);
  assert.equal(setup({coarse:false}).app.lowPowerMode,false);
  assert.equal(setup({coarse:false,preference:'low-power'}).app.lowPowerMode,true);
});

test('60Hz schedule renders ~20fps while idle and does not throttle moves, drags or scene changes', () => {
  const mobile=setup({coarse:true});const {app,canvas,window}=mobile;
  for(let f=0;f<60;f++) mobile.step(f*1000/60);
  assert.equal(mobile.renderCount(),20);
  let completed=0;
  app.activeAnimations.push({elapsed:0,duration:.1,update(){},complete(){completed++;}});
  for(let f=60;f<=66;f++) mobile.step(f*1000/60);
  assert.equal(completed,1);
  assert.equal(mobile.renderCount(),27);
  canvas.emit('pointerdown',{pointerId:1,pointerType:'touch',clientX:10,clientY:10});
  window.emit('pointermove',{pointerId:1,pointerType:'touch',clientX:30,clientY:30});
  assert.equal(app._boardPointerActive,true);
  for(let f=67;f<=70;f++) mobile.step(f*1000/60);
  assert.equal(mobile.renderCount(),31);
  window.emit('pointercancel',{pointerId:1});
  assert.equal(app._boardPointerActive,false);
  mobile.startTime(2000);
  const before=mobile.renderCount();
  app.switchScene('imperial_study');
  mobile.step(2000); mobile.step(2016.667);
  assert.equal(mobile.renderCount(),before+2);
  const desktop=setup();
  for(let f=0;f<60;f++) desktop.step(f*1000/60);
  assert.equal(desktop.renderCount(),60);
});

test('visibility pauses scheduled frames, clears touch state, and resumes without skipping active motion', () => {
  const {app,canvas,pending,step,renderCount,visibility}=setup({coarse:true});
  app.activeAnimations.push({elapsed:0,duration:1,update(){}});
  step(0);step(17);
  canvas.emit('pointerdown',{pointerId:1,pointerType:'touch',clientX:10,clientY:10});
  const animation=app.activeAnimations[0];
  assert.equal(animation.elapsed,0.017);
  assert.equal(pending.size,1);
  visibility(true);
  assert.equal(app._boardPointerActive,false);
  assert.equal(pending.size,0);
  step(6000);
  assert.equal(renderCount(),2);
  visibility(false);
  visibility(false);
  assert.equal(pending.size,1);
  step(6017);
  assert.equal(animation.elapsed,0.017);
  step(6034);
  assert.equal(animation.elapsed,0.034);
  assert.equal(renderCount(),4);
});
