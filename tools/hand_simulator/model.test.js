"use strict";
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const M = require('./model.js');
const row = [0.02,0.01,0.03,0.02,0.01,0.04,-0.02,0.99,0.5,-0.3,0.2];
const close = (a,b,t=1e-6) => assert.ok(Math.abs(a-b)<t, `${a} != ${b}`);

test('bundled example CSV loads as a complete 75-frame window', () => {
  const frames=M.parseWindow(fs.readFileSync(path.join(__dirname,'example_window.csv'),'utf8'));
  assert.equal(frames.length,75);assert.equal(frames[0].time,0);assert.equal(frames[74].time,1480);
});

test('reads section 5 matrices with the original channel order and 20 ms period', () => {
  const frames=M.parseWindow(JSON.stringify({window_buf:[row,row]}));
  assert.deepEqual(frames.map(f=>f.time), [0,20]);
  assert.deepEqual(frames[0].values,row);
  assert.deepEqual(M.parseWindow(JSON.stringify([row]))[0].values,row);
  assert.deepEqual(M.parseWindow(row.join(','))[0].values,row);
});
test('reads actual firmware CSV dumps and preserves timestamps', () => {
  const text=`--- CSV DUMP CU CHI GAN NHAT ---\n${M.CSV_HEADER}\n0,0,${row}\n1,40,${row}\n--- HET DU LIEU CSV ---`;
  assert.deepEqual(M.parseWindow(text).map(f=>f.time),[0,40]);
});
test('rejects empty, truncated, non-numeric, non-finite and out-of-range input', () => {
  for(const text of ['', '[]', '{}', 'null', '1,2,3', '0,,0,0,0,0,0,1,0,0,0',
    row.slice(0,10).join(','), row.concat(3).join(','), row.map((v,i)=>i===3?'NaN':v).join(','),
    row.map((v,i)=>i===9?'Infinity':v).join(','), row.map((v,i)=>i===0?1.1:v).join(','),
    JSON.stringify([row.map((v,i)=>i===0?'0':v)]), JSON.stringify(Array(76).fill(row))]) {
    assert.throws(()=>M.parseWindow(text),undefined,text);
  }
});
test('rejects non-increasing time, missing frames and malformed headers', () => {
  for(const text of [`0,0,${row}\n1,0,${row}`, `0,0,${row}\n2,20,${row}`,
    `0,0,${row}\n1,-20,${row}`, `foo,bar,baz\n${row}`]) assert.throws(()=>M.parseWindow(text));
});
test('flex channels drive independent fingers and enforce DIP coupling', () => {
  const pose=M.fingerPose([0.2,0.4,0.6,0.8,1]);
  close(pose.thumb.mcp,10);
  close(pose.index.mcp,34);
  close(pose.middle.pip,63);
  close(pose.ring.dip,56.28);
  close(pose.little.mcp,85);
  assert.throws(()=>M.fingerPose([0,0,0,0,NaN]));
});
test('left hand has thumb on the right when viewed from the back', () => {
  for(const flex of [[0,0,0,0,0],[1,0.2,0.6,0.9,1]]) {
    const left=M.handPoints(flex),right=M.handPoints(flex,false);
    for(const name of M.DIGITS) left[name].forEach((p,i)=>{
      close(p[0],-right[name][i][0]);close(p[1],right[name][i][1]);close(p[2],right[name][i][2]);
    });
  }
  const hand=M.handPoints([0,0,0,0,0]);
  assert.ok(hand.thumb[4][0]>hand.index[4][0]);
  assert.ok(hand.index[4][0]>hand.little[4][0]);
});
test('curl preserves bone lengths and bends toward the palm', () => {
  const opened=M.handPoints([0,0,0,0,0]),closed=M.handPoints([1,1,1,1,1]);
  close(Math.hypot(...opened.index[2].map((v,i)=>v-opened.index[1][i])),47.9427);
  for(const d of M.DIGITS) for(let i=1;i<5;i++) {
    const length=(h)=>Math.hypot(...h[d][i].map((v,j)=>v-h[d][i-1][j]));
    close(length(opened),length(closed));
  }
  assert.ok(closed.middle[4][2]<0);
  assert.ok(closed.middle[4][1]<opened.middle[1][1]);
});
test('resting IMU stays level without NaNs, including missing gravity', () => {
  const zero=[0,0,0,0,0,0,0,1,0,0,0];
  const frames=M.parseWindow(JSON.stringify(Array(75).fill(zero)));
  const angles=M.orientationFrames(frames);
  close(angles[74].roll,0);close(angles[74].pitch,0);close(angles[74].yaw,0);
  assert.ok(M.orientationFrames([{time:0,values:Array(11).fill(0)}])[0].quaternion.every(Number.isFinite));
});
test('initial gravity sets tilt and gyro integrates relative yaw in deg/s', () => {
  const tilted=[0,0,0,0,0,0,0.5,Math.sqrt(0.75),0,0,0];
  close(M.orientationFrames([{time:0,values:tilted}])[0].roll,30);
  const spin=[0,0,0,0,0,0,0,1,0,0,90];
  const angles=M.orientationFrames(M.parseWindow(JSON.stringify(Array(51).fill(spin))));
  close(angles[50].yaw,90,0.02);
  const irregular=M.orientationFrames([{time:0,values:spin},{time:100,values:spin}]);
  close(irregular[1].yaw,9,0.02);
});
test('initial pitch agrees with the gravity direction used during live updates', () => {
  const values=[0,0,0,0,0,-0.5,0,Math.sqrt(0.75),0,0,0];
  const q=M.initialQuaternion(values);
  close(M.angles(q).pitch,30);
  const gravity=M.rotate([q[0],-q[1],-q[2],-q[3]],[0,0,1]);
  close(gravity[0],values[5]);close(gravity[2],values[7]);
});
test('dynamic acceleration is not mistaken for gravity and quaternions stay normalized', () => {
  const angles=M.orientationFrames([{time:0,values:[0,0,0,0,0,0,0,1,0,0,0]},
    {time:20,values:[0,0,0,0,0,3,0,0,0,0,0]}]);
  close(angles[1].pitch,0);
  for(const a of M.orientationFrames(M.demoWindow())) close(Math.hypot(...a.quaternion),1);
});
test('quaternion rotates left-hand coordinates in the world frame', () => {
  const v=M.rotate([Math.SQRT1_2,0,0,Math.SQRT1_2],[-1,0,0]);
  close(v[0],0);close(v[1],-1);close(v[2],0);
});
test('glove preset corrects the three reported motions from the original view', () => {
  // [motion formerly displayed, intended motion], in the back-of-hand view.
  const motions=[
    [[0,0,30],[-30,0,0]],  // counterclockwise -> tip down
    [[30,0,0],[0,-30,0]],  // tip up -> left edge down
    [[0,-30,0],[0,0,-30]]  // left edge down -> clockwise
  ];
  for(const [seen,wanted] of motions) {
    const actual=M.mountQuaternion(M.orientationQuaternion(...seen),'glove');
    const expected=M.orientationQuaternion(...wanted);
    actual.forEach((component,i)=>assert.ok(Math.abs(component-expected[i])<1e-9));
  }
});

