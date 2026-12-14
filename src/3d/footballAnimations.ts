import * as THREE from 'three';

export type FootballActionClipName =
  | 'idle'
  | 'walk'
  | 'jog'
  | 'sprint'
  | 'pass'
  | 'kick'
  | 'header'
  | 'tackle'
  | 'gk_save'
  | 'celebrate'
  | 'sit'
  | 'crouch';

function makeEulerTrack(
  boneName: string,
  times: number[],
  eulersDeg: Array<[number, number, number]>,
): THREE.QuaternionKeyframeTrack {
  const values: number[] = [];
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  for (const [rx, ry, rz] of eulersDeg) {
    e.set(
      THREE.MathUtils.degToRad(rx),
      THREE.MathUtils.degToRad(ry),
      THREE.MathUtils.degToRad(rz),
      'XYZ',
    );
    q.setFromEuler(e);
    values.push(q.x, q.y, q.z, q.w);
  }
  return new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, times, values);
}

/**
 * Synthesizes football-specific skeletal AnimationClips targeting the
 * Universal Base Character bone hierarchy (pelvis, spine_01..03, Head,
 * upperarm_l/r, lowerarm_l/r, thigh_l/r, calf_l/r, foot_l/r).
 */
export function buildFootballActionClips(): Record<
  'pass' | 'kick' | 'header' | 'tackle' | 'gk_save',
  THREE.AnimationClip
> {
  // 1. Short/medium pass (0.55s)
  const passClip = new THREE.AnimationClip('pass', 0.55, [
    makeEulerTrack('spine_01', [0, 0.2, 0.4, 0.55], [
      [0, 0, 0],
      [8, -12, 0],
      [12, 16, 0],
      [0, 0, 0],
    ]),
    makeEulerTrack('thigh_r', [0, 0.18, 0.35, 0.55], [
      [0, 0, 0],
      [32, 0, -10],
      [-45, 12, -8],
      [0, 0, 0],
    ]),
    makeEulerTrack('calf_r', [0, 0.18, 0.35, 0.55], [
      [0, 0, 0],
      [48, 0, 0],
      [10, 0, 0],
      [0, 0, 0],
    ]),
    makeEulerTrack('thigh_l', [0, 0.25, 0.55], [
      [0, 0, 0],
      [-15, 0, 6],
      [0, 0, 0],
    ]),
    makeEulerTrack('upperarm_l', [0, 0.22, 0.55], [
      [0, 0, 15],
      [-25, 0, 35],
      [0, 0, 15],
    ]),
    makeEulerTrack('upperarm_r', [0, 0.22, 0.55], [
      [0, 0, -15],
      [20, 0, -32],
      [0, 0, -15],
    ]),
  ]);

  // 2. Power shot / kick (0.65s)
  const kickClip = new THREE.AnimationClip('kick', 0.65, [
    makeEulerTrack('spine_01', [0, 0.22, 0.42, 0.65], [
      [0, 0, 0],
      [-14, -22, -6],
      [22, 26, 8],
      [0, 0, 0],
    ]),
    makeEulerTrack('thigh_r', [0, 0.22, 0.42, 0.65], [
      [0, 0, 0],
      [58, 0, -8],
      [-76, 8, -5],
      [0, 0, 0],
    ]),
    makeEulerTrack('calf_r', [0, 0.22, 0.42, 0.65], [
      [0, 0, 0],
      [78, 0, 0],
      [8, 0, 0],
      [0, 0, 0],
    ]),
    makeEulerTrack('thigh_l', [0, 0.3, 0.65], [
      [0, 0, 0],
      [-22, 0, 8],
      [0, 0, 0],
    ]),
    makeEulerTrack('upperarm_l', [0, 0.25, 0.45, 0.65], [
      [0, 0, 15],
      [-45, 0, 55],
      [30, 0, 30],
      [0, 0, 15],
    ]),
    makeEulerTrack('upperarm_r', [0, 0.25, 0.45, 0.65], [
      [0, 0, -15],
      [35, 0, -45],
      [-35, 0, -25],
      [0, 0, -15],
    ]),
  ]);

  // 3. Header (0.60s)
  const headerClip = new THREE.AnimationClip('header', 0.6, [
    makeEulerTrack('spine_01', [0, 0.2, 0.36, 0.6], [
      [0, 0, 0],
      [-22, 0, 0],
      [28, 0, 0],
      [0, 0, 0],
    ]),
    makeEulerTrack('Head', [0, 0.2, 0.36, 0.6], [
      [0, 0, 0],
      [-25, 0, 0],
      [32, 0, 0],
      [0, 0, 0],
    ]),
    makeEulerTrack('thigh_l', [0, 0.25, 0.6], [
      [0, 0, 0],
      [-28, 0, 0],
      [0, 0, 0],
    ]),
    makeEulerTrack('thigh_r', [0, 0.25, 0.6], [
      [0, 0, 0],
      [-28, 0, 0],
      [0, 0, 0],
    ]),
    makeEulerTrack('calf_l', [0, 0.25, 0.6], [
      [0, 0, 0],
      [40, 0, 0],
      [0, 0, 0],
    ]),
    makeEulerTrack('calf_r', [0, 0.25, 0.6], [
      [0, 0, 0],
      [40, 0, 0],
      [0, 0, 0],
    ]),
    makeEulerTrack('upperarm_l', [0, 0.25, 0.6], [
      [0, 0, 18],
      [-40, 0, 52],
      [0, 0, 18],
    ]),
    makeEulerTrack('upperarm_r', [0, 0.25, 0.6], [
      [0, 0, -18],
      [-40, 0, -52],
      [0, 0, -18],
    ]),
  ]);

  // 4. Sliding / standing tackle (0.65s)
  const tackleClip = new THREE.AnimationClip('tackle', 0.65, [
    makeEulerTrack('spine_01', [0, 0.2, 0.45, 0.65], [
      [0, 0, 0],
      [-32, 18, 0],
      [-24, 10, 0],
      [0, 0, 0],
    ]),
    makeEulerTrack('thigh_r', [0, 0.2, 0.45, 0.65], [
      [0, 0, 0],
      [-68, 0, -8],
      [-55, 0, -6],
      [0, 0, 0],
    ]),
    makeEulerTrack('thigh_l', [0, 0.2, 0.45, 0.65], [
      [0, 0, 0],
      [-18, 0, 16],
      [-12, 0, 12],
      [0, 0, 0],
    ]),
    makeEulerTrack('calf_l', [0, 0.2, 0.45, 0.65], [
      [0, 0, 0],
      [75, 0, 0],
      [60, 0, 0],
      [0, 0, 0],
    ]),
    makeEulerTrack('upperarm_l', [0, 0.25, 0.65], [
      [0, 0, 20],
      [-30, 0, 65],
      [0, 0, 20],
    ]),
    makeEulerTrack('upperarm_r', [0, 0.25, 0.65], [
      [0, 0, -20],
      [25, 0, -65],
      [0, 0, -20],
    ]),
  ]);

  // 5. Goalkeeper diving save (0.85s)
  const gkSaveClip = new THREE.AnimationClip('gk_save', 0.85, [
    makeEulerTrack('spine_01', [0, 0.28, 0.55, 0.85], [
      [0, 0, 0],
      [10, 0, 48],
      [8, 0, 42],
      [0, 0, 0],
    ]),
    makeEulerTrack('upperarm_l', [0, 0.28, 0.55, 0.85], [
      [0, 0, 20],
      [-145, 0, 25],
      [-135, 0, 20],
      [0, 0, 20],
    ]),
    makeEulerTrack('upperarm_r', [0, 0.28, 0.55, 0.85], [
      [0, 0, -20],
      [-145, 0, -25],
      [-135, 0, -20],
      [0, 0, -20],
    ]),
    makeEulerTrack('thigh_l', [0, 0.28, 0.55, 0.85], [
      [0, 0, 0],
      [-25, 0, 20],
      [-20, 0, 15],
      [0, 0, 0],
    ]),
    makeEulerTrack('thigh_r', [0, 0.28, 0.55, 0.85], [
      [0, 0, 0],
      [-12, 0, -22],
      [-10, 0, -16],
      [0, 0, 0],
    ]),
  ]);

  return {
    pass: passClip,
    kick: kickClip,
    header: headerClip,
    tackle: tackleClip,
    gk_save: gkSaveClip,
  };
}

