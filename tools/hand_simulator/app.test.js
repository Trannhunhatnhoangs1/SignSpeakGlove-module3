'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const HandSim=require('./model.js');

function setup() {
  const elements=new Map();
  let drawnArcs=[],lineEnds=[];
  const ctx=new Proxy({clearRect(){drawnArcs=[];lineEnds=[];},arc(x,y){drawnArcs.push([x,y]);},
    lineTo(x,y){lineEnds.push([x,y]);}},
    {get:(target,key)=>target[key]??(()=>{})});
  function element(id='') {
    return {id,style:{},value:id==='speed'?'1':'0',checked:id==='loop',parentElement:{},
      addEventListener(){},append(){},before(){},setAttribute(){},setPointerCapture(){},getContext(){return ctx;},
      getBoundingClientRect(){return {width:500,height:400};}};
  }
  const document={getElementById(id){if(!elements.has(id))elements.set(id,element(id));return elements.get(id);},
    createElement(){return element();},querySelectorAll(){return [];},addEventListener(){}};
  const writes=[];
  let fail=false;
  const files=new Map();
  function directory(parts=[]) {return {async getDirectoryHandle(label){return directory([...parts,label]);},async getFileHandle(name,options){
    const key=[...parts,name].join('/');
    if(!options&&!files.has(key)){const e=new Error('missing');e.name='NotFoundError';throw e;}
    return {async getFile(){return {async text(){return files.get(key)??'';}};},async createWritable(){
      let csv;
      return {async write(value){if(fail===true||fail===name)throw new Error('denied');csv=value;},
        async close(){files.set(key,csv);writes.push({label:parts.at(-1),path:parts.join('/'),name,csv});},async abort(){}};
    }};
  }}}
  const folder=directory();
  let now=0,interval;
  const context=vm.createContext({HandSim,document,window:{showDirectoryPicker(){},isSecureContext:true},navigator:{serial:{}},
    ResizeObserver:class {observe(){}},devicePixelRatio:1,requestAnimationFrame(){},performance:{now:()=>now},
    setTimeout,clearTimeout,setInterval:fn=>{interval=fn;return 1;},clearInterval(){},TextEncoder,TextDecoder});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'app.js'),'utf8'),context);
  context.folder=folder;
  return {context,writes,run:s=>vm.runInContext(s,context),fail:value=>{fail=value;},advance:ms=>{now+=ms;interval();},
    landmark:()=>drawnArcs.at(-1),grid:()=>lineEnds.slice(0,38)};
}

test('moving the hand translates the rendered model without rotating it and can be reset',()=>{
  const a=setup();
  const [x,y]=a.landmark();
  assert.equal(typeof a.run("$('move-hand').onclick"),'function');
  a.run("$('move-hand').onclick();cv.onpointerdown({button:0,pointerId:1,clientX:0,clientY:0});cv.onpointermove({pointerId:1,clientX:60,clientY:-40});cv.onpointerup({pointerId:1})");
  const [movedX,movedY]=a.landmark();
  assert.ok(Math.abs(movedX-x-60)<1e-8);
  assert.ok(Math.abs(movedY-y+40)<1e-8);
  a.run("cv.onkeydown({key:'ArrowDown',preventDefault(){}})");
  assert.ok(a.landmark()[1]>movedY);
  a.run("$('center-hand').onclick()");
  assert.deepEqual(a.landmark(),[x,y]);
  a.run("$('move-hand').onclick();cv.onpointerdown({button:0,pointerId:1,clientX:0,clientY:0});cv.onpointermove({pointerId:1,clientX:60,clientY:0})");
  a.run("$('center-hand').onclick()");
  assert.notDeepEqual(a.landmark(),[x,y]);
});

test('dragging rotates only the hand in opposite directions within a fixed view',()=>{
  const a=setup();
  const grid=a.grid();
  a.run('handAz=-45;render()');
  const rightView=a.landmark();
  a.run('handAz=45;render()');
  const leftView=a.landmark();
  assert.notDeepEqual(rightView,leftView);
  a.run('handAz=0;cv.onpointerdown({button:0,pointerId:1,clientX:0,clientY:0});cv.onpointermove({pointerId:1,clientX:50,clientY:0})');
  assert.deepEqual(a.grid(),grid);
  assert.deepEqual(a.landmark(),rightView);
  a.run('cv.onpointermove({pointerId:1,clientX:-50,clientY:0})');
  assert.deepEqual(a.landmark(),leftView);
  assert.deepEqual(a.grid(),grid);
});

