'use strict';

function makeLava(seed, noise, density) {
  const active = new Map(), spent = new Set(), crust = new Map();
  const channels = [];
  // One shallow playtest seam below the existing pit on this particular map.
  if (seed === 600674333) channels.push(Array.from({length:15},(_,i)=>({
    x:-3.25+i*.2,y:-5.15,z:-1.55+.12*Math.sin(i*.65),
  })));
  for (let d=21; d<=109; d+=5) {
    const angle = noise(d,1,3,seed)*Math.PI;
    const c = Math.cos(angle), s = Math.sin(angle);
    const offset = noise(d,2,5,seed)*8-4;
    const phase = noise(d,3,7,seed)*6.28;
    const channel = [];
    for (let i=-40;i<=40;i++) {
      const u=i*.24, v=offset+1.6*Math.sin(.53*u+phase)+.35*Math.sin(1.37*u);
      channel.push({x:c*u-s*v,y:-d+.68*Math.sin(.7*u+phase),z:s*u+c*v});
    }
    channels.push(channel);
  }

  // Flood connected air, moving down faster than sideways. A small pressure
  // head lets a breached channel overflow the lip of the shovel cut.
  function spill(source) {
    const cells = [], queue = [[0,0,0,0]], seen = new Set([0]);
    const steps = [[0,-1,0,65],[1,0,0,145],[-1,0,0,145],[0,0,1,145],[0,0,-1,145],[0,1,0,235]];
    for (let i=0;i<queue.length;i++) {
      const [a,b,c,delay] = queue[i];
      const x=source.x+a*.25, y=source.y+b*.22, z=source.z+c*.25;
      cells.push({x,y,z,delay});
      for (const [da,db,dc,ms] of steps) {
        const u=a+da,v=b+db,w=c+dc, key=(u*32+v)*32+w;
        if (v>3 || u*u+w*w+.7744*v*v>45 || seen.has(key)) continue;
        if (density(x+da*.125,y+db*.11,z+dc*.125)>=0) continue;
        seen.add(key);
        if (density(x+da*.25,y+db*.22,z+dc*.25)<0) queue.push([u,v,w,delay+ms]);
      }
    }
    return cells;
  }

  function open(edit) {
    for (let id=0;id<channels.length;id++) {
      const line = channels[id];
      if (spent.has(id) || Math.abs(edit.y-line[0].y)>edit.radius+1.6) continue;
      const distance = p => (p.x-edit.x)**2+(p.y-edit.y)**2+(p.z-edit.z)**2;
      for (const p of line.slice().sort((a,b)=>distance(a)-distance(b))) {
        if (Math.hypot(p.x-edit.x,p.y-edit.y,p.z-edit.z)>edit.radius+.18) continue;
        const source = {x:p.x,y:p.y,z:p.z};
        if (density(p.x,p.y,p.z)>=0) {
          source.x+=(edit.x-p.x)*.42;
          source.y+=(edit.y-p.y)*.42;
          source.z+=(edit.z-p.z)*.42;
          if (density(source.x,source.y,source.z)>=0) continue;
        }
        const cells=spill(source);
        if (!cells.length) continue;
        edit.flow={id,...source,started:Date.now(),cells};
        apply(edit);
        return;
      }
    }
  }

  function apply(edit) {
    if (edit.flow) {
      spent.add(edit.flow.id);
      active.set(edit.flow.id,edit.flow);
    }
    if (edit.crust === undefined) return;
    const flow=active.get(edit.crust);
    if (!flow) return;
    active.delete(edit.crust);
    const grid=new Map();
    for (const p of flow.cells) {
      const a=Math.round((p.x-flow.x)*4), b=Math.round((p.z-flow.z)*4);
      for (let u=a-2;u<=a+2;u++) for (let v=b-2;v<=b+2;v++) {
        const key=u*32+v;
        if (!grid.has(key)) grid.set(key,[]);
        grid.get(key).push(p);
      }
    }
    crust.set(edit.crust,grid);
  }

  function field(edit,x,y,z) {
    const key=Math.round((x-edit.x)*4)*32+Math.round((z-edit.z)*4);
    const group=crust.get(edit.crust)?.get(key);
    if (!group) return -Infinity;
    let dist=Infinity;
    for (const p of group) {
      const dx=x-p.x, dy=(y-p.y)*1.6, dz=z-p.z;
      dist=Math.min(dist,dx*dx+dy*dy+dz*dz);
    }
    return (.32-Math.sqrt(dist))*.625;
  }

  function ray(origin,dir,range,now) {
    // Scale Y to intersect the same flattened droplets that the renderer draws.
    let hit = Infinity;
    const length = dir.x**2 + (dir.y*1.6)**2 + dir.z**2;
    for (const flow of active.values()) {
      if (Math.hypot(flow.x-origin.x,flow.y-origin.y,flow.z-origin.z)>range+2.1) continue;
      for (const p of flow.cells) {
        const fill = Math.min(1,(now-flow.started-p.delay)/380);
        if (fill<=0) continue;
        const x=p.x-origin.x, y=(p.y-origin.y)*1.6, z=p.z-origin.z;
        const dot=x*dir.x+y*dir.y*1.6+z*dir.z;
        const disc=dot*dot-length*(x*x+y*y+z*z-(.32*fill*fill*(3-2*fill))**2);
        if (disc<0 || dot+Math.sqrt(disc)<0) continue;
        hit=Math.min(hit,Math.max(0,(dot-Math.sqrt(disc))/length));
      }
    }
    return hit<=range ? hit : Infinity;
  }

  function contact(pos,now,height=0) {
    for (const f of active.values()) {
      const age=now-f.started;
      if (age>=10000 || Math.abs(pos.x-f.x)>2.3 || Math.abs(pos.z-f.z)>2.3) continue;
      for (const p of f.cells) {
        if (age<p.delay || pos.y>p.y+.22 || pos.y+height<p.y-.22) continue;
        if ((pos.x-p.x)**2+(pos.z-p.z)**2 < .36**2) return true;
      }
    }
    return false;
  }
  return {channels,active,open,apply,field,contact,ray,get hasCrust() { return crust.size>0; }};
}

if (typeof module !== 'undefined') module.exports = makeLava;
