const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const root=path.join(__dirname,'..');
const read=filename=>fs.readFileSync(path.join(root,filename),'utf8');
const source=['constants','engine','classifier','replay','vfx-core'].map(f=>read('ChineseChessJS/'+f+'.js')).join('\n');
test('all 17 published cinematic drills remain legal, winning and matched to their effects',()=>{
  const selections=[...read('ChineseChess.html').matchAll(/previewUltimateVFX\('([^']+)'/g)].map(m=>m[1]);
  assert.equal(new Set(selections).size,17);
  const c=vm.createContext({console,setTimeout(){},window:{addEventListener(){}},document:{getElementById(){return null}}});
  const verify=vm.runInContext('class Xiangqi3DApp{}\n'+source+'\n'+[
    '(type)=>{',
    'const app=new Xiangqi3DApp(); app.engine=new XiangqiEngine();',
    'const drill=app.getCheckmateEndgameDrill(type);',
    'const {board,turn}=app.parseFENToBoard(drill.fen);',
    'app.engine.board=board; app.engine.turn=turn; app.engine.clearCapturesAndHistory();',
    'const {fr,fc,tr,tc}=drill.move;',
    'const move=app.engine.getLegalMoves(fr,fc).find(m=>m.tr===tr && m.tc===tc);',
    'if(!move)return {valid:false};',
    'app.engine.makeMove(move);',
    'return {valid:true,terminal:!app.engine.hasAnyLegalMove(app.engine.turn),pattern:CheckmateClassifier.classify(app.engine,app.engine.turn).vfxType};',
    '}'
  ].join('\n'),c);
  for(const id of selections){
    const r=verify(id);
    assert.equal(r.valid,true,id+' move legal');
    assert.equal(r.terminal,true,id+' result terminal');
    assert.equal(r.pattern,id,id+' triggers correct cinematic');
  }
});
