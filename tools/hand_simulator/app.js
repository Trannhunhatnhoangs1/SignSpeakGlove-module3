"use strict";
const M=HandSim,$=id=>document.getElementById(id);
const names=['Cái','Trỏ','Giữa','Áp út','Út'];
const colors=['#f5b86c','#68bfff','#6ed9bf','#bba0fa','#f086a3'];
const cv=$('hand'),ctx=cv.getContext('2d');
let frames=[],orientations=[],index=0,playing=false,playTime=0,previous=0,live=false;
let handAz=0,handEl=0,zoom=1,width=1,height=1;
let handX=0,handY=0,moveMode=false;
let port=null,reader=null,closing=false,serialTask=null,dumpTimer=null,lastSerialTime=null,lastRx=0,streamTimer=null,wantLive=false;
let liveQ=[1,0,0,0],liveReference=null,liveAngle=null;
let datasetFolder=null,collectLabel=null,calibration=null,calibrationTimer=null,dumping=false;
let prepareLabel=null,countdownTimer=null,countdownReady=false;
let pendingSample=null,savingSample=false;
let staticCapture=null,staticTimer=null,dynamicCapture=null;
let openedFile=null,openedSample=null,openingFile=false;
const saveSample=document.createElement('button'),discardSample=document.createElement('button');
const markReference=$('mark-reference'),openedReference=$('opened-reference');
saveSample.textContent='Lưu mẫu';
discardSample.className='secondary';
$('dataset-status').before(saveSample,discardSample);

