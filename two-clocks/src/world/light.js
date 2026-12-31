// Every surface already carries its light, calculated ahead of time. This patch adds what cannot be
// stored in a picture: firelight that flickers, highlights that move with the eye, and reflections
// that line up with the real walls of the room.

import * as THREE from 'three';

export const ROOM = { min: new THREE.Vector3(-2.8, 0, -3.2), max: new THREE.Vector3(2.8, 3.3, 3.2), eye: new THREE.Vector3(0.1, 1.5, 0.1) };

const pars = /* glsl */`
varying vec3 vWP;
uniform sampler2D uFlickerMap;
uniform float uStill, uFlicker, uReflect;
uniform vec4 uLamps[ LAMPS ];      // where the light comes from, and how strong
uniform vec3 uLampColour[ LAMPS ];
uniform float uLampIsFire[ LAMPS ];
uniform vec3 uRoomMin, uRoomMax, uRoomEye;

vec3 roomReflection( vec3 viewDir, vec3 n, float rough ) {
	vec3 r = reflect( - viewDir, n );
	r = normalize( mix( r, n, pow4( rough ) ) );
	r = transformDirectionByInverseViewMatrix( r, viewMatrix );
	vec3 a = ( uRoomMax - vWP ) / r, b = ( uRoomMin - vWP ) / r;
	vec3 far = max( a, b );
	vec3 hit = vWP + r * max( min( min( far.x, far.y ), far.z ), 0.0 );
	return textureLod( envMap, normalize( hit - uRoomEye ), roughnessToMip( rough ) ).rgb;
}`;

const maps = /* glsl */`
#if defined( RE_IndirectDiffuse )
{
	// Always the full-size picture: smaller ones would mix in the light of whatever is stored next to it.
	vec3 still = textureLod( lightMap, vLightMapUv, 0.0 ).rgb * uStill;
	vec3 fire = textureLod( uFlickerMap, vLightMapUv, 0.0 ).rgb * uFlicker;

	#ifdef CLOTH
		// Where cloth folds over, the hidden side was stored as black. Borrow the light around it,
		// from a fixed blur so that it works at any sharpness.
		still = max( still, textureLod( lightMap, vLightMapUv, 6.0 ).rgb * uStill * 0.95 );
		fire = max( fire, textureLod( uFlickerMap, vLightMapUv, 6.0 ).rgb * uFlicker * 0.95 );
	#endif

	// The grain of a surface shows most where light crosses it at a low angle.
	vec3 flatN = normalize( vNormal ) * ( gl_FrontFacing ? 1.0 : - 1.0 );
	float reliefStill = 0.0, reliefFire = 0.0, sumStill = 1e-4, sumFire = 1e-4;
	vec3 shine = vec3( 0.0 );
	float litStill = dot( still, vec3( 0.333 ) ), litFire = dot( fire, vec3( 0.333 ) );
	for ( int i = 0; i < LAMPS; i ++ ) {
		vec3 to = uLamps[ i ].xyz - vWP;
		float d2 = max( dot( to, to ), 0.02 );
		vec3 L = normalize( ( viewMatrix * vec4( to, 0.0 ) ).xyz );
		float w = uLamps[ i ].w / d2;
		float g = dot( geometryNormal, L ) - dot( flatN, L );
		reliefStill += g * w * ( 1.0 - uLampIsFire[ i ] );
		reliefFire += g * w * uLampIsFire[ i ];
		sumStill += w * ( 1.0 - uLampIsFire[ i ] );
		sumFire += w * uLampIsFire[ i ];
		float reach = saturate( dot( geometryNormal, L ) );
		// A highlight can only appear where that lamp's light arrives at all.
		float arrives = smoothstep( 0.12, 0.7, mix( litStill, litFire, uLampIsFire[ i ] ) / ( w * saturate( dot( flatN, L ) ) * 0.08 + 0.004 ) );
		shine += BRDF_GGX( L, geometryViewDir, geometryNormal, material ) * uLampColour[ i ] * w * reach * arrives * mix( uStill, uFlicker, uLampIsFire[ i ] );
	}
	still *= clamp( 1.0 + 1.3 * reliefStill / sumStill, 0.25, 1.8 );
	fire *= clamp( 1.0 + 1.3 * reliefFire / sumFire, 0.25, 1.8 );
	irradiance += ( still + fire ) * PI;
	reflectedLight.directSpecular += min( shine, vec3( 6.0 ) );

	// Reflections fade in corners that light hardly reaches.
	float open = smoothstep( 0.0, 0.05, litStill + litFire );
	radiance += roomReflection( geometryViewDir, geometryNormal, material.roughness ) * uReflect * mix( 0.12, 1.0, open );
}
#endif`;

export function makeLight(year, lamps) {
  const count = lamps.length;
  const uniforms = {
    uStill: { value: 1 },
    uFlicker: { value: 1 },
    uReflect: { value: 0 },
    uLamps: { value: lamps.map((l) => new THREE.Vector4(...l.at, l.power)) },
    uLampColour: { value: lamps.map((l) => new THREE.Color(...l.colour)) },
    uLampIsFire: { value: lamps.map((l) => (l.fire ? 1 : 0)) },
    uRoomMin: { value: ROOM.min },
    uRoomMax: { value: ROOM.max },
    uRoomEye: { value: ROOM.eye },
  };

  function apply(material, still, flicker, cloth) {
    material.lightMap = still;
    material.envMapIntensity = 1;
    const mine = { uFlickerMap: { value: flicker } };
    material.defines = { ...material.defines, LAMPS: count, ...(cloth && { CLOTH: 1 }) };
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms, mine);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWP;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvWP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${pars}`)
        .replace('#include <lights_fragment_maps>', maps);
    };
    material.customProgramCacheKey = () => `room-light-${year}-${count}`;
  }

  return { uniforms, apply };
}
