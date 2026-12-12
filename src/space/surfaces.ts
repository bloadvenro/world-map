import { BufferAttribute, SphereGeometry } from 'three'
import type { BodyId } from './catalog'

// Artistic materials, not spacecraft mosaics. Reuse lunar relief at different
// scales, then add body-specific ice, mineral deposits and large landmarks.
export const surfaces = {
  phobos: [0x998071, 0x524439, 1],
  deimos: [0xba9d86, 0x6a584b, 0],
  io: [0xf5d768, 0xad5430, 2],
  europa: [0xfaf1d9, 0x9a664a, 3],
  ganymede: [0xcac2ae, 0x63574e, 4],
  callisto: [0x97836e, 0x39302c, 5],
  mimas: [0xe1e4ec, 0x898c96, 1],
  enceladus: [0xf6fafa, 0xaacbdf, 3],
  tethys: [0xf4e9db, 0xb7b1ae, 1],
  dione: [0xe7e5da, 0x8f898b, 4],
  rhea: [0xe4ddce, 0x918b85, 0],
  titan: [0xf7bd67, 0xa66431, 6],
  iapetus: [0xf4e7d2, 0x3b2d29, 7],
  miranda: [0xdddcd9, 0x706a6a, 4],
  ariel: [0xe0e6eb, 0x89868a, 3],
  umbriel: [0x958c8b, 0x453e42, 5],
  titania: [0xe0cebd, 0x847b79, 4],
  oberon: [0xac9784, 0x565050, 0],
  proteus: [0x908b80, 0x534b48, 0],
  triton: [0xefe0cc, 0xd19783, 8],
  nereid: [0xb6aba2, 0x75695d, 0],
  pluto: [0xf8e9cd, 0x94563a, 9],
  charon: [0xc3bab1, 0x846554, 10],
  haumea: [0xf9f8f1, 0xbababd, 8],
  makemake: [0xe5b489, 0x9a4d2c, 8],
} satisfies Partial<Record<BodyId, [number, number, number]>>
export type SurfaceId = keyof typeof surfaces
export const illustrated = (id: BodyId): id is SurfaceId => id in surfaces

export function shape(id: BodyId) {
  const irregular =
    id === 'phobos' || id === 'deimos' || id === 'proteus' || id === 'nereid'
  if (!irregular && id !== 'haumea') return
  const geometry = new SphereGeometry(1, 96, 64)
  const p = geometry.attributes.position as BufferAttribute
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i)
    if (irregular) {
      const k =
        1 +
        0.076 * Math.sin(4 * x + 2 * y) * Math.cos(5 * z) +
        0.036 * Math.sin(9 * y - 3 * x) * Math.cos(6 * z + x) +
        0.013 * Math.cos(18 * z + 6 * y) * Math.sin(15 * x)
      p.setXYZ(i, x * k * 1.08, y * k * 0.82, z * k * 0.94)
    } else p.setXYZ(i, x * 1.32, y * 0.66, z * 0.95)
  }
  geometry.computeVertexNormals()
  return geometry
}

export const materialCode = /* glsl */ `
uniform vec3 mineral;
uniform vec3 deposit;
uniform float terrain;
uniform float seed;
float clouds(vec2 p) {
  float v = 0.;
  mat2 m = mat2(1.64,1.23,-1.23,1.64);
  float a = .5;
  for(int i=0;i<6;i++){ v+=noise2(p)*a; p=m*p+7.5; a*=.5; }
  return v;
}
vec3 marble(vec2 uv, vec3 point, float relief){
  vec2 p=vec2(atan(point.z,point.x),asin(clamp(point.y,-1.,1.)));
  vec2 q=p*3.+seed;
  float f=clouds(q);
  float g=clouds(q*3.+f*2.);
  float raw=relief*1.9;
  float blend=smoothstep(.19,.78,f+.22*(g-.5));
  vec3 rock=mix(deposit,mineral,blend);
  float impact=length(point-normalize(vec3(.89,.19,-.34)));
  float surface=.53+.68*raw;
  if(terrain==1.){
    float r=impact+.018*(g-.5);
    surface*=1.-.48*(1.-smoothstep(.30,.39,r))+.54*exp(-abs(r-.38)*52.)+.33*exp(-r*20.);
  }else if(terrain==2.){
    float volcano=clouds(q*4.+g*1.7);
    rock=mix(deposit,mineral,smoothstep(.2,.68,g*.6+f*.4));
    rock=mix(rock,vec3(.91,.83,.65),smoothstep(.55,.79,f));
    rock=mix(rock,vec3(.55,.19,.09),smoothstep(.66,.74,volcano));
    rock=mix(rock,vec3(.11,.07,.04),smoothstep(.73,.78,volcano));
    surface=.83+.29*raw;
  }else if(terrain==3.||terrain==4.){
    float crack=abs(sin(11.*point.x+15.*point.z+g*.75+seed)*sin(20.*point.y+8.*point.z+3.*f));
    float seam=1.-smoothstep(.008,.061,crack);
    rock=mix(terrain==3.?mix(mineral,deposit,.75*f):rock,deposit,seam);
    surface=terrain==3.?.90+.19*raw-.16*seam:surface+.16*seam;
  }else if(terrain==5.){
    surface+=smoothstep(.89,1.45,raw)*.68;
  }else if(terrain==6.){
    rock=mix(deposit,mineral,.65+.22*sin(p.y*5.+f)+.13*g);
    surface=1.;
  }else if(terrain==7.){
    rock=mix(deposit,mineral,smoothstep(-.13,.14,point.z+f-.55));
  }else if(terrain==8.){
    rock=mix(rock,mineral,smoothstep(.55,.98,abs(point.y)+g*.2));
    surface=.81+.32*raw;
  }else if(terrain==9.){
    vec2 h=vec2(point.z+.09,point.y+.15)*2.6;
    float shape=length(vec2(abs(h.x)-.43,h.y-.19+.67*abs(abs(h.x)-.43)));
    float ice=(1.-smoothstep(.60,.77,shape+g*.19))*step(0.,point.x);
    rock=mix(deposit,mineral,clamp(blend*.84+ice+smoothstep(.56,.97,abs(point.y))*.75,0.,1.));
    surface=mix(.68+.48*raw,.92+.10*g,ice);
  }else if(terrain==10.){
    rock=mix(mineral,deposit,smoothstep(.60,.92,point.y+g*.13));
  }
  return rock*surface;
}
`
