import * as THREE from 'three';
import { WATER_LEVEL } from '../core/terrain.js';

/**
 * Shared reactive shader uniforms driving the 12-technique photorealistic
 * rendering pipeline across terrain, foliage, rocks, vehicles, and props.
 */
export function createSharedRenderUniforms() {
  return {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.4, 0.75, 0.5).normalize() },
    uSunColor: { value: new THREE.Color(0xffe7bd) },
    uFogColor: { value: new THREE.Color(0xa9c4bd) },
    uDaylight: { value: 1.0 },
    uWetness: { value: 0.0 },
    uWaterLevel: { value: WATER_LEVEL },
    uVolumetricDensity: { value: 0.00145 },
    uCausticsIntensity: { value: 1.0 },
    uRimIntensity: { value: 1.0 },
    uSssIntensity: { value: 1.0 },
  };
}

const GLSL_NOISE_AND_CAUSTICS = /* glsl */ `
float h_hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float h_vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = h_hash21(i);
  float b = h_hash21(i + vec2(1.0, 0.0));
  float c = h_hash21(i + vec2(0.0, 1.0));
  float d = h_hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float h_fbm3(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += h_vnoise(p) * a;
    p = p * 2.04 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}

float h_caustics(vec2 p, float t) {
  vec2 uv1 = p * 0.42 + vec2(t * 0.24, -t * 0.19);
  vec2 uv2 = p * 0.58 + vec2(-t * 0.17, t * 0.29);
  float n1 = h_vnoise(uv1 * 2.4 + vec2(sin(uv1.y * 2.2 + t), cos(uv1.x * 2.2 - t)) * 0.35);
  float n2 = h_vnoise(uv2 * 2.6 + vec2(cos(uv2.y * 2.5 - t), sin(uv2.x * 2.1 + t)) * 0.35);
  float ridge = 1.0 - abs(n1 - n2) * 2.1;
  return pow(clamp(ridge, 0.0, 1.0), 4.0);
}
`;

const GLSL_VOLUMETRIC_FOG_CHUNK = /* glsl */ `
#ifdef USE_FOG
  float h_dist = length(cameraPosition - vHorizonWorldPos);
  vec3 h_viewDir = normalize(vHorizonWorldPos - cameraPosition);
  float h_sunAlign = max(dot(h_viewDir, normalize(uSunDir)), 0.0);
  float h_mie = pow(h_sunAlign, 6.0) * 0.58 + pow(h_sunAlign, 2.0) * 0.16;
  // Height-attenuated volumetric valley mist + distance haze
  float h_heightFactor = exp(-max(vHorizonWorldPos.y - uWaterLevel, 0.0) * 0.024);
  float h_density = uVolumetricDensity * (0.72 + h_heightFactor * 0.95);
  float h_fogFactor = 1.0 - exp(-pow(h_dist * h_density, 1.38));
  h_fogFactor = clamp(h_fogFactor, 0.0, 0.96);
  vec3 h_scatterColor = mix(uFogColor, uSunColor * 1.18, clamp(h_mie * (0.35 + uDaylight * 0.65), 0.0, 0.78));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, h_scatterColor, h_fogFactor);
#endif
`;

/**
 * Enhances the procedural terrain material with:
 * 1. Procedural multi-scale world-space noise (sand, soil, rock strata — zero flat tiling)
 * 2. Dynamic Roughness Map (wet shoreline + rain puddles vs dry matte earth)
 * 3. Animated underwater Water Caustics below WATER_LEVEL
 * 4. Volumetric height + Mie sun-scattering fog
 */