test('mounting rotation maps the two horizontal IMU axes consistently', () => {
  const h=Math.SQRT1_2;
  const sensorX=[h,h,0,0],sensorY=[h,0,h,0],sensorZ=[h,0,0,h];
  const x=M.mountQuaternion(sensorX,90),y=M.mountQuaternion(sensorY,90),z=M.mountQuaternion(sensorZ,90);
  close(x[1],0);close(x[2],h);
  close(y[1],-h);close(y[2],0);
  close(z[3],h);
  const reverseX=M.mountQuaternion(sensorX,-90),reverseY=M.mountQuaternion(sensorY,-90);
  close(reverseX[1],0);close(reverseX[2],-h);
  close(reverseY[1],h);close(reverseY[2],0);
});
test('tilt direction controls reverse only the chosen movement', () => {
  const q=M.orientationQuaternion(20,30,15);
  const roll=M.angles(M.orientationQuaternion(-20,30,15));
  const pitch=M.angles(M.orientationQuaternion(20,-30,15));
  const yaw=M.angles(M.orientationQuaternion(20,30,-15));
  close(roll.roll,-20);close(roll.pitch,30);close(roll.yaw,15);
  close(pitch.roll,20);close(pitch.pitch,-30);close(pitch.yaw,15);
  close(yaw.roll,20);close(yaw.pitch,30);close(yaw.yaw,-15);
  close(Math.hypot(...q),1);
});
test('demo is an explicitly synthetic 75-frame valid window', () => {
  const demo=M.demoWindow();
  assert.equal(demo.length,75);assert.equal(demo[74].time,1480);
  assert.equal(M.parseWindow(JSON.stringify(demo.map(f=>f.values))).length,75);
  assert.ok(demo.some(f=>f.values[2]>0.9));
});
test('serial decoder reassembles split lines and distinguishes dumps from live samples', () => {
  const decoder=new M.SerialDecoder();
  assert.deepEqual(decoder.feed('boot log\n'+row.join(',').slice(0,8)),[]);
  const sample=decoder.feed(row.join(',').slice(8)+'\r\n');
  assert.deepEqual(sample,[{type:'sample',values:row,time:null}]);
  assert.deepEqual(decoder.feed(M.CSV_HEADER+'\n0,0,'+row+'\n'),[]);
  const dump=decoder.feed('1,20,'+row+'\n--- HET DU LIEU CSV ---\n');
  assert.equal(dump[0].type,'window');assert.equal(dump[0].frames.length,2);
});