function updateCollect() {
  $('collect').disabled=!port||!datasetFolder||collectLabel!==null||!!calibration||dumping||!!pendingSample||!!staticCapture||(prepareLabel!==null&&!countdownReady);
  $('collect').textContent=countdownReady?'Hoàn tất và xem mẫu':'Chuẩn bị thu mẫu';
  saveSample.hidden=discardSample.hidden=!pendingSample;
  $('reference-option').hidden=!pendingSample;
  if(!pendingSample)markReference.checked=false;
  markReference.disabled=savingSample;
  saveSample.disabled=discardSample.disabled=savingSample;
  discardSample.textContent=pendingSample?.path?'Đóng bản xem lại':'Hủy mẫu';
  $('demo').disabled=$('load').disabled=$('file').disabled=!!pendingSample;
  $('open-file').disabled=openingFile||!!pendingSample||prepareLabel!==null||collectLabel!==null||dumping||!!calibration;
  $('connect').disabled=!!pendingSample&&!port||!navigator.serial||!window.isSecureContext;
  $('return-live').hidden=live||!port;
  $('return-live').disabled=!!pendingSample||prepareLabel!==null||collectLabel!==null||dumping||!!calibration;
  $('cancel-collect').hidden=prepareLabel===null;
  $('dataset-label').disabled=prepareLabel!==null||collectLabel!==null||!!pendingSample;
  $('collection-mode').disabled=prepareLabel!==null||collectLabel!==null||!!pendingSample;
  $('dump').disabled=!port||collectLabel!==null||!!calibration||dumping||prepareLabel!==null||!!pendingSample;
  $('calibrate').disabled=!port||!!calibration||dumping||collectLabel!==null||prepareLabel!==null||!!pendingSample;
  $('dataset-folder').disabled=!window.showDirectoryPicker||collectLabel!==null||!!calibration||prepareLabel!==null||!!pendingSample;
}
saveSample.onclick=async()=>{
  if(!pendingSample||savingSample)return;
  savingSample=true;updateCollect();
  const sample=pendingSample,reference=markReference.checked;
  try {
    const save=async()=>{
      sample.path??=await saveDataset(sample.frames,sample.label,sample.kind);
      if(reference)await saveReference(sample.path,sample.label);
    };
    await withDatasetLock(save);
    pendingSample=null;
    $('dataset-status').textContent=reference
      ? `Đã lưu ${sample.path} và đánh dấu trong manifest.csv.` : `Đã lưu ${sample.path}.`;
  } catch(error) {
    $('dataset-status').textContent=sample.path
      ? `Đã lưu ${sample.path}. Chưa ghi được mẫu đại diện vào manifest.csv: ${error.message}. Bấm Lưu mẫu để thử lại.`
      : `Không lưu được mẫu: ${error.message}. Có thể thử lại hoặc hủy.`;
  }
  finally {savingSample=false;updateCollect();}
};
discardSample.onclick=()=>{
  if(!pendingSample||savingSample)return;
  const path=pendingSample.path;
  pendingSample=null;setPlaying(false);updateCollect();
  $('dataset-status').textContent=path?`Đã giữ file ${path}.`:'Đã hủy mẫu; chưa lưu file.';
};
updateCollect();
function cancelPreparation() {clearInterval(countdownTimer);clearTimeout(staticTimer);countdownTimer=null;staticTimer=null;staticCapture=null;dynamicCapture=null;prepareLabel=null;countdownReady=false;updateCollect();}
$('cancel-collect').onclick=()=>{cancelPreparation();$('dataset-status').textContent='Đã hủy lượt thu; chưa lưu mẫu.';};
function showCalibration() {
  if(calibration.phase) $('calibration-status').textContent=calibration.phase===1
    ? `Giai đoạn 1: giơ bàn tay, duỗi các ngón và giữ yên — còn ${calibration.seconds} giây.`
    : `Giai đoạn 2: nắm chặt bàn tay — còn ${calibration.seconds} giây.`;
  $('calibration-details').textContent=calibration.spans.map((s,i)=>`${names[i]}: ${s===null?'chờ':s.toFixed(1)+' ADC '+(s>=300?'ĐẠT':'CHƯA ĐẠT')}`).join(' | ');
}
async function finishCalibration(reason) {
  clearTimeout(calibrationTimer);calibrationTimer=null;
  const result=calibration;calibration=null;
  $('calibration-status').textContent=reason||(result.outcome==='success'
    ? 'Hiệu chỉnh thành công, 5/5 ngón đạt; firmware đã lưu NVS.'
    : result.outcome==='failure'?`Hiệu chỉnh thất bại: ${result.detail}`
    : 'Không xác nhận được hiệu chỉnh: thiếu kết quả hoặc biên độ 5 ngón chưa đạt.');
  updateCollect();
  if(port?.writable&&!closing) {
    try {wantLive=true;await serialCommand('1');$('serial-status').textContent='Đang chờ dữ liệu trực tiếp sau hiệu chỉnh.';}
    catch(error) {wantLive=false;message('Không khôi phục được luồng trực tiếp: '+error.message);}
  }
}
$('calibrate').onclick=async()=>{
  clearOpenedReference();
  calibration=new M.CalibrationTracker();updateCollect();
  $('calibration-details').textContent='';
  $('calibration-status').textContent='Chuẩn bị: giơ bàn tay, duỗi các ngón và giữ yên.';
  try {
    wantLive=false;clearInterval(streamTimer);leaveLive();
    await serialCommand('0c');
    calibrationTimer=setTimeout(()=>finishCalibration('Không nhận đủ kết quả hiệu chỉnh; kiểm tra thiết bị và thử lại.'),20000);
  } catch(error) {await finishCalibration('Không gửi được lệnh hiệu chỉnh: '+error.message);}
};
async function saveDataset(frames,label,kind) {
  const csv=M.datasetCSV(frames),root=kind==='static'?await datasetFolder.getDirectoryHandle('tu_the_tinh',{create:true}):datasetFolder;
  const folder=await root.getDirectoryHandle(label,{create:true});
  for(let i=1;i<10000;i++) {
    const name=`sample_${String(i).padStart(2,'0')}.csv`;
    try {await folder.getFileHandle(name);continue;}
    catch(error) {if(error.name!=='NotFoundError')throw error;}
    const file=await folder.getFileHandle(name,{create:true});
    await writeDatasetFile(file,csv);
    return `${kind==='static'?'tu_the_tinh/':''}${label}/${name}`;
  }
  throw new Error('Đã hết tên mẫu.');
}
async function writeDatasetFile(file,csv) {
  const writer=await file.createWritable();
  try {await writer.write(csv);await writer.close();}
  catch(error) {await writer.abort().catch(()=>{});throw error;}
}
function withDatasetLock(action) {
  return navigator.locks?navigator.locks.request('signspeak-dataset-save',action):action();
}
const manifestHeader='file,label,session_id,quality,role';
function csvValue(field) {
  return field.startsWith('"')?field.slice(1,-1).replaceAll('""','"'):field;
}
async function readReference(root,path) {
  let file;
  try {file=await root.getFileHandle('manifest.csv');}
  catch(error) {if(error.name!=='NotFoundError')throw error;}
  const csv=file?await (await file.getFile()).text():'';
  const [header]=csv.split(/\r?\n/,1);
  if(csv&&header!==manifestHeader)throw new Error('Tiêu đề manifest.csv không đúng định dạng');
  const field='("(?:[^"]|"")*"|[^",\\r\\n]*)';
  const rows=new RegExp(Array(5).fill(field).join(',')+'(\\r?\\n|$)','y');
  rows.lastIndex=csv.indexOf('\n')+1;
  while(rows.lastIndex>0&&rows.lastIndex<csv.length) {
    const row=rows.exec(csv);
    if(!row)throw new Error('Có dòng dữ liệu sai định dạng trong manifest.csv');
    if(csvValue(row[1])===path)return {file,csv,row,marked:csvValue(row[5])==='reference'};
  }
  return {file,csv,row:null,marked:false};
}
async function saveReference(path,label,marked=true,root=datasetFolder) {
  const {file,csv,row,marked:previous}=await readReference(root,path);
  if(marked===previous)return;
  const newline=csv.includes('\r\n')?'\r\n':'\n';
  let updated;
  if(row) {
    const end=row.index+row[0].length-row[6].length;
    updated=csv.slice(0,end-row[5].length)+(marked?'reference':'')+csv.slice(end);
  } else {
    const prefix=csv||manifestHeader;
    updated=prefix+(prefix.endsWith('\n')?'':newline)+`${path},${label},,,reference`+newline;
  }
  await writeDatasetFile(file??await root.getFileHandle('manifest.csv',{create:true}),updated);
}
$('dataset-folder').onclick=async()=>{
  try {
    datasetFolder=await window.showDirectoryPicker({mode:'readwrite'});
    $('dataset-status').textContent=`Thư mục: ${datasetFolder.name}. Hãy nhập nhãn và kết nối ESP32.`;
    updateCollect();
    await refreshOpenedReference();
  } catch(error) {if(error.name!=='AbortError')$('dataset-status').textContent='Không chọn được thư mục: '+error.message;}
};

