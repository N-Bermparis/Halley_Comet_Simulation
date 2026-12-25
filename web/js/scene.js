/* The 3D picture, drawn with three.js.
 *
 * One continuous zoom covers everything from the 15 km nucleus to the 35 au orbit. Graphics cards
 * only have about seven digits, so the scene is rebuilt around the camera every frame: positions are
 * kept in double precision, the thing we look at sits at the origin, and one unit is the camera's
 * distance from it.
 */
(function () {
  'use strict';
  const T = THREE, E = window.EPH, DEG = E.DEG, AU = E.AU_KM;
  const FOV = 40, SCALE = { dustDays: 75, ages: 30, betas: 12 };

  const BODIES = { // radius in km, colour, size as a dot, size as a dot in Earth's sky
    Sun: [695700, '#fff1d6', 5, 9], Mercury: [2440, '#b9aca0', 2.2, 2], Venus: [6052, '#f2dfb8', 2.8, 4.2], Earth: [6371, '#8fb4ff', 3, 0],
    Mars: [3390, '#e08a5f', 2.5, 2.4], Jupiter: [69911, '#e6c9a6', 4.2, 3.6], Saturn: [58232, '#ead7a4', 3.8, 2.6], Uranus: [25362, '#b5e3e6', 3.2, 1.2], Neptune: [24622, '#7f9dff', 3.2, .9],
  };

  let renderer, camera, scene, haze, hazeTarget, target, post, canvas, W = 1, H = 1, ratio = 1, panel = { right: 0, bottom: 0, top: 0 };
  const parts = {}, planets = {}, screen = {};
  const view = { mode: 'comet', focus: 'Halley', dist: 6e-7, yaw: 0, pitch: 0, az: 180, alt: 20, fov: 62, flight: null };

  // ================================================================ shaders
  const NOISE = `
    float hash(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
    float noise(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
      return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
                 mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}
    float fbm(vec3 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*noise(p);p=p*2.03+7.1;a*=.5;}return s;}`;
  const FULLSCREEN = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,1.,1.);}';
  const add = o => Object.assign({ transparent: true, depthWrite: false, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor, blendEquation: T.AddEquation }, o);
  const mat = o => new T.ShaderMaterial(o);

  // ================================================================ sky
  function makeStars() {
    const raw = atob(window.SKY.stars), bytes = Uint8Array.from(raw, c => c.charCodeAt(0)), data = new DataView(bytes.buffer), n = window.SKY.count;
    const pos = new Float32Array(3 * n), col = new Float32Array(3 * n), mag = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const o = i * 6, d = E.fromRadec(data.getUint16(o, true) / 65535 * 360, data.getInt16(o + 2, true) / 32767 * 90);
      pos.set(d, 3 * i); mag[i] = data.getUint8(o + 4) / 28 - 1.6;
      const bv = data.getUint8(o + 5) / 100 - .4, temp = 4600 * (1 / (.92 * bv + 1.7) + 1 / (.92 * bv + .62)); // Ballesteros' formula
      const k = Math.min(Math.max((temp - 3000) / 9000, 0), 1);
      col.set([1.15 - .45 * k, .82 + .06 * k, .55 + .65 * Math.sqrt(k)], 3 * i);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(pos, 3));
    g.setAttribute('tint', new T.BufferAttribute(col, 3));
    g.setAttribute('mag', new T.BufferAttribute(mag, 1));
    const m = mat(add({
      depthTest: false, uniforms: { px: { value: 1 }, gain: { value: 1 } },
      vertexShader: `attribute vec3 tint;attribute float mag;uniform float px,gain;varying vec3 c;varying float s;
        void main(){vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);gl_Position=p.xyww;
          float flux=pow(10.,-.4*(mag-3.2));s=clamp(1.5+1.5*pow(flux,.34),1.6,9.);gl_PointSize=s*px;c=tint*gain*min(flux*1.5,6.)/(s*s)*5.;}`,
      fragmentShader: `varying vec3 c;varying float s;void main(){vec2 q=gl_PointCoord*2.-1.;float r=dot(q,q);if(r>1.)discard;gl_FragColor=vec4(c*exp(-r*3.2)*(1.-r),0.);}`,
    }));
    const stars = new T.Points(g, m); stars.frustumCulled = false; stars.renderOrder = -9;
    return stars;
  }

  function makeConstellations() {
    const v = [];
    for (const lines of window.SKY.lines) for (const line of lines) for (let i = 0; i + 3 < line.length; i += 2) v.push(...E.fromRadec(line[i], line[i + 1]), ...E.fromRadec(line[i + 2], line[i + 3]));
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(v, 3));
    const m = mat(add({ depthTest: false, uniforms: { gain: { value: 1 } },
      vertexShader: 'void main(){gl_Position=(projectionMatrix*vec4(mat3(viewMatrix)*position,1.)).xyww;}',
      fragmentShader: 'uniform float gain;void main(){gl_FragColor=vec4(vec3(.10,.13,.30)*gain,0.);}' }));
    const o = new T.LineSegments(g, m); o.frustumCulled = false; o.renderOrder = -8;
    return o;
  }

  // Milky Way, and in the view from Earth also the air above the horizon.
  function makeBackdrop(texture) {
    const m = mat({
      depthTest: false, depthWrite: false,
      uniforms: { way: { value: texture }, rays: { value: new T.Matrix4() }, eq: { value: new T.Vector2(Math.cos(84381.448 / 3600 * DEG), Math.sin(84381.448 / 3600 * DEG)) },
        air: { value: 0 }, up: { value: new T.Vector3() }, sun: { value: new T.Vector3() }, sunAlt: { value: -90 }, stars: { value: 1 }, off: { value: new T.Vector2() } },
      vertexShader: FULLSCREEN,
      fragmentShader: `varying vec2 vUv;uniform sampler2D way;uniform mat4 rays;uniform vec2 eq;uniform float air,sunAlt,stars;uniform vec3 up,sun;
        void main(){vec4 q=rays*vec4(vUv*2.-1.,-1.,1.);vec3 d=normalize(q.xyz/q.w);
          vec3 e=vec3(d.x,eq.x*d.y-eq.y*d.z,eq.y*d.y+eq.x*d.z);
          vec2 uv=vec2(atan(e.y,e.x)/6.2831853+.5,asin(clamp(e.z,-1.,1.))/3.1415927+.5);
          float m=texture2D(way,uv).r;
          vec3 c=vec3(.0011,.0009,.0022)+(vec3(.075,.062,.092)*m+vec3(.06,.04,.03)*m*m)*stars;
          if(air>.5){float h=max(dot(d,up),0.),low=exp(-h*5.),side=.5+.5*dot(normalize(d-up*dot(d,up)+1e-5),normalize(sun-up*dot(sun,up)+1e-5));
            float twi=pow(smoothstep(-17.,-2.,sunAlt),1.5),day=smoothstep(-7.,7.,sunAlt);
            vec3 night=mix(vec3(.002,.003,.007),vec3(.012,.012,.020),low);
            vec3 dusk=mix(vec3(.018,.035,.12),mix(vec3(.10,.09,.20),vec3(.95,.38,.13),pow(side,3.)),low);
            vec3 noon=mix(vec3(.13,.30,.80),vec3(.62,.78,1.),low)+vec3(1.,.9,.7)*pow(max(dot(d,sun),0.),40.)*.6;
            c=c*(1.-.75*low)+night+dusk*twi*(1.-day)+noon*day;}
          gl_FragColor=vec4(c,1.);}`,
    });
    const o = new T.Mesh(new T.PlaneGeometry(2, 2), m); o.frustumCulled = false; o.renderOrder = -10;
    return o;
  }

  function makeGround() {
    const m = mat({
      transparent: true, depthTest: false, depthWrite: false,
      uniforms: { rays: { value: new T.Matrix4() }, up: { value: new T.Vector3() }, north: { value: new T.Vector3() }, east: { value: new T.Vector3() }, light: { value: 0 }, blur: { value: .001 } },
      vertexShader: FULLSCREEN,
      fragmentShader: `varying vec2 vUv;uniform mat4 rays;uniform vec3 up,north,east;uniform float light,blur;
        float ridge(float a,float k,float s){return sin(a*3.*k+s)*.5+sin(a*7.*k+s*2.3)*.3+sin(a*17.*k+s*.7)*.14+sin(a*41.*k+s)*.06;}
        void main(){vec4 q=rays*vec4(vUv*2.-1.,-1.,1.);vec3 d=normalize(q.xyz/q.w);
          float h=asin(clamp(dot(d,up),-1.,1.)),a=atan(dot(d,east),dot(d,north));
          float far=.026+.020*ridge(a,1.,1.7),near=.004+.014*ridge(a,2.,4.1);
          float cover=smoothstep(far+blur,far-blur,h);if(cover<.002)discard;
          vec3 c=mix(vec3(.010,.010,.020)+vec3(.16,.22,.30)*light,vec3(.003,.003,.006)+vec3(.05,.085,.05)*light,smoothstep(near+blur,near-blur,h));
          gl_FragColor=vec4(c,cover);}`,
    });
    const o = new T.Mesh(new T.PlaneGeometry(2, 2), m); o.frustumCulled = false; o.renderOrder = 50;
    return o;
  }

  // ================================================================ lines with a real width
  function makeLine(count, color, width) {
    const data = new Float32Array((count + 1) * 4), buffer = new T.InstancedInterleavedBuffer(data, 4, 1);
    buffer.setUsage(T.DynamicDrawUsage);
    const g = new T.InstancedBufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('a', new T.InterleavedBufferAttribute(buffer, 4, 0)); g.setAttribute('b', new T.InterleavedBufferAttribute(buffer, 4, 4));
    const m = mat(add({ side: T.DoubleSide, uniforms: { color: { value: new T.Color(color) }, size: { value: new T.Vector2(1, 1) }, width: { value: width }, gain: { value: 1 } },
      vertexShader: `attribute vec4 a,b;uniform vec2 size;uniform float width;varying float f,side;
        void main(){vec4 p=viewMatrix*vec4(a.xyz,1.),q=viewMatrix*vec4(b.xyz,1.);float n=-.002;
          if(p.z>n&&q.z>n){gl_Position=vec4(2.,2.,2.,1.);return;}
          if(p.z>n)p=mix(q,p,(n-q.z)/(p.z-q.z));if(q.z>n)q=mix(p,q,(n-p.z)/(q.z-p.z));
          vec4 P=projectionMatrix*p,Q=projectionMatrix*q;vec2 dir=(Q.xy/Q.w-P.xy/P.w)*size;dir=length(dir)>1e-6?normalize(dir):vec2(1.,0.);
          vec4 o=position.x<.5?P:Q;f=position.x<.5?a.w:b.w;side=position.y;
          o.xy+=vec2(-dir.y,dir.x)*position.y*(width+1.)/size*o.w;gl_Position=o;}`,
      fragmentShader: `uniform vec3 color;uniform float gain,width;varying float f,side;void main(){float e=(1.-abs(side))*(width+1.);gl_FragColor=vec4(color*gain*f*clamp(e,0.,1.),0.);}` }));
    const o = new T.Mesh(g, m); o.frustumCulled = false; o.renderOrder = 2; g.instanceCount = 0;
    o.userData = { data, buffer };
    return o;
  }
  // points: [x,y,z] in au; origin and unit describe the floating frame; alpha(i) is the brightness.
  function drawLine(line, points, origin, unit, alpha) {
    const { data, buffer } = line.userData;
    for (let i = 0, o = 0; i < points.length; i++) {
      const p = points[i];
      data[o++] = (p[0] - origin[0]) / unit; data[o++] = (p[1] - origin[1]) / unit; data[o++] = (p[2] - origin[2]) / unit; data[o++] = alpha(i);
    }
    buffer.needsUpdate = true; line.geometry.instanceCount = Math.max(points.length - 1, 0);
    line.material.uniforms.size.value.set(W * ratio, H * ratio);
  }

  // ================================================================ Sun and planets
  function glow(fragment, uniforms) {
    const m = mat(add({ depthTest: false, uniforms: Object.assign({ size: { value: .1 }, aspect: { value: 1 }, gain: { value: 1 } }, uniforms),
      vertexShader: `uniform float size,aspect;varying vec2 q;void main(){q=position.xy;vec4 c=projectionMatrix*modelViewMatrix*vec4(0.,0.,0.,1.);
        if(c.w<=0.){gl_Position=vec4(2.,2.,2.,1.);return;}c.xy+=position.xy*size*vec2(1./aspect,1.)*c.w;c.z=0.;gl_Position=c;}`,
      fragmentShader: 'varying vec2 q;uniform float gain;' + fragment }));
    const o = new T.Mesh(new T.PlaneGeometry(2, 2), m); o.frustumCulled = false; o.renderOrder = 3;
    return o;
  }

  function planetTexture(name) {
    const c = document.createElement('canvas'), w = c.width = 512, h = c.height = 256, x = c.getContext('2d'), img = x.createImageData(w, h);
    const rnd = (a, b, s) => { const q = Math.sin(a * 127.1 + b * 311.7 + s * 74.7) * 43758.5453; return q - Math.floor(q); };
    const n2 = (u, v, k, s) => { // tileable value noise
      const X = u * k, Y = v * k / 2, i = Math.floor(X), j = Math.floor(Y), f = X - i, g = Y - j, F = f * f * (3 - 2 * f), G = g * g * (3 - 2 * g), m = i % k, o = (i + 1) % k;
      return (rnd(m, j, s) * (1 - F) + rnd(o, j, s) * F) * (1 - G) + (rnd(m, j + 1, s) * (1 - F) + rnd(o, j + 1, s) * F) * G;
    };
    const fb = (u, v, k, s) => n2(u, v, k, s) * .5 + n2(u, v, k * 2, s + 1) * .27 + n2(u, v, k * 4, s + 2) * .15 + n2(u, v, k * 8, s + 3) * .08;
    const look = {
      Mercury: (u, v) => { const k = .45 + .7 * fb(u, v, 16, 3); return [150 * k, 138 * k, 128 * k]; },
      Venus: (u, v) => { const k = .82 + .3 * fb(u, v + .06 * Math.sin(u * 6.28), 6, 5); return [232 * k, 208 * k, 160 * k]; },
      Mars: (u, v) => { const d = fb(u, v, 8, 8), ice = Math.abs(v - .5) > .455 + .03 * d ? 1 : 0, k = d > .52 ? .62 : 1; return ice ? [235, 228, 222] : [205 * k + 20 * d, 112 * k + 25 * d, 68 * k + 20 * d]; },
      Jupiter: (u, v) => { const b = Math.sin((v + .012 * (fb(u, v, 16, 2) - .5)) * 62) * .5 + .5, s = Math.hypot((u - .3) * 9, (v - .62) * 22), k = .84 + .22 * fb(u, v, 16, 9); return s < 1 ? [205 * k, 112 * k, 78 * k] : [(196 + 42 * b) * k, (160 + 62 * b) * k, (122 + 82 * b) * k]; },
      Saturn: (u, v) => { const b = Math.sin(v * 48) * .5 + .5, k = .94 + .06 * fb(u, v, 8, 4); return [(218 + 18 * b) * k, (194 + 22 * b) * k, (142 + 28 * b) * k]; },
      Uranus: (u, v) => [165 + 15 * v, 214 + 12 * v, 222], Neptune: (u, v) => { const k = .86 + .2 * fb(u, v, 6, 7); return [82 * k, 118 * k, 226 * k]; },
      Earth: () => [70, 105, 165],
    }[name];
    for (let j = 0, o = 0; j < h; j++) for (let i = 0; i < w; i++) { const q = look(i / w, j / h); img.data[o++] = q[0]; img.data[o++] = q[1]; img.data[o++] = q[2]; img.data[o++] = 255; }
    x.putImageData(img, 0, 0);
    const t = new T.CanvasTexture(c); t.wrapS = T.RepeatWrapping; t.anisotropy = 4;
    return t;
  }

  function makePlanet(name) {
    const m = mat({ uniforms: { map: { value: planetTexture(name) }, light: { value: new T.Vector3() }, tint: { value: new T.Color(BODIES[name][1]) }, dot: { value: 1 }, air: { value: name === 'Earth' ? 1 : 0 } },
      vertexShader: 'varying vec2 u;varying vec3 n,v;void main(){u=uv;n=normalize(mat3(modelMatrix)*normal);vec4 w=modelMatrix*vec4(position,1.);v=normalize(cameraPosition-w.xyz);gl_Position=projectionMatrix*viewMatrix*w;}',
      fragmentShader: `uniform sampler2D map;uniform vec3 light,tint;uniform float dot,air;varying vec2 u;varying vec3 n,v;
        void main(){vec3 N=normalize(n),c=texture2D(map,u).rgb;c*=c;float l=max(dot_(N,light),0.);
          vec3 o=c*(l*1.9+.004);float rim=pow(1.-max(dot_(N,v),0.),3.);o+=air*vec3(.18,.42,1.)*rim*(l*1.4+.02);
          gl_FragColor=vec4(mix(o,tint*tint*1.35,dot),1.);}`.replace(/dot_\(/g, 'dotp(').replace('varying vec2 u;', 'float dotp(vec3 a,vec3 b){return a.x*b.x+a.y*b.y+a.z*b.z;}varying vec2 u;') });
    const o = new T.Mesh(new T.SphereGeometry(1, 64, 40), m); o.matrixAutoUpdate = false; o.frustumCulled = false; o.renderOrder = 4;
    return o;
  }

  function makeRings() {
    const m = mat(add({ side: T.DoubleSide, uniforms: { light: { value: 1 } }, blending: T.NormalBlending,
      vertexShader: 'varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec3 p;void main(){float r=length(p.xy),a=smoothstep(1.24,1.5,r)*.35+smoothstep(1.52,1.56,r)*.5;a*=1.-smoothstep(2.25,2.28,r);a*=1.-.85*smoothstep(1.94,1.96,r)*(1.-smoothstep(2.02,2.04,r));
        a*=.8+.2*sin(r*90.)*sin(r*37.);gl_FragColor=vec4(vec3(.72,.62,.46)*.8,a);}` }));
    const o = new T.Mesh(new T.RingGeometry(1.2, 2.3, 128, 1), m); o.frustumCulled = false; o.renderOrder = 5;
    return o;
  }

  // ================================================================ the nucleus
  // An invented surface on the measured body: about 15 by 8 by 8 km, pinched in the middle.
  function makeNucleus() {
    const rnd = (() => { let s = 1986; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
    const h3 = (x, y, z) => { const q = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return q - Math.floor(q); };
    const noise = (x, y, z) => {
      const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), s = t => t * t * (3 - 2 * t), f = s(x - i), g = s(y - j), h = s(z - k), m = (a, b, t) => a + (b - a) * t;
      return m(m(m(h3(i, j, k), h3(i + 1, j, k), f), m(h3(i, j + 1, k), h3(i + 1, j + 1, k), f), g), m(m(h3(i, j, k + 1), h3(i + 1, j, k + 1), f), m(h3(i, j + 1, k + 1), h3(i + 1, j + 1, k + 1), f), g), h);
    };
    const fbm = (x, y, z, n) => { let a = .5, s = 0; for (let i = 0; i < n; i++) { s += a * (noise(x, y, z) - .5); x = x * 2.1 + 3.3; y = y * 2.1 + 1.7; z = z * 2.1 + 9.2; a *= .5; } return s; };
    const craters = Array.from({ length: 46 }, () => {
      const u = 2 * rnd() - 1, a = rnd() * 6.283, s = Math.sqrt(1 - u * u);
      return { d: [u, s * Math.cos(a), s * Math.sin(a)], r: .07 + .24 * rnd() ** 3, k: .5 + .5 * rnd() };
    });
    const nu = 300, nv = 180, g = new T.SphereGeometry(1, nu, nv), pos = g.attributes.position;
    const shape = d => {
      const [x, y, z] = d, pinch = 1 - .27 * Math.exp(-(((x + .12) / .3) ** 2)) + .13 * x;
      let r = 1 + .34 * fbm(x * 1.5 + 5, y * 1.5, z * 1.5, 3) + .11 * fbm(x * 6, y * 6 + 2, z * 6, 4);
      for (const c of craters) {
        const q = Math.acos(Math.min(1, x * c.d[0] + y * c.d[1] + z * c.d[2])) / c.r;
        if (q < 1.5) r += c.k * c.r * (q < 1 ? .30 * (q * q - 1) + .05 : .05 * (1.5 - q) * 2);
      }
      return [7.7 * x * r, 4.1 * y * r * pinch, 3.9 * z * r * pinch];
    };
    for (let i = 0; i < pos.count; i++) pos.setXYZ(i, ...shape([pos.getY(i), pos.getZ(i), pos.getX(i)]));
    g.computeVertexNormals();
    const nor = g.attributes.normal; // close the seam of the sphere
    for (let j = 0; j <= nv; j++) {
      const a = j * (nu + 1), b = a + nu, s = E.unit([0, 1, 2].map(k => nor.array[3 * a + k] + nor.array[3 * b + k]));
      nor.setXYZ(a, ...s); nor.setXYZ(b, ...s);
    }
    const m = mat({ uniforms: { light: { value: new T.Vector3() }, glow: { value: 0 }, grain: { value: .05 } },
      vertexShader: 'varying vec3 p,n,v;void main(){p=position;n=normal;vec4 w=modelMatrix*vec4(position,1.);v=cameraPosition-w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}',
      fragmentShader: `uniform vec3 light;uniform float glow,grain;uniform mat4 modelMatrix;varying vec3 p,n,v;${NOISE}
        // Rough ground at every scale down to one pixel ("grain" is the size of a pixel in km).
        float bump(vec3 q){float f=.8,a=.62,s=0.;for(int i=0;i<9;i++){float w=clamp(1.3-f*grain*3.,0.,1.);if(w<=0.)break;
          float k=noise(q*f+float(i)*5.3);s+=a*w*(i>1&&i<6?mix(k,1.-abs(2.*k-1.),.55):k);f*=2.07;a*=.47;}return s;}
        void main(){float e=max(.025,grain);float b=bump(p);vec3 g=vec3(bump(p+vec3(e,0,0))-b,bump(p+vec3(0,e,0))-b,bump(p+vec3(0,0,e))-b)/e;
          vec3 N0=normalize(n),N=normalize(N0-(g-N0*dot(g,N0))*.85);mat3 R=mat3(modelMatrix);N=normalize(R*N);N0=normalize(R*N0);
          vec3 V=normalize(v);float s=dot(N0,light),l=max(dot(N,light),0.)*smoothstep(-.02,.22,s);
          float lit=l/(.30+.70*l+.12*max(dot(N,V),0.));
          vec3 al=mix(vec3(.27,.225,.185),vec3(.56,.49,.41),smoothstep(.32,.66,fbm(p*.5+3.)))*(.55+.75*b);
          vec3 o=al*lit*.95;o+=al*vec3(.020,.022,.036)*(.4+.6*max(dot(N,V),0.));o+=vec3(.95,.86,.72)*al*glow*.35;
          gl_FragColor=vec4(o,1.);}` });
    const o = new T.Mesh(g, m); o.frustumCulled = false; o.matrixAutoUpdate = false; o.renderOrder = 6;
    o.userData.shape = shape;
    return o;
  }

  // Gas and dust streaming off the sunlit side, close to the surface.
  function makeJets(shape) {
    const spots = [[.75, .5, .43], [.2, .95, -.2], [-.55, .6, .58], [.45, -.2, .87], [-.8, -.3, .52], [.1, -.75, -.65]].map(E.unit), n = 3600;
    const base = new Float32Array(3 * n), dir = new Float32Array(3 * n), seed = new Float32Array(3 * n), normal = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) {
      const s = spots[i % spots.length], g = () => (Math.random() + Math.random() + Math.random() - 1.5) * .3;
      base.set(shape(s), 3 * i); dir.set(E.unit([s[0] * .55 + g(), s[1] + g(), s[2] + g()]), 3 * i); normal.set(E.unit([s[0] * .5, s[1], s[2]]), 3 * i);
      seed.set([Math.random(), Math.random(), Math.random()], 3 * i);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(base, 3)); g.setAttribute('dir', new T.BufferAttribute(dir, 3)); g.setAttribute('face', new T.BufferAttribute(normal, 3)); g.setAttribute('seed', new T.BufferAttribute(seed, 3));
    const m = mat(add({ uniforms: { light: { value: new T.Vector3() }, gain: { value: 0 }, clock: { value: 0 }, px: { value: 1 } },
      vertexShader: `attribute vec3 dir,face,seed;uniform vec3 light;uniform float gain,clock,px;varying float a;
        void main(){float t=fract(seed.x+clock*(.6+.5*seed.y)),r=46.*t;vec3 q=position+dir*r-0.;vec4 w=modelMatrix*vec4(q,1.);
          float k=length(vec3(modelMatrix[0]));w.xyz-=light*r*r*.004*k;
          vec4 c=viewMatrix*w;gl_Position=projectionMatrix*c;float size=(1.1+r*.26)*k;
          gl_PointSize=clamp(size*px/max(-c.z,1e-4),1.,150.);
          float on=max(dot(normalize(mat3(modelMatrix)*face),light)+.12,0.);a=gain*on*(1.-t)*smoothstep(0.,.03,t)/(1.+r*.35);}`,
      fragmentShader: 'varying float a;void main(){vec2 q=gl_PointCoord*2.-1.;float r=dot(q,q);if(r>1.)discard;gl_FragColor=vec4(vec3(1.,.90,.76)*a*pow(1.-r,2.),0.);}' }));
    const o = new T.Points(g, m); o.frustumCulled = false; o.matrixAutoUpdate = false; o.renderOrder = 7;
    return o;
  }

  // ================================================================ the tails
  // Dust: grains leave the comet at every moment of the last 75 days and then feel sunlight push
  // against gravity. "beta" is that push as a share of gravity. Each grain follows its own Kepler
  // orbit under weaker gravity, and together they draw the curved tail (Finson and Probstein, 1968).
  function makeDust() {
    const n = 20000, seed = new Float32Array(4 * n), jitter = new Float32Array(3 * n);
    const gauss = () => { let s = 0; for (let i = 0; i < 6; i++) s += Math.random(); return (s - 3) * .7; };
    for (let i = 0; i < n; i++) { seed.set([Math.random() ** .85, Math.random(), Math.random(), Math.random()], 4 * i); jitter.set([gauss(), gauss(), gauss()], 3 * i); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(jitter, 3)); g.setAttribute('seed', new T.BufferAttribute(seed, 4));
    const data = new Float32Array(SCALE.ages * SCALE.betas * 4), grid = new T.DataTexture(data, SCALE.ages, SCALE.betas, T.RGBAFormat, T.FloatType);
    const m = mat(add({ uniforms: { grid: { value: grid }, cells: { value: new T.Vector2(SCALE.ages, SCALE.betas) }, unit: { value: 1 }, px: { value: 1 }, gain: { value: 1 }, days: { value: SCALE.dustDays } },
      vertexShader: `attribute vec4 seed;uniform sampler2D grid;uniform vec2 cells;uniform float unit,px,gain,days;varying float a;varying vec3 tint;
        vec4 at(vec2 c){return texture2D(grid,(c+.5)/cells);}
        void main(){vec2 c=seed.xy*(cells-1.),i=min(floor(c),cells-2.),f=c-i;
          vec4 s=mix(mix(at(i),at(i+vec2(1,0)),f.x),mix(at(i+vec2(0,1)),at(i+vec2(1,1)),f.x),f.y);
          float age=seed.x*seed.x*days,l=length(s.xyz);
          vec3 q=s.xyz+position*(.0002+1.6e-4*age*(.5+seed.y));
          vec4 w=viewMatrix*(modelMatrix*vec4(q/unit,1.));gl_Position=projectionMatrix*w;
          float size=.0024+l*.17+age*7e-5;gl_PointSize=clamp(size/unit*px/max(-w.z,1e-4),1.5,300.);
          float streak=.55+.9*pow(.5+.5*sin(age*1.9+3.*sin(age*.7)),2.);
          a=gain*s.a*streak*(1.-.75*seed.x)*(.35+.9*seed.y*(1.-seed.y)*2.)*1.5e-6/(size*size)*1.;
          tint=mix(vec3(1.,.93,.80),vec3(1.,.78,.58),smoothstep(0.,.2,l));}`,
      fragmentShader: 'varying float a;varying vec3 tint;void main(){vec2 q=gl_PointCoord*2.-1.;float r=dot(q,q);if(r>1.)discard;gl_FragColor=vec4(tint*a*pow(1.-r,2.),0.);}' }));
    const o = new T.Points(g, m); o.frustumCulled = false; o.renderOrder = 8; o.userData = { data, grid, at: null };
    return o;
  }
  function moveDust(jd) {
    const { data, grid } = parts.dust.userData, now = E.halley(jd);
    for (let i = 0; i < SCALE.ages; i++) {
      const s = i / (SCALE.ages - 1), age = s * s * SCALE.dustDays, was = E.halley(jd - age), strength = Math.min(E.outgassing(E.len(was.p)), 3);
      for (let j = 0; j < SCALE.betas; j++) {
        const b = .015 + .8 * (j / (SCALE.betas - 1)) ** 1.8, q = age > 0 ? E.propagate(was.p, was.v, age, E.GM_SUN * (1 - b)).p : now.p, o = 4 * (j * SCALE.ages + i);
        data[o] = q[0] - now.p[0]; data[o + 1] = q[1] - now.p[1]; data[o + 2] = q[2] - now.p[2]; data[o + 3] = strength;
      }
    }
    grid.needsUpdate = true;
  }

  // Gas: ions are swept up by the solar wind, so this tail points almost straight away from the Sun.
  function makeIons() {
    const n = 14000, seed = new Float32Array(4 * n), jitter = new Float32Array(3 * n), rays = Array.from({ length: 11 }, (_, k) => k ? [(Math.random() - .5) * .13, (Math.random() - .5) * .13] : [0, 0]);
    for (let i = 0; i < n; i++) {
      const k = Math.floor(Math.random() ** 1.6 * rays.length), r = Math.sqrt(-2 * Math.log(1 - Math.random() * .999)), a = Math.random() * 6.283;
      seed.set([Math.random() ** 1.35, rays[k][0], rays[k][1], k], 4 * i); jitter.set([r * Math.cos(a), r * Math.sin(a), Math.random()], 3 * i);
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(jitter, 3)); g.setAttribute('seed', new T.BufferAttribute(seed, 4));
    const m = mat(add({ uniforms: { axis: { value: new T.Vector3() }, e1: { value: new T.Vector3() }, e2: { value: new T.Vector3() }, reach: { value: .4 }, unit: { value: 1 }, px: { value: 1 }, gain: { value: 1 }, flow: { value: 0 } },
      vertexShader: `attribute vec4 seed;uniform vec3 axis,e1,e2;uniform float reach,unit,px,gain,flow;varying float a;varying vec3 tint;
        void main(){float s=seed.x,l=s*reach,kink=sin(s*17.-flow*6.2832+seed.w*1.7)*.010*s+sin(s*41.-flow*12.566+seed.w)*.0035*s;
          vec2 o=seed.yz*pow(s,.85)*reach+vec2(kink,kink*.6)*reach+position.xy*(.0007+.013*l);
          vec3 q=axis*l+e1*o.x+e2*o.y;vec4 w=viewMatrix*(modelMatrix*vec4(q/unit,1.));gl_Position=projectionMatrix*w;
          float size=.0022+.055*l;gl_PointSize=clamp(size/unit*px/max(-w.z,1e-4),1.5,220.);
          float knots=.6+.6*sin(s*23.-flow*6.2832+seed.w*2.1);
          a=gain*knots*pow(1.-s,1.7)*9.5e-7/(size*size)*(.10+1.*smoothstep(0.,.25,s)*.35)*1.;tint=mix(vec3(.34,.58,1.),vec3(.17,.30,1.),s);}`,
      fragmentShader: 'varying float a;varying vec3 tint;void main(){vec2 q=gl_PointCoord*2.-1.;float r=dot(q,q);if(r>1.)discard;gl_FragColor=vec4(tint*a*pow(1.-r,2.),0.);}' }));
    const o = new T.Points(g, m); o.frustumCulled = false; o.renderOrder = 8;
    return o;
  }

  // The round cloud: light falls off as one over the distance from the nucleus.
  const COMA = `uniform float reach,near;void main(){float r=length(q);if(r>1.)discard;float s=r*near;float edge=pow(1.-r,1.5);
    float dust=1./(s+.0035)*exp(-s/(reach*.55)),gas=1./(s+.02)*exp(-s/reach);
    gl_FragColor=vec4((vec3(1.,.90,.74)*dust*.011+vec3(.34,.85,.72)*gas*.0065)*gain*edge,0.);}`;

  // ================================================================ start
  function init(canvasElement) {
    canvas = canvasElement;
    renderer = new T.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
    renderer.autoClear = false;
    const gl = renderer.getContext(), v2 = renderer.capabilities.isWebGL2;
    const hdr = v2 && gl.getExtension('EXT_color_buffer_float');
    if (!renderer.capabilities.vertexTextures || (!v2 && !gl.getExtension('OES_texture_float'))) throw new Error('This browser cannot draw the tail.');
    scene = new T.Scene(); camera = new T.PerspectiveCamera(FOV, 1, .001, 1e10); camera.up.set(0, 0, 1);

    const options = { type: hdr ? T.HalfFloatType : T.UnsignedByteType, format: T.RGBAFormat, minFilter: T.LinearFilter, magFilter: T.LinearFilter, stencilBuffer: false };
    target = v2 ? new T.WebGLMultisampleRenderTarget(4, 4, options) : new T.WebGLRenderTarget(4, 4, options);
    const pm = mat({ depthTest: false, depthWrite: false, uniforms: { map: { value: target.texture }, fade: { value: 1 }, seed: { value: 0 } }, vertexShader: FULLSCREEN,
      fragmentShader: `varying vec2 vUv;uniform sampler2D map;uniform float fade,seed;void main(){vec3 c=texture2D(map,vUv).rgb;c=1.-exp(-c*1.25);c=pow(max(c,0.),vec3(1./2.1));
        float n=fract(sin(dot(gl_FragCoord.xy+seed,vec2(12.9898,78.233)))*43758.5453);gl_FragColor=vec4(c*fade+(n-.5)/160.,1.);}` });
    post = { scene: new T.Scene(), camera: new T.Camera(), m: pm }; const quad = new T.Mesh(new T.PlaneGeometry(2, 2), pm); quad.frustumCulled = false; post.scene.add(quad);

    const loader = new T.TextureLoader(), dark = new T.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, T.RGBAFormat); dark.needsUpdate = true;
    parts.backdrop = makeBackdrop(dark);
    loader.load('img/milky-way.jpg', t => { t.wrapS = T.RepeatWrapping; t.generateMipmaps = false; t.minFilter = T.LinearFilter; parts.backdrop.material.uniforms.way.value = t; });
    parts.stars = makeStars(); parts.lines = makeConstellations(); parts.ground = makeGround();
    parts.sunDisc = new T.Mesh(new T.SphereGeometry(1, 48, 32), new T.MeshBasicMaterial({ color: new T.Color(9, 8, 6.4) })); parts.sunDisc.frustumCulled = false;
    parts.sun = glow(`void main(){float r=length(q);if(r>1.)discard;float s=r*18.;float core=1.6*exp(-s*s*3.),halo=.20/(s*s+.10)+.030/(s+.4);
      float ray=(exp(-abs(q.x)*160.)+exp(-abs(q.y)*160.))*exp(-r*9.)*.5;gl_FragColor=vec4((vec3(1.,.93,.80)*(core+halo)+vec3(1.,.9,.78)*ray)*gain*pow(1.-r,1.5),0.);}`);
    parts.dot = glow('void main(){float r=dot(q,q);if(r>1.)discard;gl_FragColor=vec4(vec3(1.,.95,.88)*gain*exp(-r*5.)*(1.-r),0.);}');
    parts.coma = glow(COMA, { reach: { value: 1 }, near: { value: 1 } }); parts.coma.material.depthTest = false; parts.coma.renderOrder = 5.5;
    parts.nucleus = makeNucleus(); parts.jets = makeJets(parts.nucleus.userData.shape); parts.dust = makeDust(); parts.ions = makeIons();
    parts.past = makeLine(2400, '#8d86c8', 1.3); parts.future = makeLine(2400, '#8fb0ff', 2); parts.arrow = makeLine(8, '#fff3dc', 2); parts.book = makeLine(260, '#ffe96b', 2);
    parts.rings = makeRings();
    // The tails are thousands of soft, overlapping dots. They are smooth, so they are drawn small in a
    // picture of their own and then laid into the scene, which keeps slow graphics cards comfortable.
    haze = new T.Scene(); hazeTarget = new T.WebGLRenderTarget(4, 4, Object.assign({}, options, { depthBuffer: false }));
    parts.haze = new T.Mesh(new T.PlaneGeometry(2, 2), mat(add({ depthTest: false, uniforms: { map: { value: hazeTarget.texture } }, vertexShader: FULLSCREEN, fragmentShader: 'varying vec2 vUv;uniform sampler2D map;void main(){gl_FragColor=vec4(texture2D(map,vUv).rgb,0.);}' })));
    parts.haze.frustumCulled = false; parts.haze.renderOrder = 8;
    for (const [name, o] of Object.entries(parts)) (name === 'dust' || name === 'ions' ? haze : scene).add(o);
    for (const name of E.PLANETS) {
      const p = planets[name] = { mesh: makePlanet(name), line: makeLine(200, '#8a86a8', 1.1), path: null, at: null, pathDate: 0 };
      scene.add(p.mesh, p.line);
    }
    loader.load('img/earth.jpg', t => { t.anisotropy = 4; planets.Earth.mesh.material.uniforms.map.value = t; });

    // Halley's path from 1984 to 2064, with more points where it bends most.
    const T0 = E.perihelionNear(2446470), T1 = E.perihelionNear(2474034), P = T1 - T0, times = new Set([E.first(), E.last()]);
    for (let turn = 0; turn < 2; turn++) for (let k = -760; k <= 760; k++) {
      const s = k / 760, x = Math.PI * s * (.3 + .7 * s * s), t = T0 + turn * P + P / (2 * Math.PI) * (x - .968 * Math.sin(x));
      if (t > E.first() && t < E.last()) times.add(t);
    }
    parts.path = [...times].sort((a, b) => a - b).map(t => ({ t, p: E.halley(t).p }));
  }

  function resize(w, h, dpr, insets) {
    W = w; H = h; ratio = dpr; panel = insets;
    renderer.setPixelRatio(dpr); renderer.setSize(w, h, false);
    target.setSize(Math.round(w * dpr), Math.round(h * dpr)); hazeTarget.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
    camera.aspect = w / h;
    camera.setViewOffset(w, h, (insets.right - (insets.left || 0)) / 2, (insets.bottom - insets.top) / 2, w, h);
  }

  // ================================================================ moving around
  const spread = () => Math.max(1, .92 / ((W - panel.right) / Math.max(H - panel.bottom - panel.top, 1))); // stand further back on narrow screens
  const angles = d => ({ yaw: Math.atan2(d[1], d[0]), pitch: Math.asin(d[2] / E.len(d)) }); // of the direction from the target to the camera

  // Close beside the nucleus, seen from above the orbit, so sunlight and heading both lie across the picture.
  function closeUp(jd) {
    const c = E.halley(jd), over = E.unit(E.cross(c.v, c.p)), out = E.unit(c.p), on = E.unit(c.v), d = [0, 1, 2].map(i => over[i] * .90 - out[i] * .30 - on[i] * .22);
    return Object.assign({ focus: 'Halley', dist: 40 / AU * spread() }, angles(d));
  }
  function preset(mode, jd) {
    const c = E.halley(jd), r = E.len(c.p);
    if (mode === 'comet') {
      if (r > 6) return closeUp(jd);
      const away = E.unit(c.p), across = E.unit(E.cross(away, [0, 0, 1])); // tails run to the right, as in the 1986 photograph
      const d = [0, 1, 2].map(i => across[i] * .70 + (i === 2 ? .62 : 0) - away[i] * .22);
      return Object.assign({ focus: 'Tail', dist: Math.min(.5, .2 + .3 * r) * spread() }, angles(d));
    }
    if (r > 6) return { focus: 'Orbit', dist: 47 * spread(), yaw: -30 * DEG, pitch: 34 * DEG };
    return { focus: 'Sun', dist: Math.max(3.4, 3.1 * r) * spread(), yaw: -40 * DEG, pitch: 38 * DEG };
  }
  function whereIs(focus, jd) {
    if (focus === 'Halley') return E.halley(jd).p;
    if (focus === 'Tail') { const p = E.halley(jd).p, r = E.len(p), k = Math.min(.15, .06 + .1 * r); return p.map(x => x * (1 + k / r)); } // a little behind the head
    if (focus === 'Sun') return [0, 0, 0];
    if (focus === 'Orbit') return E.halley(2460287).p.map(x => x * .5);
    return E.planet(focus, jd);
  }
  function fly(to, jd, seconds) {
    if (view.mode === 'sky' || !seconds) { Object.assign(view, to, { flight: null }); return; }
    const turn = ((to.yaw === undefined ? view.yaw : to.yaw) - view.yaw + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
    view.flight = { t: 0, seconds, from: { focus: view.focus, dist: view.dist, yaw: view.yaw, pitch: view.pitch }, to: Object.assign({ yaw: view.yaw, pitch: view.pitch }, to, { yaw: view.yaw + turn }) };
  }
  function setMode(mode, jd, place, seconds) {
    if (mode === 'sky') { view.mode = 'sky'; view.flight = null; aim(jd, place); return; }
    const was = view.mode; view.mode = mode;
    if (was === 'sky') Object.assign(view, preset(mode, E.tdb(jd)), { flight: null }); else fly(preset(mode, E.tdb(jd)), jd, seconds);
  }
  function aim(jd, place) { // point the view from Earth at the comet
    const a = E.altaz(E.halleyFromEarth(jd).dir, E.horizon(jd, place.lat, place.lon));
    view.az = a.az; view.alt = Math.min(Math.max(a.alt, 17), 78); view.fov = 62;
  }
  const smallest = () => view.focus === 'Halley' ? 17 / AU : view.focus === 'Tail' || view.focus === 'Orbit' ? 1e-3 : 2.2 * BODIES[view.focus][0] / AU;
  function rotate(dx, dy) {
    if (view.mode === 'sky') { const k = view.fov / H; view.az = (view.az - dx * k / Math.max(Math.cos(view.alt * DEG), .25) + 360) % 360; view.alt = Math.min(Math.max(view.alt + dy * k, -12), 89); return; }
    if (view.flight) { stopFlight(); }
    view.yaw -= dx * .0055; view.pitch = Math.min(Math.max(view.pitch + dy * .0055, -1.54), 1.54);
  }
  function zoom(factor) {
    if (view.mode === 'sky') { view.fov = Math.min(Math.max(view.fov * factor, 4), 100); return; }
    if (view.flight) stopFlight();
    if (view.focus === 'Tail' && view.dist * factor < .02) view.focus = 'Halley';
    view.dist = Math.min(Math.max(view.dist * factor, smallest()), 140);
  }
  function stopFlight() { const f = view.flight; view.flight = null; Object.assign(view, { focus: f.to.focus, dist: f.to.dist, yaw: f.to.yaw, pitch: f.to.pitch }); }
  function focusOn(name, jd) {
    if (view.mode === 'sky') return;
    const near = { Halley: preset('comet', E.tdb(jd)), Nucleus: closeUp(E.tdb(jd)), Sun: { focus: 'Sun', dist: 3.4 } }[name] || { focus: name, dist: 5.5 * BODIES[name][0] / AU, pitch: .25, yaw: (() => { const p = whereIs(name, E.tdb(jd)); return Math.atan2(-p[1], -p[0]) + .7; })() };
    fly(near, jd, 2.6);
  }

  // ================================================================ one frame
  const v3 = (o, a) => o.set(a[0], a[1], a[2]);
  const mixv = (a, b, u) => [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * u);

  function render(s, dt) { // s: jd (UTC), place, guides, constellations, book, clock
    const jd = E.tdb(s.jd), sky = view.mode === 'sky', comet = E.halley(jd), r = E.len(comet.p), power = E.outgassing(r), show = Math.min(power ** .55, 1.9);
    let origin, unit, h = null, sunAlt = -90;

    // --- camera
    if (sky) {
      origin = E.planet('Earth', jd); unit = 1; h = E.horizon(s.jd, s.place.lat, s.place.lon);
      sunAlt = E.altaz(origin.map(x => -x), h).alt;
      const a = view.az * DEG, b = view.alt * DEG, d = [0, 1, 2].map(i => Math.cos(b) * (Math.cos(a) * h.north[i] + Math.sin(a) * h.east[i]) + Math.sin(b) * h.up[i]);
      camera.position.set(0, 0, 0); v3(camera.up, h.up); camera.lookAt(d[0], d[1], d[2]); camera.fov = view.fov; camera.near = 1e-5; camera.far = 200;
    } else {
      let { focus, dist, yaw, pitch } = view;
      if (view.flight) {
        const f = view.flight; f.t += dt / f.seconds; const u = Math.min(f.t, 1), e = u * u * u * (u * (6 * u - 15) + 10);
        const A = whereIs(f.from.focus, jd), B = whereIs(f.to.focus, jd), gap = E.len(E.sub(A, B)), a = Math.log(f.from.dist), b = Math.log(f.to.dist), far = Math.log(Math.max(gap, 1e-12) * .8);
        const hop = far > Math.max(a, b) ? far - (a + b) / 2 : 0; // when both ends are close-ups, pull back in the middle
        dist = Math.exp(a * (1 - e) + b * e + hop * Math.sin(Math.PI * e));
        yaw = f.from.yaw + (f.to.yaw - f.from.yaw) * e; pitch = f.from.pitch + (f.to.pitch - f.from.pitch) * e;
        const ratio2 = f.from.dist / f.to.dist, k = hop || (ratio2 > .7 && ratio2 < 1.4) ? smooth(.3, .7, e) : (dist - f.from.dist) / (f.to.dist - f.from.dist); origin = mixv(A, B, k);
        if (u >= 1) stopFlight();
      } else origin = whereIs(focus, jd);
      unit = dist;
      camera.position.set(Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch)); camera.up.set(0, 0, 1); camera.lookAt(0, 0, 0); camera.fov = FOV; camera.near = .001; camera.far = 1e10;
    }
    camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
    const rel = p => [(p[0] - origin[0]) / unit, (p[1] - origin[1]) / unit, (p[2] - origin[2]) / unit];
    const eye = camera.position, away = p => Math.hypot(p[0] - eye.x, p[1] - eye.y, p[2] - eye.z);
    const tan = Math.tan(camera.fov * DEG / 2), px = H * ratio / (2 * tan), perPixel = 2 * tan / H; // size of a pixel at distance one
    const rays = new T.Matrix4().copy(camera.matrixWorld).setPosition(0, 0, 0).multiply(camera.projectionMatrixInverse);

    // --- sky
    const starGain = sky ? 1 - .985 * smooth(-13, -3, sunAlt) : 1, sunDir = E.unit(E.sub([0, 0, 0], sky ? origin : comet.p));
    const back = parts.backdrop.material.uniforms; back.rays.value.copy(rays); back.stars.value = starGain * (sky ? .6 : 1); back.air.value = sky ? 1 : 0; back.sunAlt.value = sunAlt;
    parts.stars.material.uniforms.px.value = ratio; parts.stars.material.uniforms.gain.value = starGain * (sky ? 1 + .5 * smooth(60, 15, view.fov) : 1);
    parts.lines.visible = !!s.constellations; parts.lines.material.uniforms.gain.value = starGain;
    parts.ground.visible = sky;
    if (sky) {
      v3(back.up.value, h.up); v3(back.sun.value, sunDir);
      const g = parts.ground.material.uniforms; g.rays.value.copy(rays); v3(g.up.value, h.up); v3(g.north.value, h.north); v3(g.east.value, h.east); g.light.value = smooth(-9, 12, sunAlt); g.blur.value = perPixel;
    }

    // --- Sun
    const S = rel([0, 0, 0]), Ds = away(S), sunR = BODIES.Sun[0] / AU / unit;
    parts.sunDisc.position.set(...S); parts.sunDisc.scale.setScalar(Math.max(sunR, 1.1 * perPixel * Ds));
    parts.sun.position.set(...S);
    const sg = parts.sun.material.uniforms, sunAu = Ds * unit; sg.aspect.value = camera.aspect; sg.size.value = Math.max(Math.min(.95, .34 + .5 / (1 + sunAu)), 2.6 * sunR / (Ds * tan)); sg.gain.value = 1.15;
    parts.sun.visible = true;

    // --- planets
    for (const name of E.PLANETS) {
      const p = planets[name], [km, , dot, skyDot] = BODIES[name];
      p.at = E.planet(name, jd);
      const q = rel(p.at), D = away(q), real = km / AU / unit, min = (sky ? skyDot : dot) * .5 * perPixel * D, R = Math.max(real, min);
      const small = real / (perPixel * D), hide = sky && name === 'Earth';
      p.mesh.visible = !hide && !(sky && starGain < .1 && name !== 'Venus');
      const pole = name === 'Earth' ? E.fromRadec(0, 90) : name === 'Saturn' ? E.fromRadec(40.6, 83.5) : [0, 0, 1];
      let X; if (name === 'Earth') X = E.fromRadec(280.46061837 + 360.98564736629 * (s.jd - 2451545), 0); else { const k = (s.jd * 2.4) % 1 * 6.283; X = E.unit(E.cross([Math.sin(k), Math.cos(k), .001], pole)); }
      const Z = E.cross(X, pole);
      p.mesh.matrix.set(X[0] * R, pole[0] * R, Z[0] * R, q[0], X[1] * R, pole[1] * R, Z[1] * R, q[1], X[2] * R, pole[2] * R, Z[2] * R, q[2], 0, 0, 0, 1); p.mesh.matrixWorldNeedsUpdate = true;
      const u = p.mesh.material.uniforms; v3(u.light.value, E.unit(p.at.map(x => -x))); u.dot.value = 1 - smooth(1.5, 6, small);
      if (name === 'Saturn') {
        parts.rings.visible = p.mesh.visible && small > 1; parts.rings.position.set(...q); parts.rings.scale.setScalar(R);
        parts.rings.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), new T.Vector3(...pole));
      }
      p.line.visible = !sky && unit > .004;
      if (p.line.visible) {
        if (!p.path || Math.abs(p.pathDate - jd) > 700) { p.path = E.planetPath(name, jd, 200); p.pathDate = jd; }
        drawLine(p.line, p.path, origin, unit, () => 1); p.line.material.uniforms.gain.value = (view.focus === 'Tail' ? .10 : .24) * smooth(.004, .05, unit);
      }
    }

    // --- Halley's path and heading
    const C = rel(comet.p), Dc = away(C);
    const start = Math.min(Math.max(E.first(), jd - 13782), E.last() - 27563); // one full turn of the orbit, 27563 days
    const gap = Math.min(25, 1.2 * r ** 1.5); // short steps beside the comet, so the path leaves it in the right direction
    const before = parts.path.filter(q => q.t > start && q.t < jd - gap).map(q => q.p), after = parts.path.filter(q => q.t < start + 27563 && q.t > jd + gap).map(q => q.p); const near = [.02 * gap, .2 * gap, .6 * gap];
    for (const n of near.slice().reverse()) before.push(E.halley(jd - n).p); before.push(comet.p); after.unshift(comet.p, ...near.map(n => E.halley(jd + n).p));
    parts.past.visible = parts.future.visible = !sky && s.guides; parts.arrow.visible = !sky && s.guides && !view.flight;
    if (!sky && s.guides) {
      drawLine(parts.past, before, origin, unit, () => 1); drawLine(parts.future, after, origin, unit, () => 1);
      const calm = .3 + .7 * smooth(1e-6, 1e-3, unit); parts.past.material.uniforms.gain.value = .34 * calm; parts.future.material.uniforms.gain.value = .75 * calm;
    }
    const heading = E.unit(comet.v), nucleusScene = 7.7 / AU / unit, reach = view.focus === 'Orbit' ? .10 : .26, tip = C.map((x, i) => x + heading[i] * reach * Dc), tail0 = C.map((x, i) => x + heading[i] * Math.max(.12 * reach * Dc, nucleusScene * 1.25));
    if (parts.arrow.visible) {
      const look = [eye.x - tip[0], eye.y - tip[1], eye.z - tip[2]], side = E.unit(E.cross(heading, look)), w = .07 * reach * Dc, base = tip.map((x, i) => x - heading[i] * w * 1.5);
      drawLine(parts.arrow, [tail0, tip, base.map((x, i) => x + side[i] * w * .7), tip, base.map((x, i) => x - side[i] * w * .7)], [0, 0, 0], 1, () => 1); parts.arrow.material.uniforms.gain.value = .95;
      parts.arrow.material.depthTest = false;
    }
    parts.book.visible = !sky && !!s.book;
    if (parts.book.visible) { drawLine(parts.book, s.book, origin, unit, () => 1); parts.book.material.uniforms.gain.value = .8; }

    // --- Halley
    const sunFromComet = E.unit(comet.p.map(x => -x)), K = 1 / AU / unit, nucPx = 7.7 * K / (perPixel * Dc), close = !sky && nucPx > .8;
    const spin = ((s.jd - 2446470) / 2.2 % 1) * 2 * Math.PI, turn = new T.Matrix4().makeRotationAxis(new T.Vector3(.18, -.33, .93).normalize(), spin + 4.2).multiply(new T.Matrix4().makeRotationFromEuler(new T.Euler(.5, .35, 1.1)));
    parts.nucleus.visible = close;
    if (close) {
      parts.nucleus.matrix.copy(turn).scale(new T.Vector3(K, K, K)).setPosition(...C); parts.nucleus.matrixWorldNeedsUpdate = true;
      const n = parts.nucleus.material.uniforms; v3(n.light.value, sunFromComet); n.glow.value = Math.min(show, 1.2) * .22; n.grain.value = 7.7 / nucPx / ratio;
    }
    parts.jets.visible = close && show > .02 && nucPx > 3;
    if (parts.jets.visible) { parts.jets.matrix.copy(parts.nucleus.matrix); parts.jets.matrixWorldNeedsUpdate = true; const j = parts.jets.material.uniforms; v3(j.light.value, sunFromComet); j.gain.value = .15 * show; j.clock.value = s.clock * .035; j.px.value = px; }

    parts.dot.position.set(...C); parts.dot.visible = !close; const du = parts.dot.material.uniforms; du.aspect.value = camera.aspect; du.size.value = 9 / H; du.gain.value = sky ? .9 * starGain + .1 : 1.3;

    const active = show > .012, skyDim = sky ? .15 + .85 * starGain : 1;
    parts.coma.visible = active; parts.coma.position.set(...C);
    if (active) {
      const u = parts.coma.material.uniforms, span = Math.min(1.1, Math.max(.05, 1.1e6 / AU / unit / Dc / tan * 1.6)); // half height of the patch on the screen
      u.aspect.value = camera.aspect; u.size.value = span; u.near.value = span * tan; u.reach.value = 2.2e5 * Math.min(show, 1.3) / AU / unit / Dc; u.gain.value = show * skyDim * (.16 + .84 * smooth(3e-5, 4e-3, unit * Dc));
    }
    const reachable = unit * Dc; // au from the camera to the comet
    parts.haze.visible = parts.dust.visible = parts.ions.visible = active && reachable > .008;
    if (parts.dust.visible) {
      const stamp = Math.round(jd * 200); if (parts.dust.userData.stamp !== stamp) { moveDust(jd); parts.dust.userData.stamp = stamp; }
      parts.dust.position.set(...C); parts.ions.position.set(...C);
      const d = parts.dust.material.uniforms, i = parts.ions.material.uniforms; d.unit.value = i.unit.value = unit; d.px.value = i.px.value = H / 2 / (2 * tan);
      const share = Math.min(Math.max((reachable / .4) ** 2, .05), 1); // close up the dots are large, so fewer do
      parts.dust.geometry.setDrawRange(0, Math.round(20000 * share)); parts.ions.geometry.setDrawRange(0, Math.round(14000 * share));
      const near = smooth(.008, .06, reachable) / share;
      d.gain.value = near * .62 * skyDim * smooth(0, .05, show) * (sky ? 1.2 : 1); i.gain.value = near * Math.min(show, 1.5) * skyDim * (sky ? 1.2 : 1);
      const wind = 400 * 86400 / AU, axis = E.unit([0, 1, 2].map(q => -sunFromComet[q] * wind - comet.v[q])), e1 = E.unit(E.cross(axis, E.cross(comet.p, comet.v))), e2 = E.cross(axis, e1);
      v3(i.axis.value, axis); v3(i.e1.value, e1); v3(i.e2.value, e2); i.reach.value = .52 * Math.min(show, 1.35); i.flow.value = (s.jd * .9) % 1;
    }

    // --- draw
    if (parts.haze.visible) { renderer.setRenderTarget(hazeTarget); renderer.clear(); renderer.render(haze, camera); }
    renderer.setRenderTarget(target); renderer.clear(); renderer.render(scene, camera);
    renderer.setRenderTarget(null); post.m.uniforms.fade.value = s.fade === undefined ? 1 : s.fade; post.m.uniforms.seed.value = (s.clock * 60) % 97; renderer.render(post.scene, post.camera);

    // --- where things are on the screen, for the labels
    const v = new T.Vector3(), spot = (q, infinite) => {
      v.set(q[0], q[1], q[2]); if (infinite) v.multiplyScalar(camera.far * .4);
      v.applyMatrix4(camera.matrixWorldInverse); const front = v.z < 0; v.applyMatrix4(camera.projectionMatrix);
      return { x: (v.x + 1) / 2 * W, y: (1 - v.y) / 2 * H, front };
    };
    screen.spot = spot; screen.sky = sky; screen.h = h; screen.sunAlt = sunAlt; screen.unit = unit;
    screen.bodies = { Halley: Object.assign(spot(C), { r: close ? nucPx : 5 }), Sun: Object.assign(spot(S), { r: Math.max(sunR / (perPixel * Ds), 6) }) };
    for (const name of E.PLANETS) { const q = rel(planets[name].at), D = away(q); if (!(sky && name === 'Earth')) screen.bodies[name] = Object.assign(spot(q), { r: Math.max(BODIES[name][0] / AU / unit / (perPixel * D), 4) }); }
    screen.arrow = parts.arrow.visible ? spot(tip) : null;
    return screen;
  }
  function smooth(a, b, x) { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); }

  window.SCENE = { init, resize, render, view, setMode, aim, rotate, zoom, focusOn, fly, preset };
})();