test('a half turn flips the palm around its own finger axis even with a tilted IMU',()=>{
  const a=setup();
  const flex=[0,0,0,0,0],orientation=HandSim.orientationQuaternion(30,10,20);
  const [x,y,z]=HandSim.handPoints(flex).little[1];
  for(const [dragX,relative] of [[100,[-z,y-85,x]],[200,[-x,y-85,-z]]]) {
    a.run('if(!drag)cv.onpointerdown({button:0,pointerId:1,clientX:0,clientY:0})');
    a.run(`cv.onpointermove({pointerId:1,clientX:${dragX},clientY:0});draw([0,0,0,0,0],M.orientationQuaternion(30,10,20))`);
    const [px,py]=HandSim.rotate(orientation,relative),scale=400/280;
    const [actualX,actualY]=a.landmark();
    assert.ok(Math.abs(actualX-(250+px*scale))<1e-8);
    assert.ok(Math.abs(actualY-(200-py*scale))<1e-8);
  }
});

test('USB starts upright at a tilted sensor pose and tracks subsequent motion',()=>{
  const a=setup();
  a.run("const sample=[0,0,0,0,0,1,0,0,0,0,0];receiveSample({time:0,values:sample})");
  assert.ok(Math.abs(a.run('liveAngle.quaternion[0]')-1)<1e-8);
  a.run("receiveSample({time:20,values:[...sample.slice(0,8),0,0,90]})");
  assert.ok(a.run('liveAngle.yaw')>1);
});

test('return from file preview resumes live serial samples',async()=>{
  const a=setup();
  a.run(`port={writable:{getWriter(){return {write(bytes){globalThis.sent=new TextDecoder().decode(bytes)},releaseLock(){}}}}};
    openedFile={};loadFrames(M.demoWindow(),'File ? sample.csv');openedFile={};updateCollect()`);
  assert.equal(a.run("$('return-live').hidden"),false);
  await a.run("$('return-live').onclick()");
  assert.equal(a.run('sent'),'1');
  assert.equal(a.run('openedFile'),null);
  a.run("receiveSample({time:20,values:[0,0,0,0,0,0,0,1,0,0,0]})");
  assert.equal(a.run('live'),true);
});

test('preview plays without writing, then saves the captured sample',async()=>{
  const a=setup();
  a.run("datasetFolder=folder;port={};collectLabel='A';receiveWindow({complete:true,frames:M.demoWindow()})");
  assert.equal(a.writes.length,0);
  assert.equal(a.run('playing'),true);
  assert.equal(a.run('saveSample.hidden'),false);
  a.run('frames[0].values[0]=0.987654');
  await a.run('saveSample.onclick()');
  assert.equal(a.writes.length,1);
  assert.equal(a.writes[0].label,'A');
  assert.ok(!a.writes[0].csv.includes('0.987654'));
  assert.equal(a.run('pendingSample'),null);
});

test('cancel discards the sample; incomplete or short windows cannot be saved',()=>{
  const a=setup();
  a.run("datasetFolder=folder;port={};collectLabel='B';receiveWindow({complete:true,frames:M.demoWindow()});discardSample.onclick()");
  assert.equal(a.writes.length,0);assert.equal(a.run('pendingSample'),null);
  a.run("collectLabel='B';receiveWindow({complete:false,frames:M.demoWindow()})");
  assert.equal(a.run('pendingSample'),null);
  a.run("collectLabel='B';receiveWindow({complete:true,frames:M.demoWindow().slice(0,14)})");
  assert.equal(a.run('pendingSample'),null);
});

test('failed save can be retried even after disconnect',async()=>{
  const a=setup();
  a.run("datasetFolder=folder;port={};collectLabel='C';receiveWindow({complete:true,frames:M.demoWindow()});port=null;updateCollect()");
  a.fail(true);await a.run('saveSample.onclick()');
  assert.ok(a.run('pendingSample'));assert.equal(a.writes.length,0);
  a.fail(false);await a.run('saveSample.onclick()');
  assert.equal(a.writes.length,1);assert.equal(a.run('pendingSample'),null);
});

