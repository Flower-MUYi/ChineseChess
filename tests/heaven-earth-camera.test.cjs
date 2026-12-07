const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

class Vector3 {
  constructor(x, y, z) { Object.assign(this, { x, y, z }); }
}
const read = (file) => fs.readFileSync(path.join(__dirname, '../ChineseChessJS', file + '.js'), 'utf8');
const stage = read('vfx-animations').split('// 15. 加强天地炮')[1].split('// 16. 困毙')[0];
// Exercise the authored shot logic with the original fitCameraRadius, without
// instantiating the WebGL objects. Browser tests separately verify occlusion.
const shotLogic = stage.slice(stage.indexOf('      const cloudFramingDirections'),
  stage.indexOf('      const wreathedClouds'));
const ctx = vm.createContext({
  THREE: { Vector3, MathUtils: { lerp: (a, b, t) => a + (b - a) * t } }
});
for (const file of ['app', 'vfx-core']) vm.runInContext(read(file).split('\nfunction initXiangqiAppOnce')[0], ctx);
const app = vm.runInContext('Object.create(Xiangqi3DApp.prototype)', ctx);
const getShots = vm.runInContext(`(function (vfxContext, skyRig, giantSunGroup) {
  const smoothstep = (a,b,p) => { const t = Math.max(0,Math.min(1,(p-a)/(b-a))); return t*t*(3-2*t); };
  ${shotLogic}
  return { setUpwardCamera, impactFraming, smoothstep };
})`, ctx);

function cameraSpace(frame, pose, p) {
  const x = p.x - pose.target.x, y = p.y - pose.target.y, z = p.z - pose.target.z;
  const st = Math.sin(pose.theta), ct = Math.cos(pose.theta);
  const sp = Math.sin(pose.phi), cp = Math.cos(pose.phi);
  const depth = pose.radius - (x * sp * st + y * cp + z * sp * ct);
  const focal = frame.height / (2 * Math.tan(frame.fov * Math.PI / 360));
  return { depth,
    x: frame.cx + focal * (x * ct - z * st) / depth,
    y: frame.cy - focal * (-x * cp * st + y * sp - z * cp * ct) / depth };
}

function setup(width, height, theta) {
  const aspect = width / height;
  const scale = aspect < 0.92 ? Math.min(1.96, Math.max(1.32, 0.96 / Math.max(0.42, aspect))) : 1;
  const frame = {width, height, left: 7, right: width - 7, top: height * 0.21, bottom: height * 0.87,
    cx: width / 2, cy: height * 0.54, fov: aspect < 0.56 ? 48 : (aspect < 0.85 ? 46 : 42)};
  const sky = {position: {y: 0}}, sun = {position: new Vector3(0, 0, 0), scale: {x: 1}};
  const vfx = {baseTheta: theta, getMobileVFXScale: () => scale,
    setCameraOverride(target, radius, phi, delta, allowHighPhi, instant) {
      this.pose = {target, radius: radius * scale, phi, theta: theta + delta, allowHighPhi, instant};
    }};
  app.playableFrame = frame;
  const shots = getShots.call(app, vfx, sky, sun);
  return {frame, sky, sun, vfx, ...shots};
}

const sizes = [[360,640],[390,844],[430,932],[640,360],[844,390],[932,430],[768,1024],[1366,768],[1920,1080]];

test('heaven-earth upward shot fits the fireball and stays clear of the lava floor', () => {
  for (const [w,h] of sizes) for (const yaw of [0,0.7,Math.PI,4.5]) {
    const t = setup(w,h,yaw);
    for (let i = 0; i <= 52; i++) {
      const p = 0.20 + i * 0.004;
      const descent = t.smoothstep(0.23,0.45,p);
      t.sun.position.y = 17.5 - 2.9 * descent;
      t.sun.scale.x = 1 + 0.16 * descent;
      const follow = t.smoothstep(0.39,0.455,p);
      const y = t.sun.position.y * (1-follow) + 2.6 * follow;
      const lift = t.setUpwardCamera(p, t.smoothstep(0.23,0.46,p), y, 14.8-2.2*follow, 2.68-1.13*follow, 0.25*(1-follow));
      const pose = t.vfx.pose;
      assert.ok(pose.instant && pose.allowHighPhi);
      assert.ok(Math.abs(t.sky.position.y - lift) < 1e-9);
      assert.ok(pose.target.y + pose.radius * Math.cos(pose.phi) >= 1.399, `${w}x${h} @ ${p}: camera intersects floor`);
      if (p >= 0.23 && p <= 0.386) {
        const r = 2.15 * t.sun.scale.x;
        const pts = app.cinematicFramingBox(new Vector3(0, t.sun.position.y + lift, 0), r, r, r);
        for (const point of pts) {
          const q = cameraSpace(t.frame, pose, point);
          assert.ok(q.depth > 0.1 && q.x > t.frame.left && q.x < t.frame.right &&
            q.y > t.frame.top && q.y < t.frame.bottom, `${w}x${h} @ ${p}: fireball clipped`);
        }
      }
    }
  }
});

test('heaven-earth fireball and king can both be framed after either intentional cut', () => {
  for (const [w,h] of sizes) for (const yaw of [0,1,2.5]) {
    const t = setup(w,h,yaw);
    for (const [sunY, radius] of [[11.6,1.83*2.65],[8.8,1.83*2.65],[8.35,1.83*3.95],[6.95,1.83*3.95]]) {
      t.sun.position.y = sunY;
      const {points} = t.impactFraming(radius);
      const target = new Vector3(0,(sunY+radius)*0.5,0);
      const pose = {target,phi:1.38,theta:yaw,radius:15.4};
      pose.radius = app.fitCameraRadius(target, pose, points, t.frame, 6);
      for (const point of points) {
        const p = cameraSpace(t.frame, pose, point);
        assert.ok(p.depth > 0.1 && p.x > t.frame.left && p.x < t.frame.right && p.y > t.frame.top && p.y < t.frame.bottom);
      }
    }
  }
});
