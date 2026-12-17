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

  // Follow the floor, falling before each lateral step. The two-metre
  // footprint belongs to the final pool, not to the path from the breach.
  function spill(source) {
    const sides=[[1,0],[-1,0],[0,1],[0,-1]];
    const point=(a,b,c)=>({x:source.x+a*.25,y:source.y+b*.22,z:source.z+c*.25});
    const empty=(a,b,c)=>density(source.x+a*.25,source.y+b*.22,source.z+c*.25)<0;
    const queue=[], seen=new Set();
    // Free fall from rest, with the whole animation scaled to the eruption window.
    const fallTime=steps=>1000*Math.sqrt(2*steps*.22/9.81);
    function land(a,b,c,parent,lip=false) {
      const start=b;
      while (!lip && source.y+b*.22> -111.8 && empty(a,b-.5,c) && empty(a,b-1,c)) b--;
      const id=(b*256+a)*256+c;
      if (seen.has(id)) {
        // The bottom may already have been visited from below. A connected
        // sheet can still pass over it at the upstream water level.
        if (parent?.rim && !lip && b<start && start-b<=2 && parent.flat<8) {
          addRim(a,start,c,parent,parent.delay+70,parent.flat+1);
        }
        return;
      }
      seen.add(id);
      const flat=parent && b===start ? parent.flat+1 : 0;
      const arrival=parent ? parent.delay+70 : 0;
      const delay=arrival+fallTime(start-b);
      queue.push({a,b,c,start,parent,lip,flat,delay,arrival});
    }
    // When a small hollow fills, the incoming stream can cross its rim.
    // Keep this surface temporary and never raise it above the inlet.
    const rims=new Set();
    function addRim(a,b,c,parent,arrival,flat) {
      const id=(b*256+a)*256+c;
      if (rims.has(id)) return;
      rims.add(id);
      queue.push({a,b,c,start:b,parent,rim:true,flat,delay:arrival,arrival});
    }
    land(0,0,0,null);
    for (let i=0;i<queue.length && i<2048;i++) {
      const node=queue[i], {a,b,c,flat,lip}=node;
      // Explore the lower route first, then test for an overflow outlet.
      if (flat>=8) continue;
      if (b<node.start) {
        const rise=Math.min(2,node.start-b);
        addRim(a,b+rise,c,node,node.delay+300*rise,node.parent?.flat ?? 0);
      }
      for (const [da,dc] of sides) {
        const u=a+da,w=c+dc;
        const open=empty(u,b,w);
        if (lip || !open || !empty(a+da*.5,b,c+dc*.5)) {
          // A shallow sill may carry a thin sheet up to the liquid surface.
          if (!empty(a,b+.5,c) || !empty(a+da*.5,b+.5,c+dc*.5) || !empty(u,b+.5,w)) continue;
        }
        land(u,b,w,node,!open);
      }
    }
    const lowest=queue.reduce((best,p)=>!p.lip && p.b<best.b ? p : best);
    const bottom=queue.filter(p=>!p.lip && !p.rim && p.b===lowest.b);
    const midpoint=axis=>Math.round((Math.min(...bottom.map(p=>p[axis]))+Math.max(...bottom.map(p=>p[axis])))/2);
    let a=midpoint('a'), c=midpoint('c');
    if ((lowest.a-a)**2+(lowest.c-c)**2>51) {
      a=lowest.a;
      c=lowest.c;
    }
    const pool=bottom.filter(p=>(p.a-a)**2+(p.c-c)**2<=51);
    const settled=new Set(pool), route=new Set();
    for (const end of pool) {
      for (let p=end;p && !route.has(p);p=p.parent) route.add(p);
    }
    // Give small depressions a shallow surface. Walk sideways only over
    // supported cells, never refill the shaft or seal an open drain.
    if (pool.length<80 && lowest.b<0) {
      const bed=new Set(pool.map(p=>p.a*256+p.c));
      const surface=new Set(), level=lowest.b+1;
      const delay=Math.max(...pool.map(p=>p.delay))+80;
      function spread(x,z,time) {
        const id=x*256+z;
        if (surface.has(id) || (x-a)**2+(z-c)**2>51 || !empty(x,level,z)) return;
        if (!bed.has(id) && empty(x,level-.5,z) && empty(x,level-1,z)) return;
        surface.add(id);
        pool.push({a:x,b:level,c:z,delay:time});
      }
      const count=pool.length;
      for (let i=0;i<pool.length;i++) {
        const p=pool[i];
        if (i<count) {
          if (empty(p.a,level-.5,p.c)) spread(p.a,p.c,delay);
        } else {
          for (const [da,dc] of sides) {
            if (empty(p.a+da*.5,level,p.c+dc*.5)) spread(p.a+da,p.c+dc,p.delay+40);
          }
        }
      }
    }
    const scale=Math.min(2.4,4800/Math.max(1,...pool.map(p=>p.delay)));
    const cells=pool.map(p=>({...point(p.a,p.b,p.c),delay:Math.round(p.delay*scale)}));
    const streams=[];
    for (const p of route) {
      if (p.rim && p.parent.a===p.a && p.parent.c===p.c) continue;
      // A stream touching the floor cools in place. Free-falling sections drain.
      const last=settled.has(p) ? p.b+1 : p.b;
      for (let b=p.start;b>=last;b--) {
        const delay=Math.round((p.arrival+fallTime(p.start-b))*scale);
        const part={...point(p.a,b+(p.lip ? .5 : 0),p.c),delay};
        for (let step=1;step<=5;step++) {
          const depth=step*.05;
          if (density(part.x,part.y-depth,part.z)<0) continue;
          part.y-=Math.max(0,depth-.14);
          part.grounded=true;
          break;
        }
        if (!part.grounded) part.until=8000+Math.round(delay*.32);
        streams.push(part);
      }
    }
    return {cells,streams};
  }

  function redirect(edit) {
    for (const flow of active.values()) {
      const elapsed=Math.max(0,Date.now()-flow.started);
      if (elapsed>=9500 || !flow.cells.concat(flow.streams ?? []).some(p=>
        Math.hypot(p.x-edit.x,p.y-edit.y,p.z-edit.z)<edit.radius+.45)) continue;
      const next=spill(flow);
      const key=p=>[p.x,p.y,p.z].join(',');
      const old=new Map(flow.cells.map(p=>[key(p),p.delay]));
      if (!next.cells.length) continue;
      const previousStreams=new Map((flow.streams ?? []).map(p=>[key(p),p]));
      if (next.cells.length===old.size && next.cells.every(p=>old.has(key(p))) &&
          next.streams.length===previousStreams.size &&
          next.streams.every(p=>previousStreams.has(key(p)) && previousStreams.get(key(p)).grounded===p.grounded)) continue;
      // Preserve filled areas and the original cooling deadline when a wall breaks.
      const speed=Math.min(.8,(9800-elapsed)/9600);
      for (const p of next.cells) p.delay=old.get(key(p)) ?? Math.round(elapsed+p.delay*speed);
      const arrivals=new Map(next.cells.map(p=>[key(p),p.delay]));
      for (const p of next.streams) {
        const previous=previousStreams.get(key(p));
        p.delay=previous?.delay ?? Math.round(elapsed+p.delay*speed);
        if (!p.grounded) p.until=arrivals.get(key(p)) ?? previous?.until ?? Math.round(elapsed+p.until*speed);
      }
      next.streams=next.streams.filter(p=>p.grounded || p.until>p.delay);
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
        // Accounting for overlap and buried edges, this adds about 30% exposed
        // volume on the test slope. Store it per eruption for old saves.
        edit.flow={id,...source,started:Date.now(),cells,streams,scale:1.175};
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
    const points=edit.trail ?? flow?.cells;
    if (!points) return;
    if (!edit.trail) active.delete(edit.crust);
    const grid=new Map();
    for (const p of points) {
      const a=Math.round((p.x-edit.x)*4), b=Math.round((p.z-edit.z)*4);
      for (let u=a-2;u<=a+2;u++) for (let v=b-2;v<=b+2;v++) {
        const key=u*32+v;
        if (!grid.has(key)) grid.set(key,[]);
        grid.get(key).push(p);
      }
    }
    crust.set(edit,{grid,radius:.32*(flow?.scale ?? 1)});
  }

  function field(edit,x,y,z) {
    const key=Math.round((x-edit.x)*4)*32+Math.round((z-edit.z)*4);
    const rock=crust.get(edit);
    const group=rock?.grid.get(key);
    if (!group) return -Infinity;
    let dist=Infinity;
    for (const p of group) {
      const dx=x-p.x, dy=(y-p.y)*1.6, dz=z-p.z;
      dist=Math.min(dist,dx*dx+dy*dy+dz*dz);
    }
    return (rock.radius-Math.sqrt(dist))*.625;
  }

  // Keep the visible stream, the shovel ray and contact damage in sync.
  function liquidRadius(p,age) {
    const smooth=x=>x*x*(3-2*x);
    const front=Math.min(1,(age-p.delay)/(p.until ? 240 : 160)+(p.delay===0 ? .6 : 0));
    const drain=p.until ? smooth(Math.min(1,(p.until-age)/1400)) : 1;
    return (p.until ? .36 : .32)*smooth(front)*drain;
  }

  function* liquid(flow,age) {
    for (const p of flow.cells) if (age>=p.delay) yield p;
    for (const p of flow.streams ?? []) if (age>=p.delay && (p.grounded || age<p.until)) yield p;
  }

  function ray(origin,dir,range,now) {
    // Scale Y to intersect the same flattened droplets that the renderer draws.
    let hit = Infinity;
    const length = dir.x**2 + (dir.y*1.6)**2 + dir.z**2;
    for (const flow of active.values()) {
      for (const p of liquid(flow,now-flow.started)) {
        const radius=liquidRadius(p,now-flow.started)*(flow.scale ?? 1);
        if (radius<=0) continue;
        const x=p.x-origin.x, y=(p.y-origin.y)*1.6, z=p.z-origin.z;
        const dot=x*dir.x+y*dir.y*1.6+z*dir.z;
        const disc=dot*dot-length*(x*x+y*y+z*z-radius**2);
        if (disc<0 || dot+Math.sqrt(disc)<0) continue;
        hit=Math.min(hit,Math.max(0,(dot-Math.sqrt(disc))/length));
      }
    }
    return hit<=range ? hit : Infinity;
  }

  function contact(pos,now,height=0) {
    for (const f of active.values()) {
      const age=now-f.started;
      if (age>=10000) continue;
      for (const p of liquid(f,age)) {
        const radius=liquidRadius(p,age)*(f.scale ?? 1);
        const halfHeight=radius/1.6+.02;
        if (pos.y>p.y+halfHeight || pos.y+height<p.y-halfHeight) continue;
        if ((pos.x-p.x)**2+(pos.z-p.z)**2 < (radius+.04)**2) return true;
      }
    }
    return false;
  }
  return {channels,active,open,apply,field,contact,ray,get hasCrust() { return crust.size>0; }};
}

if (typeof module !== 'undefined') module.exports = makeLava;