export class CharacterAnimator {
  public mixer: THREE.AnimationMixer;
  private actions: Partial<Record<FootballActionClipName, THREE.AnimationAction>> = {};
  private currentName: FootballActionClipName = 'idle';
  private oneShotTimer = 0;

  constructor(
    root: THREE.Object3D,
    clips: Partial<Record<FootballActionClipName, THREE.AnimationClip>>,
    initialClip: FootballActionClipName = 'idle',
  ) {
    this.mixer = new THREE.AnimationMixer(root);
    for (const [key, clip] of Object.entries(clips) as Array<
      [FootballActionClipName, THREE.AnimationClip | undefined]
    >) {
      if (!clip) continue;
      const action = this.mixer.clipAction(clip);
      if (key === 'pass' || key === 'kick' || key === 'header' || key === 'tackle' || key === 'gk_save') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = false;
      } else {
        action.setLoop(THREE.LoopRepeat, Infinity);
      }
      this.actions[key] = action;
    }

    const startAction = this.actions[initialClip] || this.actions.idle;
    if (startAction) {
      startAction.play();
      this.currentName = initialClip;
    }
  }

  public triggerOneShot(name: 'pass' | 'kick' | 'header' | 'tackle' | 'gk_save' | 'celebrate', duration = 0.65) {
    const next = this.actions[name];
    if (!next) return;
    if (this.currentName !== name) {
      const prev = this.actions[this.currentName];
      next.reset();
      next.play();
      if (prev && prev !== next) {
        prev.crossFadeTo(next, 0.12, true);
      }
      this.currentName = name;
    }
    this.oneShotTimer = duration;
  }

  public update(dt: number, speedMag: number, isGk = false) {
    if (this.oneShotTimer > 0) {
      this.oneShotTimer -= dt;
      this.mixer.update(dt);
      return;
    }

    let desired: FootballActionClipName = isGk ? 'crouch' : 'idle';
    if (speedMag > 6.8) desired = 'sprint';
    else if (speedMag > 3.2) desired = 'jog';
    else if (speedMag > 0.35) desired = 'walk';

    if (!this.actions[desired]) {
      desired = speedMag > 0.35 ? 'walk' : 'idle';
    }

    if (desired !== this.currentName) {
      const prev = this.actions[this.currentName];
      const next = this.actions[desired];
      if (next) {
        next.reset();
        next.play();
        if (prev && prev !== next) {
          prev.crossFadeTo(next, 0.18, true);
        }
        this.currentName = desired;
      }
    }

    const active = this.actions[this.currentName];
    if (active && (desired === 'walk' || desired === 'jog' || desired === 'sprint')) {
      active.timeScale = THREE.MathUtils.clamp(speedMag / (desired === 'sprint' ? 7.5 : desired === 'jog' ? 4.8 : 2.2), 0.75, 1.45);
    } else if (active) {
      active.timeScale = 1;
    }

    this.mixer.update(dt);
  }

  public dispose() {
    this.mixer.stopAllAction();
  }
}
