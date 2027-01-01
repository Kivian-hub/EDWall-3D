import {Box3, Matrix4, Ray, Triangle, Vector3} from 'three';

// All comparisons use the same indexed triangles and transforms as the
// viewer. Boxes only reject separated parts. Contact alone is insufficient.
const epsilon=1e-6;
function solid(part,mesh) {
  const transform=new Matrix4().fromArray(part.matrix);
  const points=new Map(), bounds=new Box3(), faces=[];
  function point(index) {
    if (!points.has(index)) {
      const p=new Vector3().fromArray(mesh.verts,6*index).applyMatrix4(transform);
      bounds.expandByPoint(p);
      points.set(index,p);
    }
    return points.get(index);
  }
  for(let i=0;i<mesh.inds.length;i+=3){
    const tri=new Triangle(point(mesh.inds[i]),point(mesh.inds[i+1]),point(mesh.inds[i+2]));
    if(tri.getArea()>1e-14) faces.push(tri);
  }
  return {bounds,faces};
}

function inside(p,body) {
  if(!body.bounds.containsPoint(p)) return false;
  const ray=new Ray(p,new Vector3(.75931,.482737,.21743).normalize()), hits=[];
  const q=new Vector3();
  for(const {a,b,c} of body.faces){
    if(ray.intersectTriangle(a,b,c,false,q)){
      const d=p.distanceTo(q);
      if(d<epsilon)return false;
      if(!hits.some(distance=>Math.abs(distance-d)<epsilon))hits.push(d);
    }
  }
  return hits.length%2===1;
}
function crosses(a,b,t) {
  const direction=new Vector3().subVectors(b,a);
  const length=direction.length();
  const ray=new Ray(a,direction.normalize()),hit=new Vector3();
  if(!ray.intersectTriangle(t.a,t.b,t.c,false,hit))return false;
  const d=a.distanceTo(hit);
  if(d<=epsilon||d>=length-epsilon)return false;
  const weights=t.getBarycoord(hit,new Vector3());
  return !!weights && Math.min(...weights.toArray())>1e-8;
}
function penetrates(a,b) {
  const overlap=a.bounds.clone().intersect(b.bounds);
  if(overlap.isEmpty() || overlap.getSize(new Vector3()).toArray().some(x=>x<=epsilon))return false;
  if([overlap.getCenter(new Vector3()),...a.faces.map(t=>t.a),...b.faces.map(t=>t.a)].some(p=>
    overlap.containsPoint(p) && inside(p,a) && inside(p,b)))return true;
  for(const tri of a.faces){
    if(!overlap.intersectsTriangle(tri))continue;
    const box=new Box3().setFromPoints([tri.a,tri.b,tri.c]);
    for(const other of b.faces){
      if(!box.intersectsTriangle(other))continue;
      if(crosses(tri.a,tri.b,other)||crosses(tri.b,tri.c,other)||crosses(tri.c,tri.a,other)||
         crosses(other.a,other.b,tri)||crosses(other.b,other.c,tri)||crosses(other.c,other.a,tri))return true;
    }
  }
  return false;
}
export function inspectPairs(model,pairs) {
  const parts=new Map(pairs.flatMap(r=>r.ids).map(id=>[id,[]]));
  for(const part of model.parts){
    const list=parts.get(model.elements[part.elemIdx][0]);
    const mesh=model.geometries[part.gIdx];
    if(list && mesh.triangles && !mesh.mode)list.push(solid(part,mesh));
  }
  return pairs.map(({id,ids})=>{
    const [left,right]=ids.map(key=>parts.get(key));
    if(ids.length!==2 || ids[0]===ids[1] || !left.length || !right.length)return {id,ids,status:'unresolved'};
    const clash=left.some(a=>right.some(b=>penetrates(a,b)));
    return {id,ids,status:clash?'intersection':'clear',parts:[left.length,right.length]};
  });
}