test('static collection uses fresh live samples and previews before saving',async()=>{
  const a=setup();
  a.run("datasetFolder=folder;port={};prepareLabel='A';startStaticCapture();for(let i=0;i<=50;i++)receiveSample({time:1000+i*20,values:[0.2,0.3,0.4,0.5,0.6,0,0,1,0,0,0]})");
  assert.equal(a.writes.length,0);
  assert.equal(a.run('pendingSample.kind'),'static');
  assert.equal(a.run('pendingSample.frames.length'),51);
  assert.equal(a.run('pendingSample.frames[0].time'),0);
  assert.equal(a.run('pendingSample.frames.at(-1).time'),1000);
  assert.equal(a.run('playing'),true);
  await a.run('saveSample.onclick()');
  assert.equal(a.writes[0].path,'tu_the_tinh/A');
});

test('reference saves append to the manifest and a failed manifest write retries the same sample',async()=>{
  const a=setup();
  const preview="datasetFolder=folder;port={};prepareLabel='A';startStaticCapture();for(let i=0;i<=50;i++)receiveSample({time:1000+i*20,values:[0,0,0,0,0,0,0,1,0,0,0]})";
  a.run(preview);
  a.run("$('mark-reference').checked=true");
  assert.equal(a.writes.length,0);
  a.fail('manifest.csv');
  await a.run('saveSample.onclick()');
  assert.equal(a.writes.length,1);
  assert.ok(a.run('pendingSample'));
  a.fail(false);
  await a.run('saveSample.onclick()');
  assert.deepEqual(a.writes.map(write=>write.name),['sample_01.csv','manifest.csv']);
  a.run(preview);
  assert.equal(a.run("$('mark-reference').checked"),false);
  a.run("$('mark-reference').checked=true");
  await a.run('saveSample.onclick()');
  assert.equal(a.writes.at(-1).csv,'file,label,session_id,quality,role\ntu_the_tinh/A/sample_01.csv,A,,,reference\ntu_the_tinh/A/sample_02.csv,A,,,reference\n');
});

test('opening an existing CSV can mark and unmark its exact path without rewriting the sample',async()=>{
  const a=setup();
  a.run(`
    const sampleHandle={async getFile(){return {
      name:'sample_01.csv',size:512,async text(){return M.datasetCSV(M.demoWindow());}
    };}};
    folder.resolve=async handle=>handle===sampleHandle?['tu_the_tinh','B','sample_01.csv']:null;
    window.showOpenFilePicker=async()=>[sampleHandle];
    datasetFolder=folder;
  `);
  assert.equal(typeof a.run("$('open-file').onclick"),'function');
  await a.run("$('open-file').onclick()");
  assert.equal(a.run("$('opened-reference').disabled"),false);
  assert.equal(a.run("$('opened-reference').checked"),false);
  assert.equal(a.writes.length,0);
  await a.run("$('opened-reference').checked=true;$('opened-reference').onchange()");
  assert.deepEqual(a.writes.map(({name,csv})=>[name,csv]),[
    ['manifest.csv','file,label,session_id,quality,role\ntu_the_tinh/B/sample_01.csv,B,,,reference\n']
  ]);
  await a.run(`(async()=>{
    const writer=await (await folder.getFileHandle('manifest.csv')).createWritable();
    await writer.write('file,label,session_id,quality,role\\r\\n"tu_the_tinh/B/sample_01.csv",B,"s,1",ok,"reference"\\r\\n');
    await writer.close();
  })()`);
  await a.run("$('open-file').onclick()");
  assert.equal(a.run("$('opened-reference').checked"),true);
  await a.run("$('opened-reference').checked=false;$('opened-reference').onchange()");
  assert.equal(a.writes.at(-1).csv,'file,label,session_id,quality,role\r\n"tu_the_tinh/B/sample_01.csv",B,"s,1",ok,\r\n');
  a.run('folder.resolve=async()=>null');
  await a.run("$('open-file').onclick()");
  assert.equal(a.run("$('opened-reference').disabled"),true);
});

