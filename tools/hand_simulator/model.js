/* Kinematics adapted from Ernest Wang's hand-kinematics (MIT).
 * Source revision c4ce375c81d805c6cf880743f530dadae752658b; see LICENSE.upstream.
 * All geometry is in mm. Sensor axes are assumed aligned with the hand frame.
 */
"use strict";
(function(root) {
  const DEG=Math.PI/180;
  const DIGITS=['thumb','index','middle','ring','little'];
  const CSV_CHANNELS='flex1_thumb,flex2_index,flex3_mid,flex4_ring,flex5_pinky,acc_x,acc_y,acc_z,gyro_x,gyro_y,gyro_z';
  const CSV_HEADER='frame,time_ms,'+CSV_CHANNELS;
  const SEG={thumb:{mc:.232,pp:.165,dp:.140},index:{mc:.435,pp:.247,mp:.117,dp:.141},
    middle:{mc:.432,pp:.275,mp:.139,dp:.141},ring:{mc:.396,pp:.268,mp:.126,dp:.144},
    little:{mc:.376,pp:.209,mp:.090,dp:.131}};
  const MCP_X={index:.39,middle:.13,ring:-.13,little:-.39};
  const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));

  function validateRow(row,index) {
    if(!Array.isArray(row)||row.length!==11||!row.every(v=>typeof v==='number'&&Number.isFinite(v)))
      throw new Error(`Hàng ${index+1}: cần đúng 11 số hữu hạn.`);
    if(row.slice(0,5).some(v=>v<0||v>1)) throw new Error(`Hàng ${index+1}: Flex phải nằm trong [0, 1].`);
    return row.slice();
  }
  function parseWindow(text) {
    text=text.replace(/^\uFEFF/,'').trim();
    if(!text) throw new Error('Chưa có dữ liệu.');
    let frames;
    if(/^[\[{]/.test(text)) {
      let data;
      try {data=JSON.parse(text);} catch {throw new Error('JSON không hợp lệ.');}
      const rows=Array.isArray(data)?data:data?.window_buf;
      if(!Array.isArray(rows)) throw new Error('JSON phải là ma trận hoặc {"window_buf": [...]} .');
      frames=rows.map((r,i)=>({time:i*20,values:validateRow(r,i)}));
    } else {
      const lines=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
      frames=[];
      let columns=null,firstFrame=null;
      for(const line of lines) {
        if(/^--- (CSV DUMP|HET DU LIEU CSV)/.test(line)) continue;
        if(line===CSV_HEADER||line===CSV_CHANNELS) {
          if(columns!==null||frames.length) throw new Error('Chỉ nhập một cửa sổ CSV mỗi lần.');
          columns=line===CSV_HEADER?13:11;continue;
        }
        const cells=line.split(',').map(s=>s.trim());
        const nums=cells.map(s=>s===''?NaN:Number(s));
        columns??=nums.length;
        if(![11,13].includes(columns)||nums.length!==columns||!nums.every(Number.isFinite))
          throw new Error(`Hàng ${frames.length+1}: CSV cần 11 cột, hoặc frame,time_ms và 11 cột.`);
        if(columns===13) {
          firstFrame??=nums[0];
          if(!Number.isInteger(nums[0])||nums[0]<0||nums[0]!==firstFrame+frames.length)
            throw new Error('Chỉ số frame phải liên tiếp, không âm.');
        }
        const time=columns===13?nums[1]:frames.length*20;
        if(time<0||(frames.length&&time<=frames.at(-1).time)) throw new Error('time_ms phải tăng nghiêm ngặt và không âm.');
        frames.push({time,values:validateRow(nums.slice(columns===13?2:0),frames.length)});
      }
      if(frames.length) {
        const origin=frames[0].time;
        frames.forEach(f=>f.time-=origin);
      }
    }
    if(frames.length<1||frames.length>75) throw new Error('Mỗi cửa sổ cần từ 1 đến 75 hàng (mục 5).');
    return frames;
  }

  function mul(A,B) {
    return A.map(r=>B[0].map((_,j)=>r.reduce((s,v,k)=>s+v*B[k][j],0)));
  }
  function rx(a) {const c=Math.cos(a),s=Math.sin(a);return [[1,0,0],[0,c,-s],[0,s,c]];}
  function ry(a) {const c=Math.cos(a),s=Math.sin(a);return [[c,0,s],[0,1,0],[-s,0,c]];}
  function rz(a) {const c=Math.cos(a),s=Math.sin(a);return [[c,-s,0],[s,c,0],[0,0,1]];}
  const ap=(R,v)=>R.map(r=>r.reduce((s,n,i)=>s+n*v[i],0));
  const add=(a,b)=>a.map((v,i)=>v+b[i]);

  function fingerPose(flex) {
    if(!Array.isArray(flex)||flex.length!==5||!flex.every(v=>Number.isFinite(v)&&v>=0&&v<=1))
      throw new Error('Cần 5 Flex hữu hạn trong [0, 1].');
    const out={};
    // shortcut: one sensor cannot identify separate joints; fit these grasp ratios using joint measurements when available.
    DIGITS.slice(1).forEach((f,i)=>out[f]={mcp:85*flex[i+1],pip:105*flex[i+1],dip:.67*105*flex[i+1],abd:0});
    out.thumb={cmcF:25*flex[0],cmcA:10*flex[0],cmcR:0,mcp:50*flex[0],ip:60*flex[0],abd:0};
    return out;
  }
  function handPoints(flex,left=true) {
    const q=fingerPose(flex),out={},hl=194.1,hb=90.4;
    for(const f of DIGITS.slice(1)) {
      const s=SEG[f],j=q[f],x=MCP_X[f]*hb;
      let p=[x,Math.sqrt((s.mc*hl)**2-x*x),.010*hl];
      let R=mul(rz(-j.abd*DEG),rx(-j.mcp*DEG));
      const pts=[[0,0,0],p];
      for(const [key,ang] of [['pp',0],['mp',j.pip],['dp',j.dip]]) {
        R=mul(R,rx(-ang*DEG));p=add(p,ap(R,[0,s[key]*hl,0]));pts.push(p);
      }
      out[f]=pts;
    }
    const t=q.thumb,s=SEG.thumb;
    let R=mul(rz(-30*DEG),ry(80*DEG));
    R=mul(mul(mul(R,rz(-t.cmcA*DEG)),rx(-t.cmcF*DEG)),ry(t.cmcR*DEG));
    let p=[.24*hb,.12*hl,-.01*hl];
    const pts=[[0,0,0],p];
    p=add(p,ap(R,[0,s.mc*hl,0]));pts.push(p);
    R=mul(R,mul(rz(-t.abd*DEG),rx(-t.mcp*DEG)));
    p=add(p,ap(R,[0,s.pp*hl,0]));pts.push(p);
    R=mul(R,rx(-t.ip*DEG));p=add(p,ap(R,[0,s.dp*hl,0]));pts.push(p);
    out.thumb=pts;
    if(!left) for(const d of DIGITS) out[d]=out[d].map(([x,y,z])=>[-x,y,z]);
    return out;
  }

  function quatMul([w,x,y,z],[a,b,c,d]) {
    return [w*a-x*b-y*c-z*d,w*b+x*a+y*d-z*c,w*c-x*d+y*a+z*b,w*d+x*c-y*b+z*a];
  }
  function relativeOrientation(reference,current) {
    const [w,x,y,z]=reference;
    return quatMul([w,-x,-y,-z],current);
  }
  function rotate(q,v) {return quatMul(quatMul(q,[0,...v]),[q[0],-q[1],-q[2],-q[3]]).slice(1);}
  function mountQuaternion(q,mount) {
    if(mount==='glove') {
      // Measured correction from the former 0-degree view: X -> -Y, Y -> Z, Z -> -X.
      const [w,x,y,z]=q;
      return [w,-z,-x,y];
    }
    const half=Number(mount)*DEG/2,r=[Math.cos(half),0,0,Math.sin(half)];
    return quatMul(quatMul(r,q),[r[0],0,0,-r[3]]);
  }
  function initialQuaternion(values) {
    const [ax,ay,az]=values.slice(5,8),norm=Math.hypot(ax,ay,az);
    if(norm<.85||norm>1.15) return [1,0,0,0];
    const roll=Math.atan2(ay,az),pitch=Math.atan2(-ax,Math.hypot(ay,az));
    return quatMul([Math.cos(pitch/2),0,Math.sin(pitch/2),0],[Math.cos(roll/2),Math.sin(roll/2),0,0]);
  }
  function updateOrientation(q,values,dt) {
    let rate=values.slice(8,11).map(v=>v*DEG);
    const a=values.slice(5,8),norm=Math.hypot(...a);
    if(norm>=.85&&norm<=1.15) {
      const measured=a.map(v=>v/norm);
      const gravity=rotate([q[0],-q[1],-q[2],-q[3]],[0,0,1]);
      const error=[measured[1]*gravity[2]-measured[2]*gravity[1],
        measured[2]*gravity[0]-measured[0]*gravity[2],measured[0]*gravity[1]-measured[1]*gravity[0]];
      rate=rate.map((v,i)=>v+2*error[i]);
    }
    const speed=Math.hypot(...rate),angle=speed*dt/2;
    const step=speed>1e-12?[Math.cos(angle),...rate.map(v=>v/speed*Math.sin(angle))]:[1,0,0,0];
    const next=quatMul(q,step),normQ=Math.hypot(...next);
    return next.map(v=>v/normQ);
  }
  function angles(q) {
    const [w,x,y,z]=q;
    return {quaternion:q,roll:Math.atan2(2*(w*x+y*z),1-2*(x*x+y*y))/DEG,
      pitch:Math.asin(clamp(2*(w*y-z*x),-1,1))/DEG,yaw:Math.atan2(2*(w*z+x*y),1-2*(y*y+z*z))/DEG};
  }
  function orientationQuaternion(roll,pitch,yaw) {
    const x=roll*DEG/2,y=pitch*DEG/2,z=yaw*DEG/2;
    return quatMul(quatMul([Math.cos(z),0,0,Math.sin(z)],
      [Math.cos(y),0,Math.sin(y),0]),[Math.cos(x),Math.sin(x),0,0]);
  }
  function orientationFrames(frames) {
    let q=initialQuaternion(frames[0].values);
    return frames.map((f,i)=>{
      if(i) q=updateOrientation(q,f.values,(f.time-frames[i-1].time)/1000);
      return angles(q);
    });
  }
  function demoWindow() {
    // Synthetic, not a recording or interpolation of the sparse document examples.
    return Array.from({length:75},(_,i)=>{
      const t=i*.02,phase=i/74,flex=Math.sin(Math.PI*phase)**2;
      const roll=25*DEG*Math.sin(2*Math.PI*phase),pitch=15*DEG*Math.sin(Math.PI*phase);
      const rd=25*DEG*2*Math.PI/1.48*Math.cos(2*Math.PI*phase),pd=15*DEG*Math.PI/1.48*Math.cos(Math.PI*phase);
      const acc=[-Math.sin(pitch),Math.sin(roll)*Math.cos(pitch),Math.cos(roll)*Math.cos(pitch)];
      const gyro=[rd/DEG,pd*Math.cos(roll)/DEG,-pd*Math.sin(roll)/DEG];
      return {time:Math.round(t*1000),values:[.8*flex,flex,flex,.95*flex,.9*flex,...acc,...gyro]};
    });
  }
  function validDatasetLabel(label) {
    return /^[A-Za-z0-9_-]{1,64}$/.test(label)&&!/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(label);
  }
  function collectionCountdown(elapsed) {return Math.max(0,Math.ceil((3000-elapsed)/1000));}
  function datasetCSV(frames) {
    if(frames.length<15||frames.length>75) throw new Error('Mẫu cần từ 15 đến 75 khung.');
    const text=[CSV_HEADER,...frames.map((f,i)=>[i,f.time,...f.values].join(','))].join('\n')+'\n';
    parseWindow(text);
    return text;
  }
  class CalibrationTracker {
    constructor() {this.phase=0;this.seconds=null;this.spans=Array(5).fill(null);this.result=null;this.detail='';}
    accept(line) {
      const phase=line.match(/GIAI DOAN ([12]):.*DEM NGUOC:\s*(\d+)/i);
      const span=line.match(/Ngon\s+([1-5]):.*?span\s*=\s*([\d.]+)/i);
      if(phase) {this.phase=Number(phase[1]);this.seconds=Number(phase[2]);}
      if(span) this.spans[Number(span[1])-1]=Number(span[2]);
      if(/HIEU CHUAN THANH CONG VA DA LUU/i.test(line)) this.result='success';
      if(/HIEU CHUAN DUNG:|HIEU CHUAN KHONG DAT|LOI LUU HIEU CHUAN/i.test(line)) {this.result='failure';this.detail=line;}
    }
    get outcome() {
      if(this.result==='failure')return 'failure';
      if(this.result==='success'&&this.spans.every(Number.isFinite))return this.spans.every(s=>s>=300)?'success':'invalid';
      return 'waiting';
    }
  }
  class SerialDecoder {
    constructor() {this.pending='';this.dump=null;this.expected=null;}
    feed(chunk) {
      try {
        this.pending+=chunk;
        if(this.pending.length>65536) throw new Error('Gói Serial quá dài.');
        const lines=this.pending.split('\n');this.pending=lines.pop();
        if(this.pending.length>16384) throw new Error('Dòng Serial quá dài.');
        const events=[];
        for(const raw of lines) {
          const line=raw.trim();
          if(line.startsWith('[LIVE_MPU_ERROR]')) {events.push({type:'mpu_error'});continue;}
          if(/GIAI DOAN [12]:.*DEM NGUOC:|HIEU CHUAN THANH CONG VA DA LUU|HIEU CHUAN DUNG:|HIEU CHUAN KHONG DAT|LOI LUU HIEU CHUAN|^Ngon\s+[1-5]:.*?span\s*=|^Gyro Bias:/i.test(line)) {
            events.push({type:'calibration',line});continue;
          }
          const start=line.match(/^--- CSV DUMP CU CHI GAN NHAT \(DO DAI: (\d+) KHUNG = \d+ ms\) ---$/);
          if(start) {this.dump=null;this.expected=Number(start[1]);continue;}
          if(line===CSV_HEADER) {this.dump=[line];continue;}
          if(/^--- HET DU LIEU CSV/.test(line)) {
            if(this.dump) {
              const frames=parseWindow(this.dump.join('\n'));
              if(this.expected!==null&&frames.length!==this.expected) throw new Error('Số khung CSV không khớp firmware.');
              events.push({type:'window',frames,complete:this.expected!==null});this.dump=null;this.expected=null;
            }
          } else if(/^[+\-\d.]/.test(line)&&line.includes(',')) {
            if(this.dump) {
              this.dump.push(line);
              if(this.dump.length>76) throw new Error('Cửa sổ Serial vượt 75 hàng.');
            } else {
              const frame=parseWindow(line)[0],cells=line.split(',');
              events.push({type:'sample',values:frame.values,time:cells.length===13?Number(cells[1]):null});
            }
          }
        }
        return events;
      } catch(error) {this.pending='';this.dump=null;this.expected=null;throw error;}
    }
  }
  const api={DIGITS,CSV_HEADER,CSV_CHANNELS,parseWindow,validDatasetLabel,collectionCountdown,datasetCSV,CalibrationTracker,fingerPose,handPoints,rotate,relativeOrientation,mountQuaternion,orientationQuaternion,initialQuaternion,
    updateOrientation,angles,orientationFrames,demoWindow,SerialDecoder};
  if(typeof module!=='undefined'&&module.exports) module.exports=api;
  else root.HandSim=api;
})(globalThis);