export function applyTerrainPBRShader(material, sharedUniforms) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sharedUniforms);
    shader.vertexShader = `
      varying vec3 vHorizonWorldPos;
      varying vec3 vHorizonWorldNormal;
      ${shader.vertexShader}
    `.replace(
      '#include <worldpos_vertex>',
      `
      #include <worldpos_vertex>
      vec4 hWp = modelMatrix * vec4(transformed, 1.0);
      vHorizonWorldPos = hWp.xyz;
      vHorizonWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
      `,
    );

    shader.fragmentShader = `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform float uDaylight;
      uniform float uWetness;
      uniform float uWaterLevel;
      uniform float uVolumetricDensity;
      uniform float uCausticsIntensity;
      varying vec3 vHorizonWorldPos;
      varying vec3 vHorizonWorldNormal;
      ${GLSL_NOISE_AND_CAUSTICS}
      ${shader.fragmentShader}
    `
      .replace(
        '#include <color_fragment>',
        `
        #include <color_fragment>
        // 1. Procedural Noise: multi-scale sand grain, cliff strata, and organic variation
        float hMicro = h_fbm3(vHorizonWorldPos.xz * 0.22);
        float hMacro = h_fbm3(vHorizonWorldPos.xz * 0.028 + vec2(4.2, -7.1));
        float hSlope = 1.0 - clamp(vHorizonWorldNormal.y, 0.0, 1.0);
        float hStrata = sin(vHorizonWorldPos.y * 1.75 + hMacro * 5.0) * 0.5 + 0.5;
        vec3 hRockTint = mix(vec3(0.46, 0.43, 0.39), vec3(0.64, 0.58, 0.50), hStrata * 0.65 + hMicro * 0.35);
        float hRockMask = smoothstep(0.18, 0.42, hSlope);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * hRockTint * 1.55, hRockMask * 0.72);
        diffuseColor.rgb *= mix(0.86, 1.14, hMicro * 0.65 + hMacro * 0.35);

        // Darken wet shoreline & rain-soaked soil
        float hShoreWet = 1.0 - smoothstep(uWaterLevel - 0.2, uWaterLevel + 1.35, vHorizonWorldPos.y);
        float hRainPuddle = smoothstep(0.64, 0.84, hMacro) * uWetness * (1.0 - hRockMask);
        float hTotalWet = clamp(max(hShoreWet, hRainPuddle), 0.0, 1.0);
        diffuseColor.rgb *= mix(1.0, 0.66, hTotalWet);
        `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `
        #include <roughnessmap_fragment>
        // 3. Roughness Map: split wet specular shoreline/puddles from matte dirt & rock
        float hRShore = 1.0 - smoothstep(uWaterLevel - 0.2, uWaterLevel + 1.2, vHorizonWorldPos.y);
        float hRPuddle = smoothstep(0.62, 0.82, h_fbm3(vHorizonWorldPos.xz * 0.028 + vec2(4.2, -7.1))) * uWetness;
        float hRWet = clamp(max(hRShore, hRPuddle), 0.0, 1.0);
        roughnessFactor = mix(roughnessFactor, 0.16, hRWet * 0.85);
        `,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `
        #include <emissivemap_fragment>
        // 8. Water Caustics: animated caustic light rippling over submerged terrain & riverbed
        if (vHorizonWorldPos.y < uWaterLevel + 0.15) {
          float hDepth = clamp(uWaterLevel - vHorizonWorldPos.y, 0.0, 8.0);
          float hFade = smoothstep(0.0, 0.35, hDepth) * exp(-hDepth * 0.28);
          float hCaustic = h_caustics(vHorizonWorldPos.xz, uTime) * hFade * uDaylight * uCausticsIntensity;
          totalEmissiveRadiance += uSunColor * vec3(0.55, 0.92, 1.0) * hCaustic * 0.95;
        }
        `,
      )
      .replace('#include <fog_fragment>', GLSL_VOLUMETRIC_FOG_CHUNK);
  };
  material.customProgramCacheKey = () => 'horizon-terrain-pbr-v2';
  material.needsUpdate = true;
}

/**
 * Adds Fresnel Rim Light + Underwater Caustics + Volumetric Fog to solid PBR
 * assets (buggy chassis/chrome, canyon boulders, structures, wildlife, characters).
 */
export function applyFresnelRimShader(material, sharedUniforms, options = {}) {
  const rimStrength = options.rimStrength ?? 0.36;
  const rimPower = options.rimPower ?? 3.2;
  const enableCaustics = options.caustics ?? false;
  const cacheTag = `horizon-rim-${rimStrength.toFixed(2)}-${rimPower.toFixed(1)}-${enableCaustics ? 1 : 0}`;

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sharedUniforms);
    shader.vertexShader = `
      varying vec3 vHorizonWorldPos;
      varying vec3 vHorizonWorldNormal;
      ${shader.vertexShader}
    `.replace(
      '#include <worldpos_vertex>',
      `
      #include <worldpos_vertex>
      vec4 hWp = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        hWp = instanceMatrix * hWp;
      #endif
      hWp = modelMatrix * hWp;
      vHorizonWorldPos = hWp.xyz;
      mat3 hNormMat = mat3(modelMatrix);
      #ifdef USE_INSTANCING
        hNormMat = hNormMat * mat3(instanceMatrix);
      #endif
      vHorizonWorldNormal = normalize(hNormMat * objectNormal);
      `,
    );

    shader.fragmentShader = `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform float uDaylight;
      uniform float uWaterLevel;
      uniform float uVolumetricDensity;
      uniform float uCausticsIntensity;
      uniform float uRimIntensity;
      varying vec3 vHorizonWorldPos;
      varying vec3 vHorizonWorldNormal;
      ${enableCaustics ? GLSL_NOISE_AND_CAUSTICS : ''}
      ${shader.fragmentShader}
    `
      .replace(
        '#include <emissivemap_fragment>',
        `
        #include <emissivemap_fragment>
        // 9. Fresnel Rim Light: traces silhouette edges with grazing sunlight
        vec3 hN = normalize(vHorizonWorldNormal);
        vec3 hV = normalize(cameraPosition - vHorizonWorldPos);
        float hFresnel = pow(1.0 - max(dot(hN, hV), 0.0), ${rimPower.toFixed(2)});
        float hSunRim = smoothstep(-0.2, 0.85, dot(hN, normalize(uSunDir)) * 0.5 + 0.5);
        totalEmissiveRadiance += uSunColor * hFresnel * hSunRim * ${(rimStrength).toFixed(3)} * (0.28 + uDaylight * 0.72) * uRimIntensity;
        ${
          enableCaustics
            ? `
        if (vHorizonWorldPos.y < uWaterLevel + 0.2) {
          float hDepth = clamp(uWaterLevel - vHorizonWorldPos.y, 0.0, 6.0);
          float hFade = smoothstep(0.0, 0.3, hDepth) * exp(-hDepth * 0.3);
          float hCaustic = h_caustics(vHorizonWorldPos.xz, uTime) * hFade * uDaylight * uCausticsIntensity;
          totalEmissiveRadiance += uSunColor * vec3(0.55, 0.92, 1.0) * hCaustic * 0.85;
        }`
            : ''
        }
        `,
      )
      .replace('#include <fog_fragment>', GLSL_VOLUMETRIC_FOG_CHUNK);
  };
  material.customProgramCacheKey = () => cacheTag;
  material.needsUpdate = true;
}