M.DIGITS.forEach((d,i)=>{
  const block=document.createElement('div');block.className='flex-row';
  block.innerHTML=`<div class="flex-top"><span style="color:${colors[i]}">Ngón ${names[i]}</span><output id="flex-${i}">0.00</output></div><div class="bar"><span id="bar-${i}" style="background:${colors[i]}"></span></div>`;
  $('flex-readouts').append(block);
  const row=document.createElement('tr');
  row.innerHTML=`<th scope="row">${names[i]}${i===0?'*':''}</th><td id="j-${i}-0"></td><td id="j-${i}-1"></td><td id="j-${i}-2"></td>`;
  $('joint-readouts').append(row);
});
function message(text='') {$('message').textContent=text;}
function setPlaying(value) {playing=value;$('play').textContent=value?'Dừng':'Phát';}
function loadFrames(next,label) {
  clearOpenedReference();
  const nextAngles=M.orientationFrames(next);
  frames=next;orientations=nextAngles;index=0;playTime=0;live=false;liveAngle=null;
  setPlaying(false);$('source').textContent=label;updateCollect();
  $('timeline').max=frames.length-1;$('timeline').disabled=false;$('play').disabled=false;
  message(frames.length<15?'Cửa sổ dưới 15 mẫu: vẫn xem được, chưa đạt T_min để nhận diện cử chỉ.':'');
  render();
}
function loadText(text,label) {
  try {loadFrames(M.parseWindow(text),label);} catch(error) {message(error.message);}
}
function render() {
  if(!frames.length) return;
  const values=frames[index].values,flex=values.slice(0,5),q=M.fingerPose(flex);
  const sensorAngle=live&&liveAngle?liveAngle:orientations[index];
  const angle=M.angles(M.mountQuaternion(sensorAngle.quaternion,$('mount').value));
  for(let i=0;i<5;i++) {
    $('flex-'+i).textContent=flex[i].toFixed(3);$('bar-'+i).style.width=flex[i]*100+'%';
    const j=q[M.DIGITS[i]],angles=i===0?[j.cmcF,j.mcp,j.ip]:[j.mcp,j.pip,j.dip];
    angles.forEach((n,k)=>$('j-'+i+'-'+k).textContent=n.toFixed(1));
  }
  ['ax','ay','az','gx','gy','gz'].forEach((id,i)=>$(id).textContent=values[i+5].toFixed(2));
  ['roll','pitch','yaw'].forEach(id=>$(id).textContent=angle[id].toFixed(1)+'°');
  $('timeline').value=index;$('frame-label').textContent=`${index+1} / ${frames.length} mẫu`;
  $('time-label').textContent=frames[index].time+' ms';
  $('duration').textContent=frames.at(-1).time+20+' ms';
  $('phase-label').textContent=live?'Trực tiếp · bộ đệm 75 mẫu':$('source').textContent==='USB · Tư thế tĩnh'?'Tư thế tĩnh':index<8?'Pre-roll · mẫu 1–8':index<14?'Tích lũy trước T_min':'Đủ T_min · ≥ 15 mẫu';
  draw(flex,$('imu').checked?angle.quaternion:[1,0,0,0]);
}
function viewRotation(az,el) {
  const rad=Math.PI/180,ca=Math.cos(az*rad),sa=Math.sin(az*rad),ce=Math.cos(el*rad),se=Math.sin(el*rad);
  return ([x,y,z])=>{
    const depth=-x*sa+z*ca;
    return [x*ca+z*sa,y*ce-depth*se,y*se+depth*ce];
  };
}
function draw(flex,quaternion) {
  const K=M.handPoints(flex);
  const turnAboutFingers=viewRotation(handAz,0),tiltHand=viewRotation(0,handEl);
  const k=Math.min(width/300,height/280)*zoom;
  function project([x,y,z],isHand=true) {
    const relative=[x,y-85,z];
    const view=isHand?M.rotate(quaternion,turnAboutFingers(relative)):relative;
    const [vx,vy,depth]=isHand?tiltHand(view):view;
    return [width/2+vx*k+(isHand?handX*width:0),
      height/2-vy*k+(isHand?handY*height:0),depth];
  }
  function path(points) {ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(p[0],p[1]):ctx.moveTo(p[0],p[1]));}
  ctx.clearRect(0,0,width,height);
  ctx.strokeStyle='#1c2c3f';ctx.lineWidth=1;
  // Only the hand receives the IMU orientation and drag rotation.
  for(let t=-200;t<=250;t+=25) {
    for(const line of [[[-200,t,-45],[200,t,-45]],[[t,-200,-45],[t,250,-45]]]) {
      path(line.map(p=>project(p,false)));ctx.stroke();
    }
  }
  const wristLeft=[-24,0,0],wristRight=[24,0,0];
  const outline=[K.index[1],K.middle[1],K.ring[1],K.little[1],wristLeft,wristRight,K.thumb[1]];
  const faces=[];
  for(const z of [-7,7]) faces.push(outline.map(p=>[p[0],p[1],p[2]+z]));
  for(let i=0;i<outline.length;i++) {
    const a=outline[i],b=outline[(i+1)%outline.length];
    faces.push([[a[0],a[1],a[2]-7],[b[0],b[1],b[2]-7],[b[0],b[1],b[2]+7],[a[0],a[1],a[2]+7]]);
  }
  const shapes=faces.map((p,i)=>({type:'palm',color:['#406479','#263f56'][i]??'#304b60',p:p.map(v=>project(v))}));
  const radii=[10,9,10,9,8];
  for(let d=0;d<5;d++) {
    const points=K[M.DIGITS[d]].map(p=>project(p));
    for(let i=2;i<5;i++) shapes.push({type:'bone',a:points[i-1],b:points[i],r:radii[d]*(1-(i-2)*.12)*k,color:colors[d]});
  }
  shapes.forEach(s=>s.depth=s.type==='palm'?s.p.reduce((sum,p)=>sum+p[2],0)/s.p.length:(s.a[2]+s.b[2])/2);
  shapes.sort((a,b)=>a.depth-b.depth);ctx.lineCap='round';
  for(const s of shapes) {
    if(s.type==='palm') {
      path(s.p);ctx.closePath();ctx.fillStyle=s.color;ctx.fill();ctx.strokeStyle='#4e6c84';ctx.lineWidth=1;ctx.stroke();
    } else {
      path([s.a,s.b]);ctx.strokeStyle='#0a1320';ctx.lineWidth=s.r*2+3;ctx.stroke();
      path([s.a,s.b]);ctx.strokeStyle=s.color;ctx.lineWidth=s.r*2;ctx.stroke();
      path([s.a,s.b]);ctx.strokeStyle='#ffffff45';ctx.lineWidth=s.r*.45;ctx.stroke();
      ctx.beginPath();ctx.arc(s.a[0],s.a[1],Math.max(2,s.r*.55),0,2*Math.PI);ctx.fillStyle='#142334';ctx.fill();
    }
  }
  // Metacarpal landmarks keep the five sensor-to-digit assignments visible.
  M.DIGITS.forEach((d,i)=>{
    const p=project(K[d][d==='thumb'?2:1]);ctx.fillStyle=colors[i];
    ctx.beginPath();ctx.arc(p[0],p[1],3,0,7);ctx.fill();
  });
  ctx.strokeStyle='#8da4ba';ctx.lineWidth=1;path([[width-25-50*k,height-28],[width-25,height-28]]);ctx.stroke();
  ctx.fillStyle='#9baec5';ctx.font='10px Segoe UI';ctx.textAlign='right';ctx.fillText('50 mm',width-25,height-36);ctx.textAlign='left';
}
function resize() {
  const r=cv.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,2);
  width=r.width;height=r.height;cv.width=Math.round(width*dpr);cv.height=Math.round(height*dpr);
  ctx.setTransform(dpr,0,0,dpr,0,0);render();
}
new ResizeObserver(resize).observe(cv.parentElement);
let drag=null;
function moveHand(dx,dy) {
  handX=Math.max(-.4,Math.min(.4,handX+dx/width));
  handY=Math.max(-.4,Math.min(.4,handY+dy/height));
}
$('move-hand').onclick=()=>{
  moveMode=!moveMode;
  $('move-hand').setAttribute('aria-pressed',String(moveMode));
  $('drag-hint').textContent=moveMode?'Kéo để di chuyển tay · Cuộn để thu phóng':'Kéo để xoay bàn tay · Cuộn để thu phóng';
  cv.style.cursor=moveMode?'move':'';
};
$('center-hand').onclick=()=>{handX=handY=0;render();};
cv.onpointerdown=e=>{
  if(e.button!==0||drag)return;
  drag={x:e.clientX,y:e.clientY,id:e.pointerId,move:moveMode};
  cv.setPointerCapture(e.pointerId);
};
cv.onpointermove=e=>{
  if(!drag||drag.id!==e.pointerId)return;
  const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
  if(drag.move)moveHand(dx,dy);
  else {
    handAz=(handAz-dx*.9)%360;handEl=(handEl+dy*.9)%360;
  }
  drag.x=e.clientX;drag.y=e.clientY;
  render();
};
cv.onpointerup=cv.onpointercancel=cv.onlostpointercapture=e=>{if(drag?.id===e.pointerId)drag=null;};
cv.onkeydown=e=>{
  const step={ArrowLeft:[-10,0],ArrowRight:[10,0],ArrowUp:[0,-10],ArrowDown:[0,10]}[e.key];
  if(!step)return;
  e.preventDefault();
  moveHand(...step);render();
};
cv.addEventListener('wheel',e=>{e.preventDefault();zoom=Math.max(.5,Math.min(2,zoom*Math.exp(-e.deltaY*.001)));render();},{passive:false});
$('imu').onchange=render;
function leaveLive() {
  if(!live)return;
  const origin=frames[0].time;
  frames.forEach(f=>f.time-=origin);
  playTime=frames[index].time;live=false;liveAngle=null;$('timeline').disabled=false;
}
$('play').onclick=()=>{
  leaveLive();
  if(index===frames.length-1&&!playing){index=0;playTime=0;}
  setPlaying(!playing);
};
$('reset').onclick=()=>{leaveLive();index=0;playTime=0;setPlaying(false);render();};
$('timeline').oninput=()=>{index=Number($('timeline').value);playTime=frames[index].time;setPlaying(false);render();};
$('demo').onclick=()=>loadFrames(M.demoWindow(),'DEMO · Dữ liệu tổng hợp');
$('load').onclick=()=>loadText($('input').value,'Ma trận nhập tay');
function clearOpenedReference() {
  openedFile=openedSample=null;
  $('opened-reference-option').hidden=true;
}
async function refreshOpenedReference() {
  const handle=openedFile,root=datasetFolder,status=$('opened-reference-status');
  openedSample=null;
  openedReference.checked=false;
  openedReference.disabled=true;
  $('opened-reference-option').hidden=!handle;
  if(!handle)return;
  if(!root) {status.textContent='Chọn thư mục dataset để đánh dấu mẫu này.';return;}
  status.textContent='Đang kiểm tra mẫu…';
  try {
    const parts=await root.resolve(handle);
    if(openedFile!==handle||datasetFolder!==root)return;
    const label=parts?.at(-2),name=parts?.at(-1);
    if(!(parts?.length===2||(parts?.length===3&&parts[0]==='tu_the_tinh'))||
        !M.validDatasetLabel(label)||!/^[^",\r\n]+\.csv$/i.test(name)) {
      status.textContent='Chọn CSV trong thư mục nhãn thuộc dataset đã chọn.';
      return;
    }
    const path=parts.join('/');
    const {marked}=await readReference(root,path);
    if(openedFile!==handle||datasetFolder!==root)return;
    openedSample={root,path,label,marked};
    openedReference.checked=marked;
    openedReference.disabled=false;
    status.textContent=path;
  } catch(error) {
    if(openedFile===handle&&datasetFolder===root)status.textContent='Không đọc được manifest.csv: '+error.message;
  }
}
openedReference.onchange=async()=>{
  const sample=openedSample,marked=openedReference.checked,status=$('opened-reference-status');
  if(!sample||openedReference.disabled)return;
  openedReference.disabled=true;
  try {
    await withDatasetLock(()=>saveReference(sample.path,sample.label,marked,sample.root));
    if(openedSample!==sample)return;
    sample.marked=marked;
    status.textContent=marked?`Đã đánh dấu ${sample.path}.`:`Đã bỏ đánh dấu ${sample.path}.`;
  } catch(error) {
    if(openedSample!==sample)return;
    openedReference.checked=sample.marked;
    status.textContent='Không cập nhật được manifest.csv: '+error.message;
  } finally {if(openedSample===sample)openedReference.disabled=false;}
};
async function openPreview(file,handle=null) {
  if(file.size>1024*1024)throw new Error('File vượt 1 MB; hãy tách thành cửa sổ tối đa 75 mẫu.');
  const next=M.parseWindow(await file.text());
  if(pendingSample)return;
  loadFrames(next,'File · '+file.name);
  if(handle&&/\.csv$/i.test(file.name)&&next.length>=15) {
    openedFile=handle;
    await refreshOpenedReference();
  }
}
$('open-file').onclick=async()=>{
  if($('open-file').disabled)return;
  if(!window.showOpenFilePicker) {$('file').click();return;}
  openingFile=true;updateCollect();
  try {
    const [handle]=await window.showOpenFilePicker({
      ...(datasetFolder?{startIn:datasetFolder}:{}),
      types:[{description:'Dữ liệu bàn tay',accept:{'text/csv':['.csv'],'application/json':['.json'],'text/plain':['.txt']}}]
    });
    await openPreview(await handle.getFile(),handle);
  } catch(error) {if(error.name!=='AbortError')message(error.message);}
  finally {openingFile=false;updateCollect();}
};
$('file').onchange=async()=>{
  const file=$('file').files[0];if(!file)return;
  try {await openPreview(file);} catch(error) {message(error.message);}
  $('file').value='';
};
function tick(now) {
  const dt=previous?now-previous:0;previous=now;
  if(playing) {
    playTime+=dt*Number($('speed').value);
    const end=frames.at(-1).time+20;
    if(playTime>=end) {
      if($('loop').checked)playTime%=end;
      else {playTime=frames.at(-1).time;setPlaying(false);}
    }
    index=0;while(index+1<frames.length&&frames[index+1].time<=playTime)index++;
    render();
  }
  if(live&&now-lastRx>2000){message('Mất dữ liệu trực tiếp hơn 2 giây. Mô hình đang giữ mẫu cuối.');$('serial-status').textContent='Đã kết nối · đang chờ dữ liệu trực tiếp từ ESP32.';leaveLive();}
  requestAnimationFrame(tick);
}
document.addEventListener('visibilitychange',()=>{previous=0;});
$('mount').addEventListener('change',render);

function receiveSample(event) {
  let dt=lastSerialTime!==null&&event.time!==null?(event.time-lastSerialTime)/1000:0;
  if(!liveReference) {
    liveQ=M.initialQuaternion(event.values);
    liveReference=liveQ;
  } else if(dt>0&&dt<=1) {
    liveQ=M.updateOrientation(liveQ,event.values,dt);
  }
  if(dt<=0||dt>1)dt=0;
  liveAngle=M.angles(M.relativeOrientation(liveReference,liveQ));lastSerialTime=event.time;
  if(pendingSample||(openedFile&&!staticCapture))return;
  if(dynamicCapture) {
    const previousFrame=dynamicCapture.at(-1);
    if(event.time===null||!Number.isFinite(event.time)||(previousFrame&&(event.time<=previousFrame.rawTime||event.time-previousFrame.rawTime>120))||dynamicCapture.length>=75) {
      cancelPreparation();$('dataset-status').textContent='Lu\u1ed3ng gi\u00e1n \u0111o\u1ea1n ho\u1eb7c qu\u00e1 75 m\u1eabu; h\u00e3y thu l\u1ea1i.';return;
    }
    dynamicCapture.push({rawTime:event.time,time:event.time-(dynamicCapture[0]?.rawTime??event.time),values:event.values.slice()});
    if(dynamicCapture.length===75) {finishDynamicCapture();return;}
  }
  if(staticCapture) {
    const capture=staticCapture,previousFrame=capture.frames.at(-1);
    if(event.time===null||!Number.isFinite(event.time)||(previousFrame&&(event.time<=previousFrame.rawTime||event.time-previousFrame.rawTime>120))) {
      cancelPreparation();$('dataset-status').textContent='Luồng dữ liệu bị gián đoạn hoặc thiếu thời gian; hãy thu lại.';return;
    }
    capture.frames.push({rawTime:event.time,time:event.time-(capture.frames[0]?.rawTime??event.time),values:event.values.slice()});
    if(capture.frames.length>75) {cancelPreparation();$('dataset-status').textContent='Dữ liệu tĩnh không hợp lệ; hãy thu lại.';return;}
    if(capture.frames.at(-1).time>=1000) {
      const sample=capture.frames.map(({time,values})=>({time,values})),label=prepareLabel;
      try {M.datasetCSV(sample);} catch(error) {cancelPreparation();$('dataset-status').textContent='Dữ liệu tĩnh không hợp lệ: '+error.message;return;}
      const moving=sample.some(f=>Math.hypot(...f.values.slice(8,11))>30)||[0,1,2,3,4].some(i=>Math.max(...sample.map(f=>f.values[i]))-Math.min(...sample.map(f=>f.values[i]))>.1);
      cancelPreparation();pendingSample={label,frames:sample,kind:'static'};updateCollect();
      $('dataset-status').textContent=`Đang phát tư thế ${label}. ${moving?'Tay có thể chưa giữ yên; hãy xem kỹ. ':''}Chọn Lưu mẫu hoặc Hủy mẫu.`;
      loadFrames(sample.map(f=>({time:f.time,values:f.values.slice()})),'USB · Tư thế tĩnh');setPlaying(true);return;
    }
  }
  const now=performance.now();
  if(!live) {frames=[];orientations=[];}
  frames.push({time:frames.length?frames.at(-1).time+Math.round(dt*1000):0,values:event.values});
  orientations.push(liveAngle);if(frames.length>75){frames.shift();orientations.shift();}
  live=true;lastRx=now;index=frames.length-1;setPlaying(false);$('timeline').max=index;
  $('timeline').disabled=true;$('source').textContent='USB · CSV trực tiếp';message();render();
}
function receiveWindow(event) {
  if(pendingSample||staticCapture)return;
  clearTimeout(dumpTimer);dumping=false;
  if(collectLabel!==null) {
    try {
      if(!event.complete)throw new Error('Thiếu thông báo độ dài từ firmware.');
      M.datasetCSV(event.frames);
      pendingSample={label:collectLabel,frames:event.frames.map(f=>({time:f.time,values:f.values.slice()}))};
      $('dataset-status').textContent=`Đang phát mẫu ${collectLabel}. Kiểm tra rồi chọn Lưu mẫu hoặc Hủy mẫu; firmware có thể trả mẫu cũ.`;
    } catch(error) {collectLabel=null;updateCollect();$('dataset-status').textContent='Không nhận được mẫu hợp lệ: '+error.message;return;}
    collectLabel=null;
  }
  updateCollect();loadFrames(event.frames,'USB · Cửa sổ đã ghi');setPlaying(true);
}
function startStaticCapture() {
  staticCapture={frames:[]};updateCollect();
  $('dataset-status').textContent='Đang thu tư thế tĩnh trong 1 giây, hãy giữ yên…';
  staticTimer=setTimeout(()=>{cancelPreparation();$('dataset-status').textContent='Không nhận đủ dữ liệu trực tiếp; kiểm tra ESP32 rồi thu lại.';},4000);
}
async function disconnect() {
  if(closing)return;closing=true;clearTimeout(dumpTimer);
  wantLive=false;clearInterval(streamTimer);
  try {await serialCommand('0');} catch(error) {message(error.message);}
  try {if(reader)await reader.cancel();if(serialTask)await serialTask;} catch(error) {message(error.message);}
  closing=false;
}
async function serialCommand(command) {
  if(!port?.writable)return;
  const writer=port.writable.getWriter();
  try {await writer.write(new TextEncoder().encode(command));} finally {writer.releaseLock();}
}
$('return-live').onclick=async()=>{
  if(!port?.writable||pendingSample||prepareLabel!==null||collectLabel!==null||dumping||calibration)return;
  try {
    await serialCommand('1');
    clearOpenedReference();wantLive=true;setPlaying(false);
    $('serial-status').textContent='Đang chờ dữ liệu trực tiếp từ ESP32.';
  } catch(error) {message('Không bật được luồng trực tiếp: '+error.message);}
};
$('connect').onclick=async()=>{
  if(port){await disconnect();return;}
  let selected;
  try {
    selected=await navigator.serial.requestPort();await selected.open({baudRate:115200});port=selected;
    liveReference=null;lastSerialTime=null;
    handAz=handEl=handX=handY=0;
    zoom=1;
    clearOpenedReference();
    $('connect').textContent='Ngắt kết nối';$('dump').disabled=false;updateCollect();
    $('serial-status').textContent='Đã kết nối · đang chờ dữ liệu trực tiếp từ ESP32.';
    wantLive=true;
    await serialCommand('1');
    streamTimer=setInterval(()=>{if(wantLive&&!live&&port?.writable&&!port.writable.locked)serialCommand('1').catch(()=>{});},1500);
    const decoder=new M.SerialDecoder(),utf8=new TextDecoder();
    reader=port.readable.getReader();
    serialTask=(async()=>{
      try {
        while(true) {
          const {value,done}=await reader.read();if(done)break;
          try {
            for(const event of decoder.feed(utf8.decode(value,{stream:true}))) {
              if(event.type==='window') receiveWindow(event);
              else if(event.type==='calibration') {
                if(calibration) {
                  calibration.accept(event.line);showCalibration();
                  if((/^Gyro Bias:/i.test(event.line)&&calibration.result)||/HIEU CHUAN DUNG:/i.test(event.line)) await finishCalibration();
                }
              }
              else if(event.type==='mpu_error') {if(dynamicCapture){cancelPreparation();$('dataset-status').textContent='MPU l\u1ed7i; \u0111\u00e3 h\u1ee7y l\u01b0\u1ee3t thu.';}if(staticCapture){cancelPreparation();$('dataset-status').textContent='MPU lỗi; đã hủy thu tư thế tĩnh.';}message('MPU không đọc được. Kiểm tra kết nối cảm biến và khởi động lại ESP32.');}
              else {receiveSample(event);$('serial-status').textContent='Đang nhận dữ liệu trực tiếp · 115200 baud';}
            }
          } catch(error) {message('Dữ liệu Serial: '+error.message);if(staticCapture){cancelPreparation();$('dataset-status').textContent='Dữ liệu trực tiếp lỗi; đã hủy thu tư thế tĩnh.';}if(collectLabel!==null){collectLabel=null;updateCollect();$('dataset-status').textContent='Không lưu mẫu: '+error.message;}}
        }
      } catch(error) {if(!closing)message('Kết nối Serial bị ngắt: '+error.message);}
      finally {
        reader.releaseLock();reader=null;
        try {await selected.close();} catch(error) {if(!closing)message(error.message);}
        port=null;wantLive=false;clearInterval(streamTimer);leaveLive();clearTimeout(dumpTimer);dumping=false;
        if(prepareLabel!==null){cancelPreparation();$('dataset-status').textContent='Đã ngắt kết nối; lượt thu đã hủy.';}
        if(calibration){clearTimeout(calibrationTimer);calibration=null;$('calibration-status').textContent='Đã ngắt kết nối; không xác nhận được kết quả hiệu chỉnh.';}
        if(collectLabel!==null){collectLabel=null;$('dataset-status').textContent='Đã ngắt kết nối; mẫu chưa được lưu.';}updateCollect();
        $('connect').textContent='Kết nối cổng COM';$('serial-status').textContent='Đã ngắt kết nối.';
        $('timeline').disabled=false;
      }
    })();
  } catch(error) {if(error.name!=='NotFoundError')message('Không mở được cổng COM: '+error.message);}
};
$('dump').onclick=async()=>{
  if(!port?.writable)return;
  dumping=true;updateCollect();
  try {
    wantLive=false;clearInterval(streamTimer);await serialCommand('0d');leaveLive();
    $('serial-status').textContent='Đang đọc cửa sổ đã ghi. Ngắt và kết nối lại để xem trực tiếp.';
    message('Đang chờ cửa sổ CSV từ ESP32…');clearTimeout(dumpTimer);
    dumpTimer=setTimeout(()=>{dumping=false;message('Chưa nhận được cửa sổ. Hãy hiệu chuẩn, thực hiện cử chỉ rồi bấm đọc lại; firmware có thể chưa ghi được cử chỉ.');if(collectLabel!==null){collectLabel=null;$('dataset-status').textContent='Không nhận được mẫu; chưa lưu.';}updateCollect();},4000);
  } catch(error) {dumping=false;message('Không gửi được lệnh d: '+error.message);if(collectLabel!==null){collectLabel=null;$('dataset-status').textContent='Không gửi được lệnh; chưa lưu mẫu.';}updateCollect();}
};
function finishDynamicCapture() {
    const label=prepareLabel,sample=dynamicCapture.map(({time,values})=>({time,values}));
    try {M.datasetCSV(sample);} catch(error) {cancelPreparation();$('dataset-status').textContent='Kh\u00f4ng thu \u0111\u01b0\u1ee3c m\u1eabu h\u1ee3p l\u1ec7: '+error.message;return;}
    cancelPreparation();pendingSample={label,frames:sample};updateCollect();
    $('dataset-status').textContent='\u0110ang xem m\u1eabu m\u1edbi. Ch\u1ecdn L\u01b0u m\u1eabu ho\u1eb7c H\u1ee7y m\u1eabu.';
    loadFrames(sample.map(f=>({time:f.time,values:f.values.slice()})),'USB \u00b7 C\u1eed ch\u1ec9 m\u1edbi');setPlaying(true);
}
$('collect').onclick=async()=>{
  if(countdownReady) {finishDynamicCapture();return;}
  const label=$('dataset-label').value.trim();
  if(!M.validDatasetLabel(label)) {$('dataset-status').textContent='Nhãn chỉ dùng chữ không dấu, số, _ hoặc -; không dùng tên hệ thống Windows.';return;}
  clearOpenedReference();
  prepareLabel=label;countdownReady=false;updateCollect();
  {
    try {if(!port?.writable)throw new Error('Chưa kết nối ESP32.');wantLive=true;await serialCommand('1');}
    catch(error) {cancelPreparation();$('dataset-status').textContent='Không bật được luồng trực tiếp: '+error.message;return;}
    if(prepareLabel===null)return;
  }
  const started=performance.now();
  $('dataset-status').textContent='Chuẩn bị: 3…';
  countdownTimer=setInterval(()=>{
    const seconds=M.collectionCountdown(performance.now()-started);
    if(seconds) $('dataset-status').textContent=`Chuẩn bị: ${seconds}…`;
    else {clearInterval(countdownTimer);countdownTimer=null;if($('collection-mode').value==='static')startStaticCapture();else {dynamicCapture=[];countdownReady=true;updateCollect();$('dataset-status').textContent='Bắt đầu! Thực hiện cử chỉ; tự chốt ở 75 khung hoặc bấm Hoàn tất sớm.';}}
  },100);
};
if(!window.showDirectoryPicker) {$('dataset-folder').disabled=true;$('dataset-status').textContent='Chọn thư mục cần Chrome/Edge hỗ trợ File System Access qua localhost.';}
if(!navigator.serial||!window.isSecureContext) {
  $('connect').disabled=true;$('serial-status').textContent='USB cần Chrome/Edge qua file cục bộ hoặc localhost.';
}
loadFrames(M.demoWindow(),'DEMO · Dữ liệu tổng hợp');resize();requestAnimationFrame(tick);
