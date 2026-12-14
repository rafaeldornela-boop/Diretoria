import * as THREE from 'three';

export interface CharacterAppearance {
  skinHex: string;
  hairHex: string;
  heightScale: number;
  widthScale: number;
}

export interface KitStyle {
  primaryHex: string;
  secondaryHex: string;
  shortsHex?: string;
  socksHex?: string;
  bootHex?: string;
  pattern?: 'solid' | 'stripes' | 'hoops' | 'sash' | 'suit';
}

const SKIN_TONES = [
  '#F2C6A5',
  '#E0A882',
  '#C8875B',
  '#A5663E',
  '#7A4628',
  '#522E1B',
];

const HAIR_COLORS = [
  '#151518',
  '#2B1C12',
  '#4F321E',
  '#8C5F2C',
  '#B89252',
];

export function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function getPlayerAppearance(
  playerId: string,
  strength = 75,
  pace = 75,
): CharacterAppearance {
  const h = hashString(playerId);
  const skinHex = SKIN_TONES[h % SKIN_TONES.length];
  const hairHex = HAIR_COLORS[(h >>> 4) % HAIR_COLORS.length];
  const heightNorm = ((h >>> 8) % 100) / 100; // 0..1
  const heightScale = 0.94 + heightNorm * 0.11; // ~1.70m to ~1.90m
  const buildBias = THREE.MathUtils.clamp((strength - pace) * 0.0012, -0.04, 0.05);
  const widthScale = THREE.MathUtils.clamp(0.96 + (((h >>> 16) % 100) / 100) * 0.08 + buildBias, 0.92, 1.1);
  return { skinHex, hairHex, heightScale, widthScale };
}

const kitMaterialCache = new Map<string, THREE.MeshStandardMaterial>();
const hairMaterialCache = new Map<string, THREE.MeshStandardMaterial>();
let sharedEyeMaterial: THREE.MeshStandardMaterial | null = null;

export function getSharedEyeMaterial(): THREE.MeshStandardMaterial {
  if (!sharedEyeMaterial) {
    sharedEyeMaterial = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.25,
      metalness: 0.1,
    });
  }
  return sharedEyeMaterial;
}

export function getSharedHairMaterial(hairHex: string): THREE.MeshStandardMaterial {
  const existing = hairMaterialCache.get(hairHex);
  if (existing) return existing;
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(hairHex),
    roughness: 0.85,
    metalness: 0.02,
  });
  hairMaterialCache.set(hairHex, mat);
  return mat;
}

/**
 * Creates or reuses a MeshStandardMaterial with a rest-pose tri-zone shader
 * that maps jersey, collar, sleeves, shorts, socks, boots, and skin tone
 * cleanly onto the Universal Base Character mesh in a single draw call.
 */
export function getSharedKitMaterial(
  kit: KitStyle,
  skinHex: string,
): THREE.MeshStandardMaterial {
  const pattern = kit.pattern || 'solid';
  const shortsHex = kit.shortsHex || kit.secondaryHex;
  const socksHex = kit.socksHex || kit.primaryHex;
  const bootHex = kit.bootHex || '#111827';
  const key = `${kit.primaryHex}|${kit.secondaryHex}|${shortsHex}|${socksHex}|${bootHex}|${skinHex}|${pattern}`;

  const cached = kitMaterialCache.get(key);
  if (cached) return cached;

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: pattern === 'suit' ? 0.68 : 0.72,
    metalness: 0.04,
  });

  const cPrimary = new THREE.Color(kit.primaryHex);
  const cSecondary = new THREE.Color(kit.secondaryHex);
  const cShorts = new THREE.Color(shortsHex);
  const cSocks = new THREE.Color(socksHex);
  const cSkin = new THREE.Color(skinHex);
  const cBoot = new THREE.Color(bootHex);
  const patternMode =
    pattern === 'stripes' ? 1 : pattern === 'hoops' ? 2 : pattern === 'sash' ? 3 : pattern === 'suit' ? 4 : 0;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPrimary = { value: cPrimary };
    shader.uniforms.uSecondary = { value: cSecondary };
    shader.uniforms.uShorts = { value: cShorts };
    shader.uniforms.uSocks = { value: cSocks };
    shader.uniforms.uSkin = { value: cSkin };
    shader.uniforms.uBoot = { value: cBoot };
    shader.uniforms.uPattern = { value: patternMode };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vRestPos;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vRestPos = position;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vRestPos;
uniform vec3 uPrimary;
uniform vec3 uSecondary;
uniform vec3 uShorts;
uniform vec3 uSocks;
uniform vec3 uSkin;
uniform vec3 uBoot;
uniform int uPattern;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec3 zoneColor = uSkin;
float y = vRestPos.y;
float ax = abs(vRestPos.x);

if (uPattern == 4) {
  // Coach / Staff suit
  if (y <= 0.13) {
    zoneColor = uBoot;
  } else if (y < 0.94) {
    zoneColor = uShorts;
  } else if (y < 1.44 && ax < 0.72) {
    zoneColor = (ax < 0.09 && y > 1.24) ? uSecondary : uPrimary;
  } else {
    zoneColor = uSkin;
  }
} else {
  // Footballer / GK / Referee kit
  if (y <= 0.13) {
    zoneColor = uBoot;
  } else if (y < 0.43) {
    // Socks with secondary top band
    zoneColor = (y > 0.39) ? uSecondary : uSocks;
  } else if (y < 0.57) {
    // Knees / lower thigh skin
    zoneColor = uSkin;
  } else if (y < 0.94) {
    // Shorts with subtle side trim
    zoneColor = uShorts;
  } else if (y < 1.45 && ax < 0.41) {
    // Jersey torso + short sleeves
    zoneColor = uPrimary;
    if (y > 1.40 || ax > 0.37) {
      zoneColor = uSecondary;
    } else if (uPattern == 1 && mod(floor((vRestPos.x + 1.0) * 18.0), 2.0) < 0.5) {
      zoneColor = uSecondary;
    } else if (uPattern == 2 && mod(floor(y * 14.0), 2.0) < 0.5) {
      zoneColor = uSecondary;
    } else if (uPattern == 3 && abs((vRestPos.x * 1.4 + (y - 1.18))) < 0.08) {
      zoneColor = uSecondary;
    }
  } else {
    // Head, neck, forearms, hands
    zoneColor = uSkin;
  }
}
diffuseColor.rgb *= zoneColor;`,
      );
  };
  mat.customProgramCacheKey = () => `kit_shader_${pattern}`;

  kitMaterialCache.set(key, mat);
  return mat;
}