test('live data keeps the ESP32 timestamp and reports MPU failures', () => {
  const decoder=new M.SerialDecoder();
  const row=[0,0,0,0,0,0,0,1,0,0,0];
  const events=decoder.feed(`12,456,${row.join(',')}\n[LIVE_MPU_ERROR] MPU disconnected\n`);
  assert.equal(events[0].type,'sample');
  assert.equal(events[0].time,456);
  assert.deepEqual(events[0].values,row);
  assert.equal(events[1].type,'mpu_error');
});
test('serial rejects corrupt packets and recovers for the next valid window', () => {
  const decoder=new M.SerialDecoder();
  assert.throws(()=>decoder.feed('0,0,NaN,0,0,0,0,0,0,1,0,0,0\n'));
  assert.throws(()=>decoder.feed('x'.repeat(20000)));
  const next=decoder.feed(row+'\n');
  assert.deepEqual(next[0].values,row);
});

test('dataset CSV validates complete windows and safe labels', () => {
  const frames=M.demoWindow();
  const csv=M.datasetCSV(frames);
  const decoded=M.parseWindow(csv);
  decoded.forEach((f,i)=>{assert.equal(f.time,frames[i].time);f.values.forEach((v,j)=>close(v,frames[i].values[j]));});
  assert.throws(()=>M.datasetCSV(frames.slice(0,14)));
  assert.equal(M.validDatasetLabel('xin_chao'),true);
  for(const label of ['../outside','CON','', 'hello world']) assert.equal(M.validDatasetLabel(label),false);
});
test('serial identifies a complete firmware dump and rejects wrong announced length', () => {
  const decoder=new M.SerialDecoder();
  const start=n=>`--- CSV DUMP CU CHI GAN NHAT (DO DAI: ${n} KHUNG = ${n*20} ms) ---\n${M.CSV_HEADER}\n`;
  const rows=Array.from({length:15},(_,i)=>`${i},${i*20},${row}`).join('\n');
  assert.equal(decoder.feed(start(15)+rows+'\n--- HET DU LIEU CSV ---\n')[0].complete,true);
  assert.throws(()=>decoder.feed(start(16)+rows+'\n--- HET DU LIEU CSV ---\n'));
});

test('calibration follows firmware progress and requires all five measured spans', () => {
  const c=new M.CalibrationTracker();
  c.accept('[GIAI DOAN 1: DUOI THANG TAY] Dem nguoc: 4 giay...');
  assert.equal(c.phase,1); assert.equal(c.seconds,4);
  c.accept('[GIAI DOAN 2: NAM CHAT TAY] Dem nguoc: 3 giay...');
  assert.equal(c.phase,2); assert.equal(c.seconds,3);
  c.accept('HIEU CHUAN THANH CONG VA DA LUU 56 BYTE VAO FLASH NVS!');
  assert.equal(c.outcome,'waiting');
  for(let i=1;i<=5;i++) c.accept(`Ngon ${i}: F_min = 1000 | F_max = 300 | Bien do span = 700 ADC [DAT]`);
  assert.equal(c.outcome,'success');
  const bad=new M.CalibrationTracker();
  bad.accept('HIEU CHUAN THANH CONG VA DA LUU');
  for(let i=1;i<=5;i++) bad.accept(`Ngon ${i}: F_min = 1000 | F_max = 300 | span = ${i===5?200:700} ADC`);
  assert.equal(bad.outcome,'invalid');
  const failed=new M.CalibrationTracker();
  failed.accept('[LOI] Hieu chuan dung: MPU loi hoac tu the khong on dinh (ESP_FAIL).');
  assert.equal(failed.outcome,'failure');
  failed.accept('[LOI] LOI LUU HIEU CHUAN VAO FLASH NVS!');
  assert.equal(failed.outcome,'failure');
});
test('serial decoder exposes calibration messages without disrupting samples', () => {
  const d=new M.SerialDecoder();
  assert.deepEqual(d.feed('[GIAI DOAN 1: DUOI THANG TAY] Dem nguoc: 5 giay...\n'),[{type:'calibration',line:'[GIAI DOAN 1: DUOI THANG TAY] Dem nguoc: 5 giay...'}]);
  assert.equal(d.feed('Ngon 1: F_min = 123 | F_max = 456 | span = 333 ADC [DAT]\n')[0].type,'calibration');
});

test('three-second collection countdown uses elapsed time', () => {
  assert.equal(M.collectionCountdown(0),3);
  assert.equal(M.collectionCountdown(1000),2);
  assert.equal(M.collectionCountdown(2999),1);
  assert.equal(M.collectionCountdown(3000),0);
  assert.equal(M.collectionCountdown(8000),0);
});