/**
 * Adds Subsurface Scattering (backlit translucency) + optional cloth/foliage wind
 * flutter + Volumetric Fog to flags, tree leaves, ferns, and grass blades.
 */
export function applySubsurfaceShader(material, sharedUniforms, options = {}) {
  const sssColor = options.color ?? new THREE.Color(0xff5226);
  const sssStrength = options.strength ?? 0.85;
  const windStrength = options.windStrength ?? 0.0;
  const isFlag = options.isFlag ?? false;
  const cacheTag = `horizon-sss-${sssStrength.toFixed(2)}-${windStrength.toFixed(3)}-${isFlag ? 'flag' : 'leaf'}`;

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sharedUniforms);
    shader.uniforms.uSssColor = { value: sssColor };

    shader.vertexShader = `
      uniform float uTime;
      varying vec3 vHorizonWorldPos;
      varying vec3 vHorizonWorldNormal;
      ${shader.vertexShader}
    `
      .replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        ${
          isFlag
            ? `
        // Dynamic cloth flutter along trailing flag length (+Z in Three.js buggy space)
        float flagDist = clamp((position.z - 1.24) / 0.92, 0.0, 1.0);
        transformed.x += sin(uTime * 11.5 - flagDist * 6.5) * 0.14 * flagDist;
        transformed.y += cos(uTime * 8.2 - flagDist * 5.0) * 0.045 * flagDist;
        `
            : windStrength > 0
              ? `
        float windPhase = 0.0;
        #ifdef USE_INSTANCING
          windPhase = instanceMatrix[3].x * 0.071 + instanceMatrix[3].z * 0.053;
        #endif
        float windWeight = max(position.y, 0.0);
        transformed.x += sin(uTime * 1.45 + windPhase + position.y * 0.7) * ${windStrength.toFixed(4)} * windWeight;
        transformed.z += cos(uTime * 1.1 + windPhase) * ${(windStrength * 0.6).toFixed(4)} * windWeight;
        `
              : ''
        }
        `,
      )
      .replace(
        '#include <worldpos_vertex>',
        `
        #include <worldpos_vertex>
        vec4 hWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          hWp = instanceMatrix * hWp;
        #endif
        hWp = modelMatrix * hWp;
        vHorizonWorldPos = hWp.xyz;
        mat3 hNormMat = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          hNormMat = hNormMat * mat3(instanceMatrix);
        #endif
        vHorizonWorldNormal = normalize(hNormMat * objectNormal);
        `,
      );

    shader.fragmentShader = `
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform vec3 uSssColor;
      uniform float uDaylight;
      uniform float uWaterLevel;
      uniform float uVolumetricDensity;
      uniform float uSssIntensity;
      varying vec3 vHorizonWorldPos;
      varying vec3 vHorizonWorldNormal;
      ${shader.fragmentShader}
    `
      .replace(
        '#include <emissivemap_fragment>',
        `
        #include <emissivemap_fragment>
        // 6. Subsurface Scattering: backlit translucency through flags & foliage
        vec3 hViewDir = normalize(cameraPosition - vHorizonWorldPos);
        vec3 hN = normalize(vHorizonWorldNormal);
        vec3 hBackLight = normalize(-uSunDir + hN * 0.42);
        float hBackDot = pow(clamp(dot(hViewDir, hBackLight), 0.0, 1.0), 2.8);
        float hWrap = clamp(dot(hN, normalize(uSunDir)) * 0.4 + 0.6, 0.0, 1.0);
        float hSss = (hBackDot * 0.85 + hWrap * 0.18) * ${sssStrength.toFixed(3)} * uDaylight * uSssIntensity;
        totalEmissiveRadiance += uSssColor * uSunColor * hSss;
        `,
      )
      .replace('#include <fog_fragment>', GLSL_VOLUMETRIC_FOG_CHUNK);
  };
  material.customProgramCacheKey = () => cacheTag;
  material.needsUpdate = true;
}
