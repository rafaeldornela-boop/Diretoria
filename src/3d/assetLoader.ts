import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import {
  buildFootballActionClips,
  CharacterAnimator,
  FootballActionClipName,
} from './footballAnimations';
import {
  CharacterAppearance,
  getSharedEyeMaterial,
  getSharedHairMaterial,
  getSharedKitMaterial,
  KitStyle,
} from './kitMaterials';

const TARGET_TO_SOURCE_BONE: Record<string, string> = {
  root: 'root',
  pelvis: 'DEF-hips',
  spine_01: 'DEF-spine.001',
  spine_02: 'DEF-spine.002',
  spine_03: 'DEF-spine.003',
  neck_01: 'DEF-neck',
  Head: 'DEF-head',
  clavicle_l: 'DEF-shoulder.L',
  upperarm_l: 'DEF-upper_arm.L',
  lowerarm_l: 'DEF-forearm.L',
  hand_l: 'DEF-hand.L',
  clavicle_r: 'DEF-shoulder.R',
  upperarm_r: 'DEF-upper_arm.R',
  lowerarm_r: 'DEF-forearm.R',
  hand_r: 'DEF-hand.R',
  thigh_l: 'DEF-thigh.L',
  calf_l: 'DEF-shin.L',
  foot_l: 'DEF-foot.L',
  ball_l: 'DEF-toe.L',
  thigh_r: 'DEF-thigh.R',
  calf_r: 'DEF-shin.R',
  foot_r: 'DEF-foot.R',
  ball_r: 'DEF-toe.R',
};

const UAL_CLIP_MAP: Array<[string, FootballActionClipName]> = [
  ['Idle_Loop', 'idle'],
  ['Walk_Loop', 'walk'],
  ['Jog_Fwd_Loop', 'jog'],
  ['Sprint_Loop', 'sprint'],
  ['Dance_Loop', 'celebrate'],
  ['Sitting_Idle_Loop', 'sit'],
  ['Crouch_Idle_Loop', 'crouch'],
];

export interface LoadedCharacterAssets {
  baseScene: THREE.Group;
  clips: Partial<Record<FootballActionClipName, THREE.AnimationClip>>;
}

let cachedPromise: Promise<LoadedCharacterAssets> | null = null;

function findFirstSkinnedMesh(root: THREE.Object3D): THREE.SkinnedMesh | null {
  let found: THREE.SkinnedMesh | null = null;
  root.traverse((obj) => {
    if (!found && (obj as THREE.SkinnedMesh).isSkinnedMesh) {
      found = obj as THREE.SkinnedMesh;
    }
  });
  return found;
}

/**
 * Loads the CC0 Universal Base Character and Universal Animation Library once,
 * retargets locomotion/idle/celebration clips onto the character skeleton, and
 * merges them with synthesized football action clips.
 */
export function loadCharacterAssets(): Promise<LoadedCharacterAssets> {
  if (cachedPromise) return cachedPromise;

  const loader = new GLTFLoader();
  cachedPromise = Promise.all([
    loader.loadAsync('/assets/models/player_male.glb'),
    loader.loadAsync('/assets/models/player_anims.glb'),
  ]).then(([charGltf, animsGltf]) => {
    const baseScene = charGltf.scene;
    baseScene.updateMatrixWorld(true);
    animsGltf.scene.updateMatrixWorld(true);

    const validBoneNames = new Set<string>();
    baseScene.traverse((obj) => {
      if ((obj as THREE.Bone).isBone && obj.name) {
        validBoneNames.add(obj.name);
      }
    });

    const targetMesh = findFirstSkinnedMesh(baseScene);
    const sourceMesh = findFirstSkinnedMesh(animsGltf.scene);
    const clips: Partial<Record<FootballActionClipName, THREE.AnimationClip>> = {};

    if (targetMesh && sourceMesh) {
      for (const [ualName, gameName] of UAL_CLIP_MAP) {
        const srcClip = animsGltf.animations.find((c) => c.name === ualName);
        if (!srcClip) continue;
        try {
          const retargeted = SkeletonUtils.retargetClip(targetMesh, sourceMesh, srcClip, {
            names: TARGET_TO_SOURCE_BONE,
            hip: 'pelvis',
            preserveHipPosition: false,
            useFirstFramePosition: false,
          });
          // Normalize `.bones[boneName].prop` -> `boneName.prop` so AnimationMixer on the
          // cloned scene Group binds directly to shared Bone nodes (fixing PropertyBinding errors),
          // and strip translation tracks so Match3DView controls world position cleanly.
          const normalizedTracks: THREE.KeyframeTrack[] = [];
          for (const track of retargeted.tracks) {
            const boneMatch = track.name.match(/\.bones\[([^\]]+)\]\.(.+)$/);
            const boneName = boneMatch ? boneMatch[1] : track.name.split('.')[0];
            const propName = boneMatch ? boneMatch[2] : track.name.split('.').slice(1).join('.');
            if (!boneName || !propName) continue;
            if (propName === 'position') continue;
            if (validBoneNames.size > 0 && !validBoneNames.has(boneName)) continue;
            track.name = `${boneName}.${propName}`;
            normalizedTracks.push(track);
          }
          retargeted.tracks = normalizedTracks;
          retargeted.name = gameName;
          clips[gameName] = retargeted;
        } catch {
          // Fallback silently if a clip cannot be retargeted
        }
      }
    }

    const footballClips = buildFootballActionClips();
    const filterValidTracks = (clip: THREE.AnimationClip): THREE.AnimationClip => {
      if (validBoneNames.size === 0) return clip;
      clip.tracks = clip.tracks.filter((t) => validBoneNames.has(t.name.split('.')[0]));
      return clip;
    };
    clips.pass = filterValidTracks(footballClips.pass);
    clips.kick = filterValidTracks(footballClips.kick);
    clips.header = filterValidTracks(footballClips.header);
    clips.tackle = filterValidTracks(footballClips.tackle);
    clips.gk_save = filterValidTracks(footballClips.gk_save);

    return { baseScene, clips };
  }).catch((err) => {
    cachedPromise = null;
    throw err;
  });

  return cachedPromise;
}

export interface SpawnedCharacter {
  root: THREE.Group;
  animator: CharacterAnimator;
}

export function spawnCharacterInstance(
  assets: LoadedCharacterAssets,
  kit: KitStyle,
  appearance: CharacterAppearance,
  castShadow: boolean,
  initialClip: FootballActionClipName = 'idle',
): SpawnedCharacter {
  const cloned = SkeletonUtils.clone(assets.baseScene) as THREE.Group;
  cloned.scale.set(appearance.widthScale, appearance.heightScale, appearance.widthScale);

  const kitMat = getSharedKitMaterial(kit, appearance.skinHex);
  const hairMat = getSharedHairMaterial(appearance.hairHex);
  const eyeMat = getSharedEyeMaterial();

  cloned.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;

    const matName = Array.isArray(mesh.material)
      ? mesh.material[0]?.name || ''
      : (mesh.material as THREE.Material)?.name || '';

    if (matName.includes('Hair') || mesh.name === 'Face') {
      mesh.material = hairMat;
    } else if (matName.includes('Eyes') || mesh.name === 'Face.001') {
      mesh.material = eyeMat;
    } else {
      mesh.material = kitMat;
    }
  });

  const animator = new CharacterAnimator(cloned, assets.clips, initialClip);
  return { root: cloned, animator };
}
