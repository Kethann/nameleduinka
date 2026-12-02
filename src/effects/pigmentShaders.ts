/** Adapted from the owner's Liquid Paint Snap demo for the shared AR reveal. */
const noise = /* glsl */ `
float hash21(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x),mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x),f.y);
}
float fbm(vec2 p){
  float n=0.0,a=0.5;
  for(int i=0;i<4;i++){n+=a*noise(p);p=p*2.04+vec2(1.7,9.2);a*=0.5;}
  return n;
}
`;
export const pigmentVertex = /* glsl */ `
attribute vec3 aOrigin;
attribute vec3 aTravel;
attribute vec3 aPigment;
attribute vec3 aNearby;
attribute vec4 aParams;
uniform float uProgress;
uniform float uKind;
uniform float uPixelRatio;
varying vec2 vUv;
varying vec3 vPigment;
varying vec3 vNearby;
varying vec3 vView;
varying float vSeed;
varying float vForm;
varying float vFlight;
float ease(float x){float t=clamp(x,0.0,1.0);return t*t*(3.0-2.0*t);}
void main(){
  float seed=aParams.x,delay=mod(seed,5.0)*0.012;
  float f=ease((uProgress-delay)/0.34)*(1.0-ease((uProgress-0.57-delay)/(0.41-delay)));
  float time=uProgress*7.0;
  vec3 center=aOrigin+aTravel*f;
  center.xy+=vec2(sin(seed+time*0.75),cos(seed*1.3+time*0.6))*0.035*f;
  center.y-=0.10*f*ease((uProgress-0.2)/0.6);
  vec4 view=modelViewMatrix*vec4(center,1.0);
  float modelScale=length(modelViewMatrix[0].xyz);
  vec2 q=position.xy;
  float angle=seed*2.399+sin(time*0.4+seed)*0.28*f;
  mat2 rotation=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
  q=rotation*(q*vec2(aParams.w,1.0));
  float scale=aParams.y*(0.12+0.88*f);
  if(uKind<0.5){
    // Curved, tilted sheets keep depth when viewed from the side.
    vec3 sheet=vec3(q*scale,(sin(position.x*6.0+time+seed)*0.10+position.y*sin(seed)*0.45)*scale);
    view+=modelViewMatrix*vec4(sheet,0.0);
  }else if(uKind<1.5){view.xy+=q*scale*modelScale;}
  vUv=uv;vPigment=aPigment;vNearby=aNearby;vSeed=seed;vForm=aParams.z;vFlight=f;vView=view.xyz;
  gl_Position=projectionMatrix*view;
  gl_PointSize=clamp(aParams.y*650.0*uPixelRatio*modelScale/max(0.1,-view.z),1.0,3.0*uPixelRatio);
}
`;
const shapes = /* glsl */ `
float disc(vec2 p,float r){return 1.0-smoothstep(r-0.008,r+0.008,length(p));}
float splash(vec2 p,float form,float seed){
  float r=length(p),angle=atan(p.y,p.x),m=0.0;
  if(form<0.5){
    float arms=6.0+floor(fract(seed*1.37)*5.0);
    float radius=0.23+sin(angle*arms+seed)*0.065+cos(angle*(arms+3.0)-seed)*0.035;
    m=1.0-smoothstep(radius-0.012,radius+0.012,r);
    for(int k=0;k<5;k++){
      float n=float(k),a=seed+n*1.27;
      m=max(m,disc(p-vec2(cos(a),sin(a))*(0.32+0.06*sin(n+seed)),0.013+0.012*hash21(vec2(seed,n))));
    }
  }else if(form<1.5){
    vec2 q=p+vec2(0.03,0.0);float a=atan(q.y,q.x);
    float width=0.06*smoothstep(-2.4,0.4,a)*(1.0-smoothstep(1.0,2.5,a));
    m=(1.0-smoothstep(width,width+0.012,abs(length(q)-0.26)))*smoothstep(0.002,0.012,width);
  }else if(form<2.5){
    float tx=clamp((p.x+0.4)/0.58,0.0,1.0),width=0.008+0.105*pow(tx,1.5);
    float tail=(1.0-smoothstep(width,width+0.012,abs(p.y+(noise(p*15.0+seed)-0.5)*0.03)))
      *smoothstep(-0.42,-0.38,p.x)*(1.0-smoothstep(0.14,0.2,p.x));
    m=max(disc((p-vec2(0.17,0))*vec2(0.9,1.2),0.12),tail);
  }else if(form<3.5){
    float radius=0.29+(noise(p*6.5+seed)-0.5)*0.16+(noise(p*13.0-seed)-0.5)*0.07;
    m=1.0-smoothstep(radius-0.012,radius+0.012,r);
    float holes=smoothstep(0.65,0.73,noise(p*12.0+vec2(seed*0.7,-seed*0.4)))*smoothstep(0.05,0.14,r);
    m*=1.0-holes;
  }else{
    for(int k=0;k<9;k++){
      float n=float(k),a=hash21(vec2(seed,n*1.7))*6.28318;
      float d=0.05+0.30*hash21(vec2(seed+3.1,n));
      float radius=k<2?0.058:(k<5?0.034:0.018);
      m=max(m,disc(p-vec2(cos(a),sin(a))*d,radius));
    }
  }
  return clamp(m,0.0,1.0);
}
`;
/** Same silhouette used by the physically lit sheet material. */
export const pigmentSurfaceField = noise + shapes;
export const pigmentSurfaceVertexHeader = /* glsl */ `
attribute vec3 aOrigin;
attribute vec3 aTravel;
attribute vec3 aPigment;
attribute vec3 aNearby;
attribute vec4 aParams;
uniform float uProgress;
varying vec2 vPigmentUv;
varying vec3 vPigment;
varying vec3 vNearby;
varying float vSeed;
varying float vForm;
varying float vFlight;
float ease(float x){float t=clamp(x,0.0,1.0);return t*t*(3.0-2.0*t);}
`;
export const pigmentSurfaceNormal = /* glsl */ `
float seed=aParams.x,delay=mod(seed,5.0)*0.012,time=uProgress*7.0;
float flight=ease((uProgress-delay)/0.34)*(1.0-ease((uProgress-0.57-delay)/(0.41-delay)));
float angle=seed*2.399+sin(time*0.4+seed)*0.28*flight;
float ca=cos(angle),sa=sin(angle);
// Analytic normals of a curved, bulging liquid film: physical lighting follows the shape.
vec3 tx=vec3(ca*aParams.w,sa*aParams.w,cos(position.x*6.0+time+seed)*0.6-1.44*position.x);
vec3 ty=vec3(-sa,ca,sin(seed)*0.45-1.44*position.y);
vec3 objectNormal=normalize(cross(tx,ty));
`;
export const pigmentSurfacePosition = /* glsl */ `
vec3 center=aOrigin+aTravel*flight;
center.xy+=vec2(sin(seed+time*0.75),cos(seed*1.3+time*0.6))*0.035*flight;
center.y-=0.10*flight*ease((uProgress-0.2)/0.6);
vec2 q=mat2(ca,sa,-sa,ca)*(position.xy*vec2(aParams.w,1.0));
float sc=aParams.y*(0.12+0.88*flight);
float bulge=0.18*(1.0-4.0*dot(position.xy,position.xy));
vec3 transformed=center+vec3(q,sin(position.x*6.0+time+seed)*0.10+position.y*sin(seed)*0.45+bulge)*sc;
vPigmentUv=uv;vPigment=aPigment;vNearby=aNearby;vSeed=seed;vForm=aParams.z;vFlight=flight;
`;
export const pigmentSurfaceFragmentHeader = /* glsl */ `
uniform float uProgress;
varying vec2 vPigmentUv;
varying vec3 vPigment;
varying vec3 vNearby;
varying float vSeed;
varying float vForm;
varying float vFlight;
` + pigmentSurfaceField;
export const pigmentSurfaceColour = /* glsl */ `
float pigmentMask=splash(vPigmentUv-0.5,vForm,vSeed);
float visibility=smoothstep(0.0,0.16,vFlight);
diffuseColor.a*=pigmentMask*visibility;
if(diffuseColor.a<0.015)discard;
float marble=noise(vPigmentUv*6.0+vec2(vSeed,uProgress*0.8));
diffuseColor.rgb=mix(vPigment,vNearby,marble*0.35);
`;
export const pigmentFragment = /* glsl */ `
uniform float uProgress;
uniform float uKind;
uniform float uGloss;
varying vec2 vUv;
varying vec3 vPigment;
varying vec3 vNearby;
varying vec3 vView;
varying float vSeed;
varying float vForm;
varying float vFlight;
${noise}
${shapes}
void main(){
  float visibility=smoothstep(0.0,0.16,vFlight);
  if(visibility<0.005)discard;
  vec2 p=vUv-0.5;
  float alpha;vec3 colour;
  if(uKind>1.5){
    float d=length(gl_PointCoord-0.5)*2.0;
    alpha=(1.0-smoothstep(0.2,1.0,d))*visibility*0.55;colour=vPigment;
  }else if(uKind>0.5){
    float time=uProgress*7.0;
    vec2 warp=vec2(fbm(vUv*3.2+vec2(time*0.18,vSeed)),fbm(vUv*3.2+vec2(-time*0.14,vSeed+4.3)));
    float billow=fbm(vUv*3.6+warp*1.45-vec2(0,time*0.12));
    float radial=1.0-smoothstep(0.3,1.0,length(p)*2.0+(billow-0.48)*0.5);
    alpha=smoothstep(0.2,0.8,billow)*radial*visibility*0.23;
    colour=mix(vPigment,vNearby,warp.x*0.4)*(0.9+billow*0.2);
  }else{
    float m=splash(p,vForm,vSeed);alpha=m*visibility;
    float marble=noise(vUv*6.0+vec2(vSeed,uProgress*0.8));
    vec3 base=mix(vPigment,vNearby,marble*0.35);
    vec3 n=normalize(cross(dFdx(vView),dFdy(vView)));
    if(!gl_FrontFacing)n=-n;
    n=normalize(n+vec3(dFdx(m),dFdy(m),0.0)*2.0);
    vec3 light=normalize(vec3(-0.4,0.7,1.0));
    float diffuse=0.72+0.28*abs(dot(n,light));
    float spec=pow(max(0.0,dot(n,normalize(light+normalize(-vView)))),mix(12.0,65.0,uGloss));
    float rim=4.0*m*(1.0-m);
    colour=base*diffuse+vec3(0.9,0.93,1.0)*(spec*0.22+rim*0.18)*uGloss;
  }
  if(alpha<0.005)discard;
  gl_FragColor=vec4(colour,alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
