import { materialCode } from './surfaces'
// All authored textures and shader outputs here are in display (sRGB) space.
const noise = /* glsl */ `
float hash(vec2 p) {
  vec3 a = fract(p.xyx * vec3(.1031, .1030, .0973));
  a += dot(a, a.yzx + 33.33);
  return fract((a.x + a.y) * a.z);
}
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), f.x),
             mix(hash(i + vec2(0,1)), hash(i + 1.), f.x), f.y);
}
`

export const skyVertex = /* glsl */ `
varying vec2 screen;
uniform vec2 size;
void main() {
  screen = position.xy * size;
  gl_Position = vec4(position.xy, .99999, 1.);
}
`

export const skyFragment = /* glsl */ `
varying vec2 screen;
uniform sampler2D sky;
uniform mat3 look;
uniform float time;

uniform sampler2D stars;
void main() {
  vec3 dir = look * normalize(vec3(screen, -2.15));
  vec2 uv = vec2(atan(dir.x,dir.z) * .15915494 + .5, asin(dir.y) * .31830989 + .5);
  vec3 galaxy = texture2D(sky, uv).rgb;
  vec3 color = vec3(.014, .028, .066) + vec3(.013,.021,.034) * (.5 + .5*dir.y);
  color += vec3(.48,.54,.78) * pow(galaxy, vec3(.78));
  vec3 dust=texture2D(stars,uv).rgb;
  color+=dust*(.60+.04*sin(time*1.2+uv.x*443.));
  gl_FragColor = vec4(color,1.);
}
`

export const vertex = /* glsl */ `
varying vec3 n;
varying vec3 local;
varying vec2 coords;
void main() {
  local = position;
  n = normalMatrix * normal;
  coords = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
}
`

export const earthFragment = /* glsl */ `
varying vec3 n;
uniform sampler2D atlas;
uniform vec2 center;
uniform vec4 bounds;
uniform vec3 sun;
uniform float geography;
uniform float visibility;
void main() {
  vec3 N = normalize(n);
  float s = sin(center.y), c = cos(center.y);
  float lon = degrees(center.x + atan(N.x, N.z*c + N.y*s));
  float lat = degrees(asin(clamp(-N.y*c + N.z*s, -1., 1.)));
  // Match the unwrapped region around the current meridian, even over Fiji.
  vec2 uv = vec2(mod(lon - bounds.x + 180.,360.) - 180., bounds.y - lat) / bounds.zw + .5;
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  dx.x -= round(dx.x);
  dy.x -= round(dy.x);
  vec4 land = textureGrad(atlas, uv, dx, dy);
  float day = dot(N, sun);
  float edge = 1. - max(N.z,0.);
  vec3 ocean = mix(vec3(.025,.135,.28), vec3(.045,.45,.69), .5+.5*day);
  ocean += vec3(.055,.12,.16) * pow(edge, 1.25);
  float spec = pow(max(dot(N,normalize(sun+vec3(0.,0.,1.))),0.),32.);
  ocean += vec3(.24,.32,.31)*spec;
  float light = .44 + .27*smoothstep(-.22,.38,day) + .41*max(day,0.);
  light = mix(light,.82 + .14*max(day,0.) + .08*N.z,geography);
  vec3 color = mix(ocean, land.rgb, land.a)*light;
  float distant=smoothstep(.039,.2,length(fwidth(N)));
  color=mix(color,mix(vec3(.14,.55,.95),vec3(.4,.83,.59),land.a)*(.76+.24*day),distant);
  color += pow(edge, 3.) * vec3(.21,.58,1.) * (.7+.3*day);
  gl_FragColor = vec4(color,visibility);
}
`

export const planetFragment = /* glsl */ `
${noise}
${materialCode}
varying vec3 local;
uniform float storm;
uniform float detail;

varying vec3 n;
varying vec2 coords;
uniform sampler2D surface;
uniform sampler2D bands;
uniform vec3 sun;
uniform vec3 axis;
uniform vec3 air;
uniform float relief;
uniform float ringShadow;
uniform float time;
uniform float flow;
uniform float visibility;
void main() {
  vec3 N = normalize(n);
  vec2 uv = coords;
  float lat=coords.y;
  float spot=0.;
  float band=sin(lat*68.+.4*sin(lat*33.));
  uv.x+=flow*band*sin(time*.24+lat*4.);
  if(storm>0. && detail>.01){
    vec2 w=vec2(uv.x*27.,lat*40.);
    float turbulence=noise2(w*2.+vec2(time*.073,0.))-.5;
    uv.y+=detail*storm*.0035*turbulence;
    uv.x+=detail*storm*(.002*turbulence+.003*sin(uv.y*191.+time*.18));
    if(storm>.9){
      // Centre of the Great Red Spot in the bundled cylindrical mosaic.
      vec2 centre=vec2(.367,.385);
      vec2 axes=vec2(.026,.029);
      vec2 vortex=(coords-centre)/axes;
      float r=length(vortex);
      float angle=(1.-smoothstep(.45,1.45,r))*.75*sin(time*.43);
      float c=cos(angle),s=sin(angle);
      spot=(1.-smoothstep(.45,1.03,r))*detail;
      uv=mix(uv,centre+mat2(c,s,-s,c)*vortex*axes,(1.-smoothstep(1.,1.81,r))*detail);
    }
  }
  vec3 albedo = texture2D(surface,uv).rgb;
  albedo*=mix(vec3(1.),vec3(1.14,.68,.57),spot);
  if(terrain>=0.){
    float rock=texture2D(surface,uv+vec2(seed,0.)).r;
    albedo=detail>.01 ? marble(uv,normalize(local),rock): mix(mineral,deposit,.34)*(.65+rock*.67);
  }
  float day = dot(sun,N);
  float bumps = 0.;
  if (relief > 0.) {
    // Use luminance gradients for small-scale surface relief.
    float h = dot(albedo,vec3(.3,.55,.15));
    bumps = clamp(dot(vec2(dFdx(h),dFdy(h)),sun.xy)*relief, -.21, .21);
  }
  float shade = .27 + .14*smoothstep(-.2,.24,day) + .74*sqrt(max(day,0.));
  shade=mix(max(shade,.74+.14*day),shade,smoothstep(0.,.7,detail));
  if (ringShadow > 0.) {
    float side = dot(sun,axis);
    float dist = -dot(N,axis) / (abs(side) < .001 ? .001 : side);
    float radial = (length(N+dist*sun)-1.2)/1.12;
    if(dist > 0. && radial > 0. && radial < 1.) {
      shade *= 1. - .58 * texture2D(bands,vec2(radial,.5)).a;
    }
  }
  vec3 color = albedo * shade * (1. + bumps);
  // Preserve contrast against the stars when a body spans just a few pixels.
  color += (1. - smoothstep(.0,.09,detail)) * (.12 + .19 * albedo);
  color += air * pow(1.-max(0.,N.z),3.5) * (.12 + .7*smoothstep(-.4,.45,day));
  gl_FragColor = vec4(color,visibility);
}
`

