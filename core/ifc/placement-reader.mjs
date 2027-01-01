import { Matrix4, Vector3 } from 'three';

// Local IFC placements in the project's length unit. Unsupported grids,
// malformed axes and cyclic placements have no inferred coordinates.
export function placementReader(api, modelId) {
  const cache=new Map();
  const read=ref=>ref?.value ? api.GetLine(modelId,ref.value) : null;
  function axis(ref, fallback) {
    if (!ref) return fallback;
    const ratios=read(ref)?.DirectionRatios;
    if (ratios?.length!==3) throw Error('Expected 3D direction');
    return new Vector3(...ratios.map(n=>Number(n.value))).normalize();
  }
  function frame(ref,depth) {
    if(!ref) return new Matrix4();
    if(depth>64) throw Error('Placement cycle');
    if(cache.has(ref.value))return cache.get(ref.value);
    const placement=read(ref);
    const pos=read(placement?.RelativePlacement);
    const coords=read(pos?.Location)?.Coordinates;
    if(coords?.length!==3) throw Error('No 3D placement');
    const z=axis(pos.Axis,new Vector3(0,0,1));
    const y=z.clone().cross(axis(pos.RefDirection,new Vector3(1,0,0))).normalize();
    if(!y.lengthSq())throw Error('Invalid placement');
    const basis=new Matrix4().makeBasis(y.clone().cross(z),y,z);
    basis.setPosition(...coords.map(n=>Number(n.value)));
    const result=basis.premultiply(frame(placement.PlacementRelTo,depth+1));
    cache.set(ref.value,result);
    return result;
  }
  return ref=>{
    if (!ref) return;
    try{
      const point=frame(ref,0).elements.slice(12,15);
      if(point.every(Number.isFinite))return point;
    }catch{ /* Missing placement must not prevent opening valid geometry. */ }
  };
}