test('static capture rejects interrupted streams and can be canceled',()=>{
  const a=setup();
  a.run("datasetFolder=folder;port={};prepareLabel='A';startStaticCapture();receiveSample({time:1000,values:[0,0,0,0,0,0,0,1,0,0,0]});receiveSample({time:1400,values:[0,0,0,0,0,0,0,1,0,0,0]})");
  assert.equal(a.run('pendingSample'),null);
  assert.equal(a.run('staticCapture'),null);
  a.run("prepareLabel='A';startStaticCapture();$('cancel-collect').onclick()");
  assert.equal(a.run('staticCapture'),null);
  assert.equal(a.writes.length,0);
});

test('static recording warns about movement but leaves the decision to the user',()=>{
  const a=setup();
  a.run("datasetFolder=folder;port={};prepareLabel='A';startStaticCapture();for(let i=0;i<=50;i++)receiveSample({time:1000+i*20,values:[i/50,0,0,0,0,0,0,1,0,0,0]})");
  assert.match(a.run("$('dataset-status').textContent"),/chưa giữ yên/);
  assert.ok(a.run('pendingSample'));
  a.run('discardSample.onclick()');
  assert.equal(a.writes.length,0);
});

test('static mode starts fresh capture after the three-second countdown',async()=>{
  const a=setup();
  a.run("datasetFolder=folder;port={writable:{getWriter:()=>({write:async()=>{},releaseLock(){}})}};$('dataset-label').value='B';$('collection-mode').value='static'");
  await a.run("$('collect').onclick()");
  assert.equal(a.run('staticCapture'),null);
  a.advance(3000);
  assert.ok(a.run('staticCapture'));
  a.run("for(let i=0;i<=50;i++)receiveSample({time:2000+i*20,values:[0,0,0,0,0,0,0,1,0,0,0]})");
  assert.equal(a.run('pendingSample.label'),'B');
});

test('dynamic capture previews fresh frames, rejects interruptions and automatically completes at 75 frames',async()=>{
  const a=setup();
  a.run(`datasetFolder=folder;port={writable:{getWriter:()=>({write:async()=>{},releaseLock(){}})}};
    $('dataset-label').value='A';$('collection-mode').value='dynamic'`);
  await a.run("$('collect').onclick()");
  a.advance(3000);
  for(let i=0;i<20;i++)a.run(`receiveSample({time:${1000+i*20},values:[${i/100},0,0,0,0,0,0,1,0,0,0]})`);
  await a.run("$('collect').onclick()");
  assert.equal(a.run('pendingSample.frames.length'),20);
  assert.equal(a.run('pendingSample.frames[0].values[0]'),0);
  a.run('discardSample.onclick()');
  await a.run("$('collect').onclick()");a.advance(3000);
  a.run('receiveSample({time:3000,values:[0,0,0,0,0,0,0,1,0,0,0]});receiveSample({time:3200,values:[0,0,0,0,0,0,0,1,0,0,0]})');
  assert.equal(a.run('pendingSample'),null);
  assert.equal(a.run('prepareLabel'),null);
  await a.run("$('collect').onclick()");a.advance(3000);
  for(let i=0;i<75;i++)a.run(`receiveSample({time:${4000+i*20},values:[0,0,0,0,0,0,0,1,0,0,0]})`);
  assert.equal(a.run('pendingSample.frames.length'),75);
  assert.equal(a.run('playing'),true);
  assert.equal(a.writes.length,0);
  assert.equal(a.run('prepareLabel'),null);
});

test('return to live preserves the original reference and tracks motion while previewing',async()=>{
  const a=setup();
  a.run(`port={writable:{getWriter:()=>({write:async()=>{},releaseLock(){}})}};
    receiveSample({time:0,values:[0,0,0,0,0,0,0,1,0,0,0]});
    receiveSample({time:20,values:[0,0,0,0,0,0,0,1,0,0,90]});
    loadFrames(M.demoWindow(),'File');openedFile={};
    receiveSample({time:40,values:[0,0,0,0,0,0,0,1,0,0,90]})`);
  const yaw=a.run('M.angles(M.relativeOrientation(liveReference,liveQ)).yaw');
  assert.ok(yaw>3);
  await a.run("$('return-live').onclick()");
  a.run('receiveSample({time:60,values:[0,0,0,0,0,0,0,1,0,0,0]})');
  assert.ok(Math.abs(a.run('liveAngle.yaw')-yaw)<0.01);
});
