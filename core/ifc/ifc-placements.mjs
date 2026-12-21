import {
  IFCRATIONALBSPLINECURVEWITHKNOTS, IFCCOMPOSITECURVESEGMENT,
  IFCGRID, IFCGRIDPLACEMENT, IFCLOCALPLACEMENT, IFCLINEARPLACEMENT, IFCPOLYLINE,
  IFCPRODUCT, IFCAXIS2PLACEMENT3D, IFCDIRECTION, IFCCARTESIANPOINT,
  IFCBUILDINGELEMENTPROXY, IFCTRIANGULATEDIRREGULARNETWORK
} from 'web-ifc';

const num = v => Number(v?.value ?? 0);
const values = a => a?.map(num);
const cross = (a,b) => a[0]*b[1] - a[1]*b[0];

function gridFrame(args, read, owners) {
  // Default direction follows the first axis. Only straight, unoffset
  // intersections can be resolved here without constructing offset curves.
  const [location, direction] = args;
  if (direction || args.length !== 2) return;
  const [axes, offsets] = read(location);
  if (axes?.length !== 2 || !offsets?.every(v => num(v) === 0)) return;
  const parent = owners.get(axes[0].value);
  if (parent === undefined || parent !== owners.get(axes[1].value)) return;
  function axis(ref) {
    const [,curve,sense] = read(ref);
    const [ends] = read(curve, IFCPOLYLINE);
    if (ends?.length !== 2) return;
    const [a,b] = ends.map(p => values(read(p,IFCCARTESIANPOINT)[0]));
    if (!a || !b) return;
    const sign = sense?.value === false ? -1 : 1;
    return [a, [(b[0]-a[0])*sign,(b[1]-a[1])*sign]];
  }
  const [a,u] = axis(axes[0]) || [];
  const [b,v] = axis(axes[1]) || [];
  if (!u || !v || !cross(u,v)) return;
  const t = cross([b[0]-a[0],b[1]-a[1]],v)/cross(u,v);
  return {parent, point:[a[0]+t*u[0],a[1]+t*u[1],0], x:[...u,0], z:[0,0,1]};
}

// Early IFC4X3 drafts used a distance and an orientation on an alignment
// curve. Do not reinterpret current IfcAxis2PlacementLinear records.
function stationFrame(args, read, code) {
  if (args.length !== 5 || args[4]) return;
  const [parent,curve,dist,orientation] = args;
  const [horizontal,vertical,cant] = read(curve,code('IFCALIGNMENTCURVE'));
  if (!horizontal || vertical || cant) return;
  const [start,segments] = read(horizontal,code('IFCALIGNMENT2DHORIZONTAL'));
  const [station,lateral,height,longitudinal] = read(dist,code('IFCDISTANCEEXPRESSION'));
  if (!station || num(start) !== 0) return;
  let t = num(station);
  for (const ref of segments || []) {
    const segment = read(ref,code('IFCALIGNMENT2DHORIZONTALSEGMENT'))[3];
    let path = read(segment,code('IFCLINESEGMENT2D'));
    if (!path.length) path = read(segment,code('IFCCIRCULARARCSEGMENT2D'));
    const [origin,angle,length,radius,ccw] = path;
    if (!length || num(length)<=0 || t<0) return;
    if (t > num(length)) { t -= num(length); continue; }
    const p = values(read(origin,IFCCARTESIANPOINT)[0]);
    if (!p) return;
    const a = num(angle), r = num(radius)*(ccw?.value ? 1 : -1);
    const end = r ? a+t/r : a;
    const c = Math.cos(end), s = Math.sin(end);
    const dx = r ? r*(s-Math.sin(a)) : t*c;
    const dy = r ? r*(Math.cos(a)-c) : t*s;
    const point = [p[0]+dx-s*num(lateral)+c*num(longitudinal),
      p[1]+dy+c*num(lateral)+s*num(longitudinal),num(height)];
    const world = ([u,v,w]) => [u*c-v*s,u*s+v*c,w];
    let y = [-s,c,0], z = [0,0,1];
    if (orientation) {
      const dirs = read(orientation,code('IFCORIENTATIONEXPRESSION')).map(ref => values(read(ref,IFCDIRECTION)[0]));
      if (dirs.length !== 2 || dirs.some(d => d?.length !== 3)) return;
      [y,z] = dirs.map(world);
    }
    const x = [y[1]*z[2]-y[2]*z[1],y[2]*z[0]-y[0]*z[2],cross(y,z)];
    return {parent,point,x,z};
  }
}