export const sunFragment = /* glsl */ `
${noise}
varying vec2 coords;
varying vec3 n;
uniform sampler2D surface;
uniform float time;
uniform float visibility;
void main() {
  vec2 p = coords*vec2(2.,1.);
  vec2 flow = vec2(noise2(p*32.+time*.06),noise2(p*44.-time*.074))-.5;
  vec3 base = texture2D(surface,coords+.004*flow).rgb;
  float granules = noise2(p*610.+flow*6.+time*.22);
  float currents=noise2(p*13.+time*.095+flow*.56);
  float activity = noise2(p*76.+flow*2.)*.48 + granules*.32 + currents*.2;
  float heat = smoothstep(.07,.92,base.g + .14*(activity-.5));
  vec3 color = mix(vec3(.83,.28,.04),vec3(1.24,.74,.21),heat);
  color += vec3(.04,.24,.42)*heat*heat + .15*(granules-.5);
  color*=.89+.19*currents+.085*sin(time*.91+currents*10.+p.y*33.)*heat;
  // Small paired, cooler sunspots with a softer penumbra.
  vec2 spot = (p - vec2(.93,.59)) + .009*flow;
  float distanceToSpot = min(length(spot),length(spot + vec2(.034,.009))*1.5);
  color *= .32 + .42*smoothstep(.003,.007,distanceToSpot)
    + .26*smoothstep(.009,.017,distanceToSpot);
  float rim = pow(1.-max(normalize(n).z,0.), 2.2);
  color *= 1. - .26*rim;
  gl_FragColor = vec4(color,visibility);
}
`

export const haloFragment = /* glsl */ `
${noise}
varying vec3 local;
uniform vec3 tint;
uniform float size;
uniform vec3 sun;
uniform float time;
uniform bool corona;
uniform float compact;
uniform float visibility;
void main() {
  vec2 p = local.xy * size;
  float d = length(p) - 1.;
  if (d < -.004 || d > size - 1.) discard;
  vec2 dir = normalize(p);
  float opacity = (exp(-d*58.)*.67 + exp(-d*16.)*.25) * (.64+.36*dot(dir,sun.xy));
  if (corona) {
    float f = noise2(dir*15.+time*.14);
    float plume = noise2(dir*82.+d*12.-time*.32);
    float arc = abs(d-.13*pow(f,3.)*plume);
    opacity = .55*exp(-d*3.9) + .34*exp(-d*1.4)
      + plume*exp(-d*(8.+(1.-f)*24.)) + .76*exp(-arc*110.);
    float theta=atan(dir.y,dir.x);
    float field=sin(theta*6.+.36*sin(time*.24)+plume*.21);
    float loop=abs(length(vec2(field*.23,d*1.16))-(.09+.096*f));
    opacity+=exp(-loop*106.)*smoothstep(.33,.8,f)*(.39+.41*plume);
    opacity*=mix(1.,1.-smoothstep(.03,.20,d),compact);
  }
  gl_FragColor = vec4(tint,visibility*opacity*(1.-smoothstep((size-1.)*.65,size-1.,d)));
}
`

export const ringFragment = /* glsl */ `
varying vec3 local;
uniform sampler2D bands;
uniform vec3 sunLocal;
uniform bool faint;
uniform float visibility;
void main() {
  float t = (length(local)-1.2)/1.12;
  float b = dot(local,sunLocal);
  float shadow = b<0. ? smoothstep(.94,1.03,length(local-b*sunLocal)) : 1.;
  vec4 ring = texture2D(bands,vec2(t,.5));
  ring.rgb = (ring.rgb*1.26+vec3(.22,.19,.14)) * (.19+.81*shadow);
  if (faint) {
    ring = vec4(.72,.88,1.,.48*shadow*(1.-smoothstep(.002,.01,
      min(abs(t-.41),min(abs(t-.58),abs(t-.615))))));
  }
  gl_FragColor = vec4(ring.rgb,ring.a*visibility);
}
`
