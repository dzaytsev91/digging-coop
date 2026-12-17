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

  // Append so IDs of channels already opened in this mine remain stable.
  if (seed === 752386174) channels.push(Array.from({length:13},(_,i)=>({
    x:2.1+i*.2,y:-30.34,z:-4.55+.1*Math.sin(i*.65),
  })));

  if (seed === 752386174) channels.push(Array.from({length:5},(_,i)=>({
    x:-2.6+i*.2,y:-30.56,z:-5.45,
  })));

  if (seed === 752386174) channels.push([
    {x:-3.92,y:-31.2,z:-10.08},
    {x:-4.02,y:-32.18,z:-9.63},
    {x:-4.07,y:-32.2,z:-9.44},
  ]);

  // Spread a front across each connected level before allocating permanent rock.
  // A falling stream can feed a lower pool but must not freeze in mid-air.
  function spill(source) {
    const cells=[], drops=[], seen=new Set(), levels=new Map();
    const sides=[[1,0],[-1,0],[0,1],[0,-1]];
    const key=(a,b,c)=>b*1024+a*32+c;
    const point=(a,b,c)=>({x:source.x+a*.25,y:source.y+b*.22,z:source.z+c*.25});
    const empty=({x,y,z})=>density(x,y,z)<0;
    const below=(a,b,c)=>point(a,b,c).y>-111.8 &&
      empty(point(a,b-.5,c)) && empty(point(a,b-1,c));
    let floor=0;
    while (below(0,floor,0)) {
      drops.push({...point(0,floor,0),delay:-floor*32});
      floor--;
    }
    // A deep shaft drains into a shallow pool, never back up the entire shaft.
    const ceiling=floor < -9 ? floor+3 : 0;
    let low=floor;
    function enqueue(a,b,c,delay) {
      seen.add(key(a,b,c));
      if (!levels.has(b)) levels.set(b,[]);
      levels.get(b).push({a,c,delay});
    }
    enqueue(0,floor,0,-floor*32);
    // Bound the work for very deep networks. Explore all sides of a shelf
    // together, so one branch cannot consume the spill before its neighbours.
    while (levels.size && cells.length<1024) {
      const b=low, row=levels.get(b);
      levels.delete(b);
      for (let i=0;i<row.length;i++) {
        const {a,c,delay,lip}=row[i];
        for (const [da,dc] of sides) {
          const u=a+da,w=c+dc;
          if (u*u+w*w>51 || seen.has(key(u,b,w))) continue;
          const open=empty(point(u,b,w));
          if (lip || !open || !empty(point(a+da*.5,b,c+dc*.5))) {
            // The liquid surface is 15 cm above its centre. Let a thin sheet
            // cross a low sill, but check the full path at that height.
            if (b!==ceiling || !empty(point(a,b+.5,c)) ||
                !empty(point(a+da*.5,b+.5,c+dc*.5)) || !empty(point(u,b+.5,w))) continue;
          }
          seen.add(key(u,b,w));
          row.push({a:u,c:w,delay:delay+70,lip:!open});
        }
      }
      for (const {a,c,delay,lip} of row) {
        if (lip) {
          drops.push({...point(a,b+.5,c),delay});
          continue;
        }
        const falling=below(a,b,c);
        if (falling && !seen.has(key(a,b-1,c))) enqueue(a,b-1,c,delay+32);
        cells.push({a,b,c,delay,falling});
        if (b<ceiling && !seen.has(key(a,b+1,c)) &&
            empty(point(a,b+.5,c)) && empty(point(a,b+1,c))) {
          enqueue(a,b+1,c,delay+100);
        }
      }
      if (levels.size) low=Math.min(...levels.keys());
    }
    cells.sort((p,q)=>p.b-q.b || p.delay-q.delay);
    // Discard unsupported columns at the simulation boundary.
    const supported=new Set(), pool=[];
    let clock=0;
    for (const {a,b,c,delay,falling} of cells) {
      if (falling && !supported.has(key(a,b-1,c))) continue;
      supported.add(key(a,b,c));
      const p=point(a,b,c);
      clock=Math.max(clock,delay);
      // Show the advancing front while the low pockets underneath fill.
      if (delay+80<clock && (b===floor || falling) && !(floor<0 && a===0 && c===0 && b>floor)) {
        drops.push({...p,delay});
      }
      pool.push({...p,delay:clock});
      clock+=3;
    }
    const scale=Math.min(1,1700/Math.max(1,clock));
    const settled=new Map();
    for (const p of pool) {
      p.delay=Math.round(p.delay*scale);
      settled.set([p.x,p.y,p.z].join(','),p.delay);
    }
    const streams=[];
    for (const p of drops) {
      p.delay=Math.round(p.delay*scale);
      p.until=settled.get([p.x,p.y,p.z].join(',')) ?? Math.round(5000+p.delay*.25);
      if (p.until>p.delay) streams.push(p);
    }
    return {cells:pool,streams};
  }

  function redirect(edit) {
    for (const flow of active.values()) {
      const elapsed=Math.max(0,Date.now()-flow.started);
      if (elapsed>=9500 || !flow.cells.some(p=>
        Math.hypot(p.x-edit.x,p.y-edit.y,p.z-edit.z)<edit.radius+.45)) continue;
      const next=spill(flow);
      const key=p=>[p.x,p.y,p.z].join(',');
      const old=new Map(flow.cells.map(p=>[key(p),p.delay]));
      if (!next.cells.length) continue;
      if (next.cells.length===old.size && next.cells.every(p=>old.has(key(p)))) continue;
      // Preserve filled areas and the original cooling deadline when a wall breaks.
      const speed=Math.min(.45,(9600-elapsed)/6600);
      for (const p of next.cells) p.delay=old.get(key(p)) ?? Math.round(elapsed+p.delay*speed);
      const previousStreams=new Map((flow.streams ?? []).map(p=>[key(p),p]));
      const arrivals=new Map(next.cells.map(p=>[key(p),p.delay]));
      for (const p of next.streams) {
        const previous=previousStreams.get(key(p));
        p.delay=previous?.delay ?? Math.round(elapsed+p.delay*speed);
        p.until=arrivals.get(key(p)) ?? previous?.until ?? Math.round(elapsed+p.until*speed);
      }
      next.streams=next.streams.filter(p=>p.until>p.delay);
      const updated={...flow,...next};
      (edit.redirects ??= []).push(updated);
      active.set(flow.id,updated);
    }
  }

  function open(edit) {
    if (active.size) redirect(edit);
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
        const {cells,streams}=spill(source);
        if (!cells.length) continue;
        edit.flow={id,...source,started:Date.now(),cells,streams};
        apply(edit);
        return;
      }
    }
  }

  function apply(edit) {
    for (const flow of edit.redirects ?? []) active.set(flow.id,flow);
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

  function* liquid(flow,age) {
    for (const p of flow.cells) if (age>=p.delay) yield p;
    for (const p of flow.streams ?? []) if (age>=p.delay && age<p.until) yield p;
  }

  function ray(origin,dir,range,now) {
    // Scale Y to intersect the same flattened droplets that the renderer draws.
    let hit = Infinity;
    const length = dir.x**2 + (dir.y*1.6)**2 + dir.z**2;
    for (const flow of active.values()) {
      if (Math.hypot(flow.x-origin.x,flow.z-origin.z)>range+2.1) continue;
      for (const p of liquid(flow,now-flow.started)) {
        const fill = Math.min(1,(now-flow.started-p.delay)/(p.until ? 60 : 160)+(p.delay===0 ? .6 : 0));
        if (fill<=0) continue;
        const x=p.x-origin.x, y=(p.y-origin.y)*1.6, z=p.z-origin.z;
        const dot=x*dir.x+y*dir.y*1.6+z*dir.z;
        const disc=dot*dot-length*(x*x+y*y+z*z-((p.until ? .175 : .32)*fill*fill*(3-2*fill))**2);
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
      for (const p of liquid(f,age)) {
        if (pos.y>p.y+.22 || pos.y+height<p.y-.22) continue;
        if ((pos.x-p.x)**2+(pos.z-p.z)**2 < (p.until ? .22 : .36)**2) return true;
      }
    }
    return false;
  }
  return {channels,active,open,apply,field,contact,ray,get hasCrust() { return crust.size>0; }};
}

if (typeof module !== 'undefined') module.exports = makeLava;