export function adaptIfcPlacements(api,id,repairs) {
  const code = name => api.GetTypeCodeFromName(name);
  const raw = n => api.GetRawLineData(id,n);
  const read = (ref,type) => {
    const row = ref && raw(ref.value);
    return row && (!type || row.type === type) ? row.arguments : [];
  };
  function each(type,fn,derived=false) {
    const ids = api.GetLineIDsWithType(id,type,derived);
    for(let i=0;i<ids.size();i++) fn(raw(ids.get(i)));
  }
  let next = api.GetMaxExpressID(id)+1;
  const add = (type,args) => {
    const value = next++;
    api.WriteRawLineData(id,{ID:value,type,arguments:args});
    return {type:5,value};
  };
  const vector = (type,coords) => add(type,[coords.map(value => ({type:4,value,internalValue:value}))]);
  // A single clamped quadratic span is a rational Bezier. Sampling its
  // exact weighted position also keeps the ends of a composite profile
  // coincident when the default tessellator under-samples boolean cutters.
  const sampled = new Map();
  if (api.GetLineIDsWithType(id,IFCRATIONALBSPLINECURVEWITHKNOTS,false).size()) {
    each(IFCCOMPOSITECURVESEGMENT,row => {
      const ref = row.arguments[2];
      if (!ref) return;
      const [degree,control,,,,mult,knots,,weights] = read(ref,IFCRATIONALBSPLINECURVEWITHKNOTS);
      if (num(degree)!==2 || control?.length!==3 || weights?.length!==3 ||
          mult?.length!==2 || !mult.every(v=>num(v)===3) || knots?.length!==2) return;
      const coords = control.map(p=>values(read(p,IFCCARTESIANPOINT)[0]));
      const w = values(weights);
      if (coords.some(p=>p?.length!==2 || !p.every(Number.isFinite)) ||
          w.some(v=>!Number.isFinite(v) || v<=0)) return;
      if (!sampled.has(ref.value)) {
        const points = [control[0]];
        for (let i=1;i<96;i++) {
          const t = i/96;
          const a = [(1-t)**2*w[0], 2*t*(1-t)*w[1], t*t*w[2]];
          const sum = a[0]+a[1]+a[2];
          const xy = [0,1].map(j=>a.reduce((s,v,k)=>s+v*coords[k][j],0)/sum);
          points.push(vector(IFCCARTESIANPOINT,xy));
        }
        points.push(control[2]);
        sampled.set(ref.value,add(IFCPOLYLINE,[points]));
      }
      row.arguments[2] = sampled.get(ref.value);
      api.WriteRawLineData(id,row);
    });
  }
  if (sampled.size) repairs.curves = sampled.size;
  const swaps = new Map(), owners = new Map();
  function replace(row,frame) {
    if (!frame || ![...frame.point,...frame.x,...frame.z].every(Number.isFinite)
        || !Math.hypot(...frame.x) || !Math.hypot(...frame.z)) return;
    const pos = add(IFCAXIS2PLACEMENT3D,[vector(IFCCARTESIANPOINT,frame.point),
      vector(IFCDIRECTION,frame.z),vector(IFCDIRECTION,frame.x)]);
    swaps.set(row.ID,add(IFCLOCALPLACEMENT,[frame.parent,pos]));
    repairs.placements++;
  }
  each(IFCGRID,({arguments:a}) => {
    for(const axes of a.slice(7,10)) for(const ref of axes || []) owners.set(ref.value,a[5]);
  });
  each(IFCGRIDPLACEMENT,row => replace(row,gridFrame(row.arguments,read,owners)));
  each(IFCLINEARPLACEMENT,row => replace(row,stationFrame(row.arguments,read,code)));
  if (swaps.size) {
    const swap = index => row => {
      const target = swaps.get(row.arguments[index]?.value);
      if (!target) return;
      row.arguments[index] = target;
      for (const v of row.arguments) if(v?.type===4) v.internalValue = num(v);
      api.WriteRawLineData(id,row);
    };
    each(IFCPRODUCT,swap(5),true);
    each(IFCLOCALPLACEMENT,swap(0));
  }

  // Negative flags are holes/voids, even though the source contains faces.
  each(IFCTRIANGULATEDIRREGULARNETWORK,row => {
    const a = row.arguments, faces = a[3], flags = a[5];
    if (!flags?.length || faces?.length !== flags.length || !flags.some(v=>num(v)<0)) return;
    const visible = (_,i) => num(flags[i])>=0;
    a[3] = faces.filter(visible);
    a[5] = flags.filter(visible);
    api.WriteRawLineData(id,row);
    repairs.hiddenFaces = (repairs.hiddenFaces || 0) + faces.length - a[3].length;
  });
  const aliases = new Map();
  if (/^IFC4X3_RC/i.test(api.GetModelSchema(id))) {
    // IfcSolidStratum is absent from the current schema. Use a temporary
    // product for tessellation only. All links still use the source ID.
    each(code('IFCSOLIDSTRATUM'), row => {
      if (!row.arguments[6]) return;
      const proxy = add(IFCBUILDINGELEMENTPROXY,[...row.arguments.slice(0,8),null]);
      aliases.set(proxy.value,row.ID);
    });
  }
  return aliases;
}
