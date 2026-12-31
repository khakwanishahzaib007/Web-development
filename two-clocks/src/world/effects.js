// Fire, rain on glass, dust in the air and the beam of a torch.

import * as THREE from 'three';

const noise = /* glsl */`
float hash( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
float vnoise( vec2 p ) {
	vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( hash( i ), hash( i + vec2( 1, 0 ) ), f.x ), mix( hash( i + vec2( 0, 1 ) ), hash( i + vec2( 1, 1 ) ), f.x ), f.y );
}
float fbm( vec2 p ) { float a = 0.5, s = 0.0; for ( int i = 0; i < 4; i ++ ) { s += a * vnoise( p ); p = p * 2.03 + 17.1; a *= 0.5; } return s; }`;

export const time = { value: 0 };

/** A flame that always faces the eye but stays upright. */
export function flame(kind, at) {
  const [w, h, lift] = { candle: [0.026, 0.052, 0.018], lamp: [0.042, 0.075, 0.02], fire: [0.62, 0.62, 0.2] }[kind];
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: time, uSeed: { value: Math.random() * 40 }, uFire: { value: kind === 'fire' ? 1 : 0 }, uSize: { value: new THREE.Vector2(w, h) } },
    vertexShader: /* glsl */`
      varying vec2 vUv; uniform vec2 uSize;
      void main() {
        vUv = uv;
        vec3 c = ( modelMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
        vec3 to = cameraPosition - c; to.y = 0.0; to = normalize( to );
        vec3 side = vec3( to.z, 0.0, - to.x );
        gl_Position = projectionMatrix * viewMatrix * vec4( c + side * position.x * uSize.x + vec3( 0.0, position.y * uSize.y, 0.0 ), 1.0 );
      }`,
    fragmentShader: /* glsl */`
      varying vec2 vUv; uniform float uTime, uSeed, uFire; ${noise}
      void main() {
        vec2 p = vec2( ( vUv.x - 0.5 ) * 2.0, vUv.y );
        float t = uTime + uSeed;
        if ( uFire > 0.5 ) {
          vec2 q = vec2( p.x * 1.7, p.y * 1.5 - t * 1.15 );
          float bend = fbm( q * 1.6 + 3.0 ) - 0.5;
          float n = fbm( vec2( p.x * 2.6 + bend * 1.3 + uSeed, p.y * 1.9 - t * 1.7 ) );
          float tongues = 0.55 + 0.45 * vnoise( vec2( p.x * 3.4 + uSeed, t * 1.3 ) );
          float shape = ( 1.0 - smoothstep( 0.25, 0.95, abs( p.x + bend * 0.35 * p.y ) ) ) * smoothstep( 0.0, 0.05, p.y );
          float heat = shape * ( n * 1.9 - p.y * 1.75 / tongues + 0.12 );
          heat = clamp( heat, 0.0, 1.0 );
          vec3 c = mix( vec3( 0.75, 0.06, 0.0 ), vec3( 1.0, 0.34, 0.04 ), smoothstep( 0.05, 0.4, heat ) );
          c = mix( c, vec3( 1.0, 0.78, 0.36 ), smoothstep( 0.4, 0.95, heat ) );
          gl_FragColor = vec4( c * smoothstep( 0.02, 0.5, heat ) * 3.2, 1.0 );
        } else {
          float sway = ( vnoise( vec2( t * 1.9, 1.0 ) ) - 0.5 ) * 0.5 * p.y * p.y;
          float tall = 0.86 + 0.12 * vnoise( vec2( t * 4.0, 7.0 ) );
          float y = p.y / tall;
          float wide = 0.62 * pow( max( y, 0.0 ), 0.42 ) * pow( max( 1.0 - y, 0.0 ), 0.85 ) * 1.5;
          float body = smoothstep( wide, wide * 0.35, abs( p.x - sway ) ) * step( y, 1.0 );
          float base = smoothstep( 0.0, 0.3, y );
          vec3 c = mix( vec3( 0.08, 0.16, 0.7 ) * 0.5, mix( vec3( 1.0, 0.45, 0.1 ), vec3( 1.0, 0.86, 0.55 ), body ), base );
          float halo = exp( - 7.0 * length( vec2( p.x - sway, ( y - 0.42 ) * 1.1 ) ) ) * 0.5;
          gl_FragColor = vec4( c * body * 7.0 + vec3( 1.0, 0.5, 0.16 ) * halo, 1.0 );
        }
        #include <colorspace_fragment>
      }`,
  });
  const g = new THREE.Group();
  const quad = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const layers = kind === 'fire' ? [[0, -0.07, 1], [-0.1, 0.02, 0.82], [0.11, 0.05, 0.75]] : [[0, 0, 1]];
  for (const [x, z, s] of layers) {
    const m = new THREE.Mesh(quad, layers.length > 1 ? material.clone() : material);
    m.material.uniforms.uTime = time;
    m.material.uniforms.uSeed.value = Math.random() * 40;
    m.material.uniforms.uSize.value.set(w * s, h * s);
    m.position.set(x, 0, z);
    m.frustumCulled = false;
    g.add(m);
  }
  g.position.set(at.x, at.y - (kind === 'fire' ? 0.06 : lift * 0.35), at.z);
  return g;
}

/** Sparks above the logs. */
export function sparks(at, count = 26) {
  const seeds = new Float32Array(count * 3).map(() => Math.random());
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: time, uAt: { value: at } },
    vertexShader: /* glsl */`
      uniform float uTime; uniform vec3 uAt; varying float vA; ${noise}
      void main() {
        float life = fract( uTime * ( 0.25 + 0.4 * position.x ) + position.y );
        vec3 p = uAt + vec3( ( position.z - 0.5 ) * 0.4 + sin( life * 9.0 + position.x * 20.0 ) * 0.03, life * 0.55, ( position.x - 0.5 ) * 0.15 );
        vA = ( 1.0 - life ) * step( 0.55, fract( position.z * 13.0 + floor( uTime * ( 0.25 + 0.4 * position.x ) + position.y ) * 0.37 ) );
        vec4 mv = viewMatrix * vec4( p, 1.0 );
        gl_PointSize = 5.0 / - mv.z; gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: 'varying float vA; void main() { gl_FragColor = vec4( vec3( 1.0, 0.42, 0.1 ) * 3.0 * vA * smoothstep( 0.5, 0.1, length( gl_PointCoord - 0.5 ) ), 1.0 ); }',
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return points;
}

/** A window pane with rain running down it. Behind the drops is the garden, slightly misted: the picture drawn for
 * the player's own eye, or the painted distance alone for anything else that looks, such as the mirror. */
export function rainyPane({ painting, outside, eye }, width, height, from, { bright, wet }) {
  const material = new THREE.ShaderMaterial({
    uniforms: { uTime: time, uGarden: { value: painting }, uView: { value: outside }, uMine: { value: 0 }, uScreen: { value: new THREE.Vector2(1, 1) }, uFrom: { value: from }, uBright: { value: bright }, uWet: { value: wet }, uFlash: { value: 0 }, uSize: { value: new THREE.Vector2(width, height) } },
    vertexShader: 'varying vec2 vUv; varying vec3 vW; void main() { vUv = uv; vec4 w = modelMatrix * vec4( position, 1.0 ); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: /* glsl */`
      varying vec2 vUv; varying vec3 vW;
      uniform float uTime, uBright, uWet, uFlash; uniform sampler2D uGarden, uView; uniform float uMine; uniform vec2 uSize, uScreen, uFrom; ${noise}
      vec3 look( vec2 off, float blur ) {
        if ( uMine > 0.5 ) return textureLod( uView, clamp( gl_FragCoord.xy / uScreen + off * vec2( uScreen.y / uScreen.x, 1.0 ) * 1.4, 0.002, 0.998 ), blur * 1.2 ).rgb;
        vec3 d = normalize( vW - cameraPosition );
        float across = atan( d.z, d.x ) / 3.14159 + 0.5, up = asin( clamp( d.y, - 1.0, 1.0 ) ) / 3.14159;
        return texture2D( uGarden, vec2( across + off.x, 0.5 + up * 2.0 + off.y ), blur ).rgb * uBright * ( 1.0 + uFlash );
      }
      // One layer of drops: some sit still, some run and leave a trail.
      vec3 layer( vec2 uv, float t, float scale ) {
        vec2 g = vec2( 6.0, 1.6 ) * scale;
        vec2 u = uv * g; float col = floor( u.x ); u.y += t * 0.12 + hash( vec2( col, scale ) ) * 7.0;
        vec2 id = vec2( col, floor( u.y ) ), f = fract( u ) - vec2( 0.5, 0.0 );
        float n = hash( id + scale ); float s = fract( t * ( 0.05 + 0.08 * n ) + n );
        float x = ( n - 0.5 ) * 0.55 + sin( uv.y * 24.0 + n * 6.0 ) * 0.05;
        float y = 1.0 - ( 0.12 + 0.76 * s * s * ( 3.0 - 2.0 * s ) );
        vec2 p = ( f - vec2( x, y ) ) * vec2( 1.0, g.x / g.y );
        float drop = smoothstep( 0.13, 0.05, length( p * vec2( 1.0, 0.8 ) ) ) * step( 0.35, n );
        float trail = smoothstep( 0.05, 0.0, abs( f.x - x ) ) * smoothstep( y, y + 0.08, f.y ) * ( 1.0 - f.y ) * step( 0.35, n );
        return vec3( p * drop, max( drop, trail * 0.35 ) );
      }
      vec3 beads( vec2 uv ) {
        vec2 u = uv * 42.0, id = floor( u ), f = fract( u ) - 0.5; float n = hash( id );
        vec2 p = f - ( vec2( hash( id + 3.1 ), hash( id + 7.7 ) ) - 0.5 ) * 0.6;
        float r = 0.04 + 0.2 * n * n; float d = smoothstep( r, r * 0.4, length( p ) ) * step( 0.42, n );
        return vec3( p * d, d );
      }
      void main() {
        vec2 uv = vUv * uSize + uFrom;
        vec3 a = layer( uv * 1.6, uTime, 1.0 ), b = layer( uv * 2.7 + 4.3, uTime * 1.3, 1.7 ), c = beads( uv );
        vec2 bend = a.xy * 1.6 + b.xy * 1.1 + c.xy * 0.7; float drops = clamp( a.z + b.z + c.z, 0.0, 1.0 ) * uWet;
        float mist = 0.55 + 0.45 * fbm( uv * 3.0 );
        vec3 clear = look( - bend * 0.8, 0.5 ), soft = mix( look( vec2( 0.002, 0.0 ), 2.6 ), look( vec2( 0.0 ), 0.0 ), 0.55 );
        vec3 col = mix( soft * ( 0.9 + 0.2 * mist ), clear * 1.25 + soft * 0.12, drops );
        col += pow( clamp( dot( normalize( vec3( bend * 9.0, 1.0 ) ), normalize( vec3( - 0.4, 0.6, 0.7 ) ) ), 0.0, 1.0 ), 24.0 ) * drops * soft * 1.4;
        gl_FragColor = vec4( col, 1.0 );
      }`,
  });
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
  pane.onBeforeRender = (renderer, scene, camera) => {
    const target = renderer.getRenderTarget();
    material.uniforms.uMine.value = camera === eye ? 1 : 0;
    if (target) material.uniforms.uScreen.value.set(target.width, target.height);
    else renderer.getDrawingBufferSize(material.uniforms.uScreen.value);
    material.uniformsNeedUpdate = true;
  };
  return pane;
}

/** Dust that drifts through the room and shows only where light falls. */
export function dust(count, box, { colour, focus, reach, size }) {
  const seeds = new Float32Array(count * 3).map(() => Math.random());
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: time, uMin: { value: box.min }, uMax: { value: box.max }, uColour: { value: new THREE.Color(...colour) }, uFrom: { value: focus[0] }, uTo: { value: focus[1] }, uReach: { value: reach }, uSize: { value: size } },
    vertexShader: /* glsl */`
      uniform float uTime, uReach, uSize; uniform vec3 uMin, uMax, uFrom, uTo; varying float vA;
      void main() {
        vec3 s = position;
        vec3 p = fract( s + vec3( uTime * 0.006 * ( s.y - 0.3 ), - uTime * 0.004 * ( 0.4 + s.x ), uTime * 0.005 * ( s.z - 0.5 ) ) );
        p = mix( uMin, uMax, p ) + 0.05 * sin( uTime * 0.3 * ( 0.5 + s ) + s.zxy * 30.0 );
        vec3 ab = uTo - uFrom; float k = clamp( dot( p - uFrom, ab ) / dot( ab, ab ), 0.0, 1.0 );
        float near = exp( - pow( length( p - uFrom - ab * k ) / ( uReach * ( 0.25 + k ) ), 2.0 ) );
        vec4 mv = viewMatrix * vec4( p, 1.0 );
        vA = near * ( 0.35 + 0.65 * sin( uTime * ( 0.4 + s.x ) + s.y * 40.0 ) ) * smoothstep( 0.25, 0.7, - mv.z );
        gl_PointSize = uSize * ( 0.6 + s.z ) / - mv.z; gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: 'uniform vec3 uColour; varying float vA; void main() { gl_FragColor = vec4( uColour * max( vA, 0.0 ) * smoothstep( 0.5, 0.0, length( gl_PointCoord - 0.5 ) ), 1.0 ); }',
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return points;
}

/** The visible beam of the torch. */
export function beam(from, to, radius) {
  const length = from.distanceTo(to);
  const geometry = new THREE.CylinderGeometry(radius, 0.025, length, 40, 1, true).translate(0, length / 2, 0);
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uTime: time },
    vertexShader: 'varying float vK; varying vec3 vN, vV; void main() { vK = uv.y; vec4 mv = modelViewMatrix * vec4( position, 1.0 ); vN = normalMatrix * normal; vV = mv.xyz; gl_Position = projectionMatrix * mv; }',
    fragmentShader: /* glsl */`
      varying float vK; varying vec3 vN, vV; uniform float uTime; ${noise}
      void main() {
        float edge = pow( abs( dot( normalize( vN ), normalize( vV ) ) ), 2.6 );
        float haze = 0.6 + 0.8 * fbm( vec2( vK * 5.0 - uTime * 0.04, uTime * 0.03 ) );
        gl_FragColor = vec4( vec3( 1.0, 0.87, 0.68 ) * edge * haze * pow( max( 1.0 - vK, 0.0 ), 1.5 ) * 0.011, 1.0 );
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.copy(from);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
  return mesh;
}
