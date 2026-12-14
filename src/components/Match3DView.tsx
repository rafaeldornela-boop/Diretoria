import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Activity,
  Camera,
  CheckCircle2,
  FastForward,
  Pause,
  Play,
  RefreshCw,
  Shield,
  Sliders,
  Zap,
} from 'lucide-react';
import {
  Club,
  FormationKey,
  Mentality,
  Player,
  PressingStyle,
  TacticsConfig,
} from '../types/game';
import { LiveMatchEngine, LiveMatchSnapshot } from '../engine/liveMatchEngine';
import { computeTacticalMetrics, FORMATION_SLOTS } from '../engine/tacticsEngine';
import { loadCharacterAssets, spawnCharacterInstance } from '../3d/assetLoader';
import { CharacterAnimator } from '../3d/footballAnimations';
import { getPlayerAppearance, hashString, KitStyle } from '../3d/kitMaterials';
import { buildStadiumEnvironment } from '../3d/stadiumBuilder';
import { ClubCrest } from './ClubCrest';

interface Match3DViewProps {
  homeClub: Club;
  awayClub: Club;
  userClubId: string;
  competitionLabel?: string;
  players: Record<string, Player>;
  onMatchFinish: (result: ReturnType<LiveMatchEngine['finalizeMatchResult']>) => void;
  onUpdateUserTactics: (tactics: TacticsConfig) => void;
}

type CameraPreset = 'broadcast' | 'tactical' | 'behind_goal' | 'touchline';

// Module-scope reusable scratch objects (Zero-GC render loop)
const _camTargetPos = new THREE.Vector3();
const _camLookTarget = new THREE.Vector3();
const _dummyMatrix = new THREE.Matrix4();
const _dummyColor = new THREE.Color();

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createPitchTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 680;
  const ctx = canvas.getContext('2d')!;

  // Mowed grass stripes (18 bands)
  const stripeCount = 18;
  const stripeW = canvas.width / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#1F6A36' : '#24763D';
    ctx.fillRect(i * stripeW, 0, stripeW + 1, canvas.height);
  }

  // Subtle organic turf grain
  ctx.fillStyle = 'rgba(255,255,255,0.025)';
  for (let i = 0; i < 4500; i++) {
    const gx = (i * 7919) % canvas.width;
    const gy = (i * 6271) % canvas.height;
    ctx.fillRect(gx, gy, 2, 2);
  }

  // Crisp chalk pitch markings
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.92)';
  ctx.lineWidth = 4;

  const padX = 32;
  const padY = 26;
  const fw = canvas.width - padX * 2;
  const fh = canvas.height - padY * 2;

  // Outer touchlines
  ctx.strokeRect(padX, padY, fw, fh);

  // Halfway line & center circle
  ctx.beginPath();
  ctx.moveTo(canvas.width / 2, padY);
  ctx.lineTo(canvas.width / 2, padY + fh);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(canvas.width / 2, canvas.height / 2, 78, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#F8FAFC';
  ctx.beginPath();
  ctx.arc(canvas.width / 2, canvas.height / 2, 5, 0, Math.PI * 2);
  ctx.fill();

  // Penalty boxes & 6-yard boxes
  const boxW = 142;
  const boxH = 340;
  const sixW = 48;
  const sixH = 156;
  const cy = canvas.height / 2;

  // Left
  ctx.strokeRect(padX, cy - boxH / 2, boxW, boxH);
  ctx.strokeRect(padX, cy - sixH / 2, sixW, sixH);
  ctx.beginPath();
  ctx.arc(padX + 98, cy, 74, -0.68, 0.68);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(padX + 98, cy, 4, 0, Math.PI * 2);
  ctx.fill();

  // Right
  ctx.strokeRect(padX + fw - boxW, cy - boxH / 2, boxW, boxH);
  ctx.strokeRect(padX + fw - sixW, cy - sixH / 2, sixW, sixH);
  ctx.beginPath();
  ctx.arc(padX + fw - 98, cy, 74, Math.PI - 0.68, Math.PI + 0.68);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(padX + fw - 98, cy, 4, 0, Math.PI * 2);
  ctx.fill();

  // Corner arcs
  const cr = 14;
  ctx.beginPath();
  ctx.arc(padX, padY, cr, 0, Math.PI / 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(padX + fw, padY, cr, Math.PI / 2, Math.PI);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(padX + fw, padY + fh, cr, Math.PI, Math.PI * 1.5);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(padX, padY + fh, cr, Math.PI * 1.5, Math.PI * 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBallTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#1E293B';
  for (let x = 16; x < 256; x += 48) {
    for (let y = 16; y < 128; y += 48) {
      ctx.beginPath();
      ctx.arc(x, y, 11, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildCompositeGoal(side: -1 | 1): THREE.Group {
  const group = new THREE.Group();
  const postMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.25,
    metalness: 0.45,
  });
  const netMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.8,
    metalness: 0.0,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    wireframe: true,
  });

  const postGeo = new THREE.CylinderGeometry(0.08, 0.08, 2.44, 10);
  const crossGeo = new THREE.CylinderGeometry(0.08, 0.08, 7.32, 10);
  const backSupportGeo = new THREE.CylinderGeometry(0.05, 0.05, 2.2, 8);

  const leftPost = new THREE.Mesh(postGeo, postMat);
  leftPost.position.set(0, 1.22, -3.66);
  const rightPost = new THREE.Mesh(postGeo, postMat);
  rightPost.position.set(0, 1.22, 3.66);

  const crossbar = new THREE.Mesh(crossGeo, postMat);
  crossbar.rotation.x = Math.PI / 2;
  crossbar.position.set(0, 2.44, 0);

  const backTop = new THREE.Mesh(crossGeo, postMat);
  backTop.rotation.x = Math.PI / 2;
  backTop.position.set(side * 2.0, 2.35, 0);

  const backLeft = new THREE.Mesh(backSupportGeo, postMat);
  backLeft.rotation.z = side * 0.68;
  backLeft.position.set(side * 1.0, 1.2, -3.66);

  const backRight = new THREE.Mesh(backSupportGeo, postMat);
  backRight.rotation.z = side * 0.68;
  backRight.position.set(side * 1.0, 1.2, 3.66);

  const netBack = new THREE.Mesh(new THREE.PlaneGeometry(7.32, 2.44, 14, 6), netMat);
  netBack.rotation.y = Math.PI / 2;
  netBack.position.set(side * 2.0, 1.22, 0);

  const netTop = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 7.32, 4, 14), netMat);
  netTop.rotation.x = Math.PI / 2;
  netTop.position.set(side * 1.0, 2.4, 0);

  group.add(leftPost, rightPost, crossbar, backTop, backLeft, backRight, netBack, netTop);
  group.position.set(side * 52.5, 0, 0);
  return group;
}

function buildCompositePlayerMesh(
  primaryHex: string,
  secondaryHex: string,
  isGk: boolean,
): {
  group: THREE.Group;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  possessionRing: THREE.Mesh;
} {
  const group = new THREE.Group();

  const kitColor = isGk ? '#F59E0B' : primaryHex;
  const trimColor = isGk ? '#111827' : secondaryHex;

  const jerseyMat = new THREE.MeshStandardMaterial({
    color: kitColor,
    roughness: 0.72,
    metalness: 0.05,
  });
  const shortsMat = new THREE.MeshStandardMaterial({
    color: trimColor,
    roughness: 0.78,
    metalness: 0.02,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: '#D6A37C',
    roughness: 0.65,
    metalness: 0.02,
  });
  const bootMat = new THREE.MeshStandardMaterial({
    color: '#111827',
    roughness: 0.35,
    metalness: 0.25,
  });

  // Contact shadow disc
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x050a08,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
  });
  const shadowDisc = new THREE.Mesh(new THREE.CircleGeometry(0.62, 16), shadowMat);
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.02;

  // Possession highlight ring
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x10b981,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const possessionRing = new THREE.Mesh(new THREE.RingGeometry(0.68, 0.88, 24), ringMat);
  possessionRing.rotation.x = -Math.PI / 2;
  possessionRing.position.y = 0.03;
  possessionRing.visible = false;

  // Legs (pivoted near hip y=0.72)
  const legGeo = new THREE.CylinderGeometry(0.11, 0.09, 0.72, 8);
  const leftLeg = new THREE.Mesh(legGeo, shortsMat);
  leftLeg.position.set(0, 0.38, -0.16);
  const rightLeg = new THREE.Mesh(legGeo, shortsMat);
  rightLeg.position.set(0, 0.38, 0.16);

  // Boots
  const bootGeo = new THREE.BoxGeometry(0.26, 0.12, 0.16);
  const leftBoot = new THREE.Mesh(bootGeo, bootMat);
  leftBoot.position.set(0.05, -0.32, 0);
  leftLeg.add(leftBoot);
  const rightBoot = new THREE.Mesh(bootGeo, bootMat);
  rightBoot.position.set(0.05, -0.32, 0);
  rightLeg.add(rightBoot);

  // Torso (jersey + shoulder stripe)
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.72, 0.56), jerseyMat);
  torso.position.y = 1.08;
  torso.castShadow = true;

  const shoulderTrim = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.14, 0.58), shortsMat);
  shoulderTrim.position.y = 1.38;

  // Head + hair cap
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.21, 12, 10), skinMat);
  head.position.y = 1.66;
  head.castShadow = true;

  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.215, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.52),
    bootMat,
  );
  hair.position.y = 1.68;

  group.add(shadowDisc, possessionRing, leftLeg, rightLeg, torso, shoulderTrim, head, hair);
  return { group, leftLeg, rightLeg, possessionRing };
}

function buildFloodlightTower(x: number, z: number): THREE.Group {
  const g = new THREE.Group();
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.45,
    metalness: 0.7,
  });
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfff7ed,
    emissiveIntensity: 1.8,
    roughness: 0.2,
  });

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.8, 32, 8), steelMat);
  mast.position.y = 16;

  const headFrame = new THREE.Mesh(new THREE.BoxGeometry(1.4, 3.2, 7.5), steelMat);
  headFrame.position.y = 32;

  const lampPanel = new THREE.Mesh(new THREE.BoxGeometry(0.3, 2.6, 6.8), lampMat);
  lampPanel.position.set(x > 0 ? -0.7 : 0.7, 32, 0);

  g.add(mast, headFrame, lampPanel);
  g.position.set(x, 0, z);
  g.lookAt(0, 0, 0);
  return g;
}

export const Match3DView: React.FC<Match3DViewProps> = ({
  homeClub,
  awayClub,
  userClubId,
  competitionLabel,
  players,
  onMatchFinish,
  onUpdateUserTactics,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<LiveMatchEngine | null>(null);
  const speedRef = useRef<number>(2);
  const pausedRef = useRef<boolean>(false);
  const camPresetRef = useRef<CameraPreset>('broadcast');
  const finishReportedRef = useRef<boolean>(false);

  // Initialize engine once for this match
  if (!engineRef.current) {
    engineRef.current = new LiveMatchEngine(homeClub, awayClub, players, userClubId);
  }

  const [snapshot, setSnapshot] = useState<LiveMatchSnapshot>(() =>
    structuredClone(engineRef.current!.state),
  );
  const [speed, setSpeed] = useState<number>(2);
  const [paused, setPaused] = useState<boolean>(false);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('broadcast');
  const [dockTab, setDockTab] = useState<'analytics' | 'tactics' | 'subs' | 'events'>('analytics');
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);
  const [selectedOutId, setSelectedOutId] = useState<string>('');

  const userClub = homeClub.id === userClubId ? homeClub : awayClub;
  const [liveTactics, setLiveTactics] = useState<TacticsConfig>(() =>
    structuredClone(userClub.tactics),
  );

  const liveMetrics = useMemo(
    () => computeTacticalMetrics(liveTactics, players),
    [liveTactics, players],
  );

  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    camPresetRef.current = cameraPreset;
  }, [cameraPreset]);

  // Mount Three.js 3D Stadium & Simulation Loop once
  useEffect(() => {
    const container = mountRef.current;
    const engine = engineRef.current;
    if (!container || !engine) return;

    const isSoftwareGl = detectSoftwareGl();
    const width = container.clientWidth || 1200;
    const height = container.clientHeight || 680;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x09111a);
    scene.fog = new THREE.FogExp2(0x09111a, 0.0042);

    const camera = new THREE.PerspectiveCamera(44, width / height, 0.5, 420);
    camera.position.set(0, 38, 62);
    camera.lookAt(0, 0, 0);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.dataset.testid = 'match-3d-canvas';

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // Studio / Stadium Environment Map
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // Warm Key Sun/Floodlight + Cool Sky/Ground Hemisphere Fill
    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.72);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1d6, 1.85);
    keyLight.position.set(42, 65, 38);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.width = 1024;
      keyLight.shadow.mapSize.height = 1024;
      keyLight.shadow.camera.left = -62;
      keyLight.shadow.camera.right = 62;
      keyLight.shadow.camera.top = 42;
      keyLight.shadow.camera.bottom = -42;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xbae6fd, 0.65);
    rimLight.position.set(-48, 35, -45);
    scene.add(rimLight);

    const stadium = buildStadiumEnvironment(
      scene,
      homeClub,
      awayClub,
      competitionLabel,
      isSoftwareGl,
      renderer.capabilities.getMaxAnisotropy(),
    );

    // Football Mesh + Ground Shadow
    const ballTex = createBallTexture();
    const ballMat = new THREE.MeshStandardMaterial({
      map: ballTex,
      color: 0xffffff,
      roughness: 0.35,
      metalness: 0.08,
    });
    const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 14), ballMat);
    ballMesh.castShadow = true;
    scene.add(ballMesh);

    const ballShadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.32, 16),
      new THREE.MeshBasicMaterial({
        color: 0x040705,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
      }),
    );
    ballShadow.rotation.x = -Math.PI / 2;
    ballShadow.position.y = 0.025;
    scene.add(ballShadow);

    // 22 Player Meshes (instant lightweight placeholder -> upgraded seamlessly to rigged GLB humanoids)
    type PlayerVisualNode = {
      group: THREE.Group;
      fallbackRoot: THREE.Group;
      leftLeg: THREE.Mesh;
      rightLeg: THREE.Mesh;
      possessionRing: THREE.Mesh;
      animator?: CharacterAnimator;
      lastAction?: string;
    };

    const getClubKit = (club: Club, isGk: boolean, isHome: boolean): KitStyle => {
      if (isGk) {
        return isHome
          ? { primaryHex: '#F59E0B', secondaryHex: '#111827', shortsHex: '#111827', socksHex: '#F59E0B', pattern: 'solid' }
          : { primaryHex: '#06B6D4', secondaryHex: '#0F172A', shortsHex: '#0F172A', socksHex: '#06B6D4', pattern: 'solid' };
      }
      const patterns: Array<KitStyle['pattern']> = ['solid', 'stripes', 'hoops', 'sash'];
      const pattern = patterns[hashString(club.id) % patterns.length];
      return {
        primaryHex: club.primaryColor,
        secondaryHex: club.secondaryColor,
        shortsHex: club.secondaryColor,
        socksHex: club.primaryColor,
        pattern,
      };
    };

    const createPlayerNode = (club: Club, isGk: boolean, isHome: boolean): PlayerVisualNode => {
      const built = buildCompositePlayerMesh(club.primaryColor, club.secondaryColor, isGk);
      const fallbackRoot = new THREE.Group();
      // Move limbs into fallbackRoot while keeping shadowDisc & possessionRing on main group
      const toMove = built.group.children.slice(2);
      toMove.forEach((child) => fallbackRoot.add(child));
      built.group.add(fallbackRoot);
      scene.add(built.group);
      return {
        group: built.group,
        fallbackRoot,
        leftLeg: built.leftLeg,
        rightLeg: built.rightLeg,
        possessionRing: built.possessionRing,
      };
    };

    const homeMeshes: PlayerVisualNode[] = engine.state.homeActors.map((actor) =>
      createPlayerNode(homeClub, actor.isGk, true),
    );
    const awayMeshes: PlayerVisualNode[] = engine.state.awayActors.map((actor) =>
      createPlayerNode(awayClub, actor.isGk, false),
    );

    type OfficialNode = {
      root: THREE.Group;
      animator: CharacterAnimator;
      x: number;
      z: number;
      role: 'referee' | 'linesman_top' | 'linesman_bottom' | 'coach' | 'staff';
    };
    const officialNodes: OfficialNode[] = [];

    // Load rigged CC0 GLB humanoid & retargeted animations on demand
    loadCharacterAssets()
      .then((assets) => {
        if (disposed) return;
        const upgradeTeam = (
          actors: typeof engine.state.homeActors,
          meshes: PlayerVisualNode[],
          club: Club,
          isHome: boolean,
        ) => {
          for (let i = 0; i < actors.length; i++) {
            const actor = actors[i];
            const node = meshes[i];
            const pData = players[actor.playerId];
            const appearance = getPlayerAppearance(
              actor.playerId,
              pData?.attributes.strength ?? 75,
              pData?.attributes.pace ?? 75,
            );
            const kit = getClubKit(club, actor.isGk, isHome);
            const spawned = spawnCharacterInstance(
              assets,
              kit,
              appearance,
              !isSoftwareGl,
              actor.isGk ? 'crouch' : 'idle',
            );
            node.fallbackRoot.visible = false;
            node.group.add(spawned.root);
            node.animator = spawned.animator;
          }
        };
        upgradeTeam(engine.state.homeActors, homeMeshes, homeClub, true);
        upgradeTeam(engine.state.awayActors, awayMeshes, awayClub, false);

        // Spawn Referee & 2 Assistant Referees (Linesmen)
        const refKit: KitStyle = {
          primaryHex: '#FACC15',
          secondaryHex: '#111827',
          shortsHex: '#111827',
          socksHex: '#111827',
          pattern: 'solid',
        };
        const refSpawn = spawnCharacterInstance(assets, refKit, getPlayerAppearance('ref_main', 70, 78), !isSoftwareGl, 'idle');
        refSpawn.root.position.set(0, 0, -10);
        scene.add(refSpawn.root);
        officialNodes.push({ root: refSpawn.root, animator: refSpawn.animator, x: 0, z: -10, role: 'referee' });

        const line1 = spawnCharacterInstance(assets, refKit, getPlayerAppearance('ref_line1', 68, 76), !isSoftwareGl, 'idle');
        line1.root.position.set(-22, 0, -35.2);
        scene.add(line1.root);
        officialNodes.push({ root: line1.root, animator: line1.animator, x: -22, z: -35.2, role: 'linesman_top' });

        const line2 = spawnCharacterInstance(assets, refKit, getPlayerAppearance('ref_line2', 68, 76), !isSoftwareGl, 'idle');
        line2.root.position.set(22, 0, 35.2);
        scene.add(line2.root);
        officialNodes.push({ root: line2.root, animator: line2.animator, x: 22, z: 35.2, role: 'linesman_bottom' });

        // Spawn Head Coaches & Bench Staff in technical areas
        const homeCoachKit: KitStyle = { primaryHex: '#0F172A', secondaryHex: homeClub.primaryColor, shortsHex: '#0F172A', pattern: 'suit' };
        const awayCoachKit: KitStyle = { primaryHex: '#1E293B', secondaryHex: awayClub.primaryColor, shortsHex: '#1E293B', pattern: 'suit' };

        const hc = spawnCharacterInstance(assets, homeCoachKit, getPlayerAppearance('coach_home', 75, 60), !isSoftwareGl, 'idle');
        hc.root.position.set(-16, 0, 35.5);
        hc.root.rotation.y = Math.PI;
        scene.add(hc.root);
        officialNodes.push({ root: hc.root, animator: hc.animator, x: -16, z: 35.5, role: 'coach' });

        const ac = spawnCharacterInstance(assets, awayCoachKit, getPlayerAppearance('coach_away', 75, 60), !isSoftwareGl, 'idle');
        ac.root.position.set(16, 0, 35.5);
        ac.root.rotation.y = Math.PI;
        scene.add(ac.root);
        officialNodes.push({ root: ac.root, animator: ac.animator, x: 16, z: 35.5, role: 'coach' });

        const hs = spawnCharacterInstance(assets, getClubKit(homeClub, false, true), getPlayerAppearance('staff_home', 70, 65), !isSoftwareGl, 'sit');
        hs.root.position.set(-17.2, 0.25, 37.3);
        hs.root.rotation.y = Math.PI;
        scene.add(hs.root);
        officialNodes.push({ root: hs.root, animator: hs.animator, x: -17.2, z: 37.3, role: 'staff' });

        const as = spawnCharacterInstance(assets, getClubKit(awayClub, false, false), getPlayerAppearance('staff_away', 70, 65), !isSoftwareGl, 'sit');
        as.root.position.set(17.2, 0.25, 37.3);
        as.root.rotation.y = Math.PI;
        scene.add(as.root);
        officialNodes.push({ root: as.root, animator: as.animator, x: 17.2, z: 37.3, role: 'staff' });
      })
      .catch(() => {
        // Keep lightweight composite fallback if model fails to load
      });

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let hudTimer = 0;
    let stridePhase = 0;
    let lastGoalsTotal = 0;
    let crowdCheerTimer = 0;
    let animClock = 0;

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || 1200;
      const h = container.clientHeight || 680;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    const afterDraw = (cb: () => void) => {
      if (disposed) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        let polls = 0;
        const poll = () => {
          if (disposed) return;
          polls++;
          const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
          if (state === gl.UNSIGNALED && polls < 8) {
            frameId = window.setTimeout(poll, 6);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 6);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    };

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const rawDt = (now - lastTime) / 1000;
      lastTime = now;
      const frameDt = Math.min(rawDt, 0.16);

      if (!pausedRef.current) {
        // Sub-step into <= 0.04s chunks so physics & ball collisions remain stable even at 8-12 FPS on software WebGL
        let rem = frameDt;
        while (rem > 0.0001) {
          const stepDt = Math.min(rem, 0.04);
          engine.step(stepDt, speedRef.current);
          rem -= stepDt;
        }
      }

      const st = engine.state;
      animClock += frameDt;
      stridePhase += frameDt * (pausedRef.current ? 0 : 9 * Math.min(2.2, speedRef.current));

      // Trigger crowd cheer wave when a goal is scored
      const goalsTotal = st.homeGoals + st.awayGoals;
      if (goalsTotal > lastGoalsTotal) {
        lastGoalsTotal = goalsTotal;
        crowdCheerTimer = 4.0;
      }
      if (crowdCheerTimer > 0) {
        crowdCheerTimer = Math.max(0, crowdCheerTimer - frameDt);
        const transforms = stadium.crowdBaseTransforms;
        for (let i = 0; i < transforms.length; i++) {
          const t = transforms[i];
          const bounce = Math.abs(Math.sin(animClock * 7.5 + t.phase)) * 0.42;
          _dummyMatrix.makeTranslation(t.x, t.y + bounce, t.z);
          stadium.crowdMesh.setMatrixAt(i, _dummyMatrix);
          _dummyMatrix.makeTranslation(t.x, t.y + 0.52 + bounce, t.z);
          stadium.crowdHeadMesh.setMatrixAt(i, _dummyMatrix);
        }
        stadium.crowdMesh.instanceMatrix.needsUpdate = true;
        stadium.crowdHeadMesh.instanceMatrix.needsUpdate = true;
      }

      // Subtle LED board scroll & corner flag flutter
      if (stadium.ledBoardsMat.map && !pausedRef.current) {
        stadium.ledBoardsMat.map.offset.x = (stadium.ledBoardsMat.map.offset.x + frameDt * 0.06) % 1;
      }
      for (let i = 0; i < stadium.cornerFlags.length; i++) {
        stadium.cornerFlags[i].rotation.y = Math.sin(animClock * 4.5 + i) * 0.25;
      }

      // Update ball mesh
      ballMesh.position.set(st.ball.x, st.ball.y, st.ball.z);
      ballMesh.rotation.z -= st.ball.vx * frameDt * 0.6;
      ballMesh.rotation.x += st.ball.vz * frameDt * 0.6;
      ballShadow.position.set(st.ball.x, 0.025, st.ball.z);
      const shadowScale = Math.max(0.55, 1 - (st.ball.y - 0.22) * 0.14);
      ballShadow.scale.setScalar(shadowScale);

      // Update player meshes & skeletal animators
      const animDt = pausedRef.current ? 0 : frameDt * Math.min(2.0, speedRef.current);
      const updateGroup = (
        actors: typeof st.homeActors,
        meshes: PlayerVisualNode[],
        isHome: boolean,
      ) => {
        for (let i = 0; i < actors.length; i++) {
          const a = actors[i];
          const m = meshes[i];
          m.group.position.set(a.x, 0, a.z);
          const speedMag = Math.hypot(a.vx, a.vz);

          if (m.animator) {
            if (speedMag > 0.3) {
              m.group.rotation.y = Math.atan2(a.vx, a.vz);
            } else if (a.isGk) {
              m.group.rotation.y = isHome ? Math.PI / 2 : -Math.PI / 2;
            }
            if (a.actionState && a.actionState !== 'idle' && a.actionState !== m.lastAction) {
              m.animator.triggerOneShot(a.actionState, a.actionTimer || 0.65);
            }
            m.lastAction = a.actionState || 'idle';
            m.animator.update(animDt, speedMag, a.isGk);
          } else {
            if (speedMag > 0.3) {
              m.group.rotation.y = Math.atan2(-a.vz, a.vx);
              const swing = Math.sin(stridePhase + i * 1.1) * 0.45;
              m.leftLeg.rotation.z = swing;
              m.rightLeg.rotation.z = -swing;
            } else {
              m.leftLeg.rotation.z = 0;
              m.rightLeg.rotation.z = 0;
            }
          }
          m.possessionRing.visible = st.ballCarrierId === a.playerId;
        }
      };
      updateGroup(st.homeActors, homeMeshes, true);
      updateGroup(st.awayActors, awayMeshes, false);

      // Update Referee, Linesmen & Coaches
      for (const off of officialNodes) {
        if (off.role === 'referee') {
          const tx = THREE.MathUtils.clamp(st.ball.x * 0.78 - 4, -42, 42);
          const tz = THREE.MathUtils.clamp(st.ball.z * 0.75 - 7, -28, 28);
          const dx = tx - off.x;
          const dz = tz - off.z;
          const dist = Math.hypot(dx, dz);
          const spd = Math.min(6.5, dist * 1.8);
          if (dist > 0.4 && !pausedRef.current) {
            off.x += (dx / dist) * spd * frameDt;
            off.z += (dz / dist) * spd * frameDt;
            off.root.position.set(off.x, 0, off.z);
            off.root.rotation.y = Math.atan2(dx, dz);
          } else {
            off.root.rotation.y = Math.atan2(st.ball.x - off.x, st.ball.z - off.z);
          }
          off.animator.update(animDt, dist > 0.4 ? spd : 0, false);
        } else if (off.role === 'linesman_top' || off.role === 'linesman_bottom') {
          const tx =
            off.role === 'linesman_top'
              ? THREE.MathUtils.clamp(st.ball.x, -50, 0)
              : THREE.MathUtils.clamp(st.ball.x, 0, 50);
          const dx = tx - off.x;
          const spd = Math.min(5.5, Math.abs(dx) * 1.6);
          if (Math.abs(dx) > 0.4 && !pausedRef.current) {
            off.x += Math.sign(dx) * spd * frameDt;
            off.root.position.x = off.x;
            off.root.rotation.y = dx > 0 ? Math.PI / 2 : -Math.PI / 2;
          } else {
            off.root.rotation.y = off.role === 'linesman_top' ? 0 : Math.PI;
          }
          off.animator.update(animDt, Math.abs(dx) > 0.4 ? spd : 0, false);
        } else {
          off.animator.update(animDt, 0, false);
        }
      }

      // Smooth damped camera preset tracking
      const preset = camPresetRef.current;
      const bx = THREE.MathUtils.clamp(st.ball.x, -36, 36);
      const bz = THREE.MathUtils.clamp(st.ball.z, -18, 18);

      if (preset === 'broadcast') {
        _camTargetPos.set(bx * 0.62, 34, 58 + bz * 0.25);
        _camLookTarget.set(bx * 0.8, 0, bz * 0.45);
      } else if (preset === 'tactical') {
        _camTargetPos.set(0, 74, 24);
        _camLookTarget.set(0, 0, 0);
      } else if (preset === 'behind_goal') {
        const side = st.ball.x >= 0 ? 1 : -1;
        _camTargetPos.set(side * 66, 18, bz * 0.35);
        _camLookTarget.set(st.ball.x * 0.4, 0.5, 0);
      } else {
        _camTargetPos.set(bx * 0.8, 11, 41);
        _camLookTarget.set(bx, 1.2, bz * 0.7);
      }

      camera.position.x = THREE.MathUtils.damp(camera.position.x, _camTargetPos.x, 4.5, frameDt);
      camera.position.y = THREE.MathUtils.damp(camera.position.y, _camTargetPos.y, 4.5, frameDt);
      camera.position.z = THREE.MathUtils.damp(camera.position.z, _camTargetPos.z, 4.5, frameDt);
      camera.lookAt(_camLookTarget);

      renderer.render(scene, camera);

      // Throttle React HUD sync to <= 8 Hz
      hudTimer += frameDt;
      if (hudTimer >= 0.14 || st.phase === 'fulltime' || st.phase === 'halftime') {
        hudTimer = 0;
        setSnapshot(structuredClone(st));
      }

      if (st.phase === 'fulltime' && !finishReportedRef.current) {
        finishReportedRef.current = true;
      }

      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    };

    if (isSoftwareGl) {
      renderer.render(scene, camera);
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      homeMeshes.forEach((m) => m.animator?.dispose());
      awayMeshes.forEach((m) => m.animator?.dispose());
      officialNodes.forEach((o) => o.animator.dispose());
      stadium.disposables.forEach((d) => d.dispose());
      ballTex.dispose();
      renderer.dispose();
    };
  }, []);

  const handleFormationChange = (formation: FormationKey) => {
    const updated: TacticsConfig = { ...liveTactics, formation };
    setLiveTactics(updated);
    engineRef.current?.updateUserTactics(updated);
    onUpdateUserTactics(updated);
  };

  const handleMentalityChange = (mentality: Mentality) => {
    const updated: TacticsConfig = { ...liveTactics, mentality };
    setLiveTactics(updated);
    engineRef.current?.updateUserTactics(updated);
    onUpdateUserTactics(updated);
  };

  const handlePressingChange = (pressing: PressingStyle) => {
    const updated: TacticsConfig = { ...liveTactics, pressing };
    setLiveTactics(updated);
    engineRef.current?.updateUserTactics(updated);
    onUpdateUserTactics(updated);
  };

  const handleSub = (inId: string) => {
    if (!selectedOutId || !engineRef.current) return;
    const ok = engineRef.current.makeUserSubstitution(selectedOutId, inId);
    if (ok) {
      setSelectedOutId('');
      setSnapshot(structuredClone(engineRef.current.state));
      const club = homeClub.id === userClubId ? engineRef.current.homeClub : engineRef.current.awayClub;
      setLiveTactics(structuredClone(club.tactics));
    }
  };

  const handleFinishAndSave = () => {
    if (!engineRef.current) return;
    onMatchFinish(engineRef.current.finalizeMatchResult());
  };

  const handleFastForwardToEnd = () => {
    const eng = engineRef.current;
    if (!eng) return;
    if (eng.state.phase === 'halftime') eng.resumeSecondHalf();
    let guard = 0;
    while (eng.state.phase !== 'fulltime' && guard < 1200) {
      eng.step(0.05, 4);
      if (eng.state.phase === 'halftime') eng.resumeSecondHalf();
      guard++;
    }
    setSnapshot(structuredClone(eng.state));
  };

  const userActors =
    homeClub.id === userClubId ? snapshot.homeActors : snapshot.awayActors;
  const subsUsed =
    homeClub.id === userClubId ? snapshot.subsUsedHome : snapshot.subsUsedAway;
  const maxHeat = Math.max(1, ...snapshot.heatmapGrid);

  return (
    <div className="relative w-full h-[calc(100dvh-56px)] min-h-[480px] bg-[#09111A] overflow-hidden select-none">
      {/* Dedicated Three.js WebGL Mount Container */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full" />

      {/* Top Broadcast Scoreboard Overlay (Zero backdrop-blur over WebGL) */}
      <div className="pointer-events-none absolute top-4 left-0 right-0 z-10 flex flex-col items-center gap-2 px-4">
        {competitionLabel && (
          <div className="bg-[#0B1117]/95 border border-emerald-500/35 text-emerald-300 px-3.5 py-0.5 rounded-md text-[11px] font-semibold tracking-wide uppercase">
            {competitionLabel}
          </div>
        )}
        <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-2.5 sm:gap-4 bg-[#0B1117]/92 border border-white/12 rounded-xl px-3.5 sm:px-5 py-2 sm:py-2.5 shadow-xl max-w-[96vw]">
          <div className="flex items-center gap-2">
            <ClubCrest
              shortName={homeClub.shortName}
              primaryColor={homeClub.primaryColor}
              secondaryColor={homeClub.secondaryColor}
              size={28}
            />
            <span className="font-display font-bold text-sm sm:text-base tracking-tight text-white">
              {homeClub.shortName}
            </span>
          </div>

          <div className="flex items-center gap-2.5 px-2.5 sm:px-3 py-1 bg-[#141E28] rounded-lg border border-white/10 font-mono tabular-nums">
            <span className="text-lg sm:text-xl font-bold text-white">{snapshot.homeGoals}</span>
            <span className="text-slate-500 text-sm">-</span>
            <span className="text-lg sm:text-xl font-bold text-white">{snapshot.awayGoals}</span>
          </div>

          <div className="flex items-center gap-2">
            <span className="font-display font-bold text-sm sm:text-base tracking-tight text-white">
              {awayClub.shortName}
            </span>
            <ClubCrest
              shortName={awayClub.shortName}
              primaryColor={awayClub.primaryColor}
              secondaryColor={awayClub.secondaryColor}
              size={28}
            />
          </div>

          <div className="hidden sm:block h-6 w-px bg-white/10 mx-1" />

          <div className="flex flex-col items-center min-w-[64px]">
            <span className="font-mono text-xs sm:text-sm font-bold text-emerald-400 tabular-nums">
              {String(snapshot.minute).padStart(2, '0')}:{String(snapshot.second).padStart(2, '0')}
            </span>
            <span className="text-[10px] sm:text-[11px] text-slate-400 whitespace-nowrap">
              {snapshot.phase === 'first_half'
                ? '1º Tempo'
                : snapshot.phase === 'halftime'
                  ? 'Intervalo'
                  : snapshot.phase === 'second_half'
                    ? '2º Tempo'
                    : 'Encerrado'}
            </span>
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 sm:pl-2 sm:border-l border-white/10">
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              aria-label={paused ? 'Retomar partida' : 'Pausar partida'}
              className="p-1.5 sm:p-2 rounded-lg bg-[#19232E] hover:bg-[#22303F] text-slate-200 transition-colors cursor-pointer"
            >
              {paused ? <Play className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> : <Pause className="w-3.5 h-3.5 sm:w-4 sm:h-4" />}
            </button>
            {[1, 2, 4].map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => {
                  setSpeed(spd);
                  setPaused(false);
                }}
                className={`px-2 sm:px-2.5 py-1 sm:py-1.5 text-[11px] sm:text-xs font-mono font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  speed === spd && !paused
                    ? 'bg-emerald-600 text-white'
                    : 'bg-[#19232E] text-slate-300 hover:bg-[#22303F]'
                }`}
              >
                {spd}x
              </button>
            ))}
            <button
              type="button"
              onClick={handleFastForwardToEnd}
              className="px-2 sm:px-2.5 py-1 sm:py-1.5 text-[11px] sm:text-xs font-medium rounded-lg bg-[#19232E] hover:bg-[#22303F] text-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
              title="Simular até o fim da partida"
            >
              <FastForward className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Finalizar</span>
            </button>
          </div>
        </div>

        {/* Camera switcher strip */}
        <div className="pointer-events-auto flex items-center gap-1 bg-[#0B1117]/90 border border-white/10 rounded-lg p-1 overflow-x-auto max-w-[94vw]">
          <Camera className="w-3.5 h-3.5 text-slate-400 mx-1.5 shrink-0" />
          {(
            [
              { id: 'broadcast', label: 'Transmissão TV' },
              { id: 'tactical', label: 'Tática Aérea' },
              { id: 'behind_goal', label: 'Atrás do Gol' },
              { id: 'touchline', label: 'Beira do Campo' },
            ] as const
          ).map((cam) => (
            <button
              key={cam.id}
              type="button"
              onClick={() => setCameraPreset(cam.id)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                cameraPreset === cam.id
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-300 hover:bg-white/10'
              }`}
            >
              {cam.label}
            </button>
          ))}
        </div>

        {/* Event Banner */}
        {snapshot.lastEventBanner && (
          <div className="bg-[#0B1117]/95 border border-emerald-500/40 text-emerald-200 px-4 py-1.5 rounded-lg text-xs font-semibold shadow-lg">
            {snapshot.lastEventBanner}
          </div>
        )}
      </div>

      {/* Halftime or Fulltime Center Action Card */}
      {(snapshot.phase === 'halftime' || snapshot.phase === 'fulltime') && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#060A0F]/65 p-4">
          <div className="w-full max-w-lg bg-[#121A22] border border-white/15 rounded-xl p-6 shadow-2xl">
            <div className="text-xs font-medium text-emerald-400 mb-1">
              {snapshot.phase === 'halftime' ? 'Intervalo em Campo' : 'Relatório Final da Partida'}
            </div>
            <h2 className="font-display text-2xl font-bold text-white mb-4">
              {homeClub.name} {snapshot.homeGoals} — {snapshot.awayGoals} {awayClub.name}
            </h2>

            <div className="grid grid-cols-3 gap-3 mb-5 font-mono tabular-nums text-center">
              <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3">
                <div className="text-xs text-slate-400 mb-1">Posse</div>
                <div className="text-base font-bold text-white">
                  {snapshot.homePossession}% / {100 - snapshot.homePossession}%
                </div>
              </div>
              <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3">
                <div className="text-xs text-slate-400 mb-1">xG</div>
                <div className="text-base font-bold text-emerald-400">
                  {snapshot.homeXg.toFixed(2)} / {snapshot.awayXg.toFixed(2)}
                </div>
              </div>
              <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3">
                <div className="text-xs text-slate-400 mb-1">Finalizações</div>
                <div className="text-base font-bold text-white">
                  {snapshot.homeShots} / {snapshot.awayShots}
                </div>
              </div>
            </div>

            <div className="max-h-40 overflow-y-auto space-y-1.5 mb-5 pr-1">
              {snapshot.events.slice(0, 6).map((ev, i) => (
                <div
                  key={`${ev.minute}_${i}`}
                  className="flex items-start gap-2.5 text-xs bg-[#0B1117]/80 border border-white/6 rounded-lg px-3 py-2"
                >
                  <span className="font-mono font-bold text-emerald-400 shrink-0">
                    {ev.minute}&apos;
                  </span>
                  <span className="text-slate-200">{ev.description}</span>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end gap-3">
              {snapshot.phase === 'halftime' ? (
                <button
                  type="button"
                  onClick={() => engineRef.current?.resumeSecondHalf()}
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  Iniciar 2º Tempo
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleFinishAndSave}
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold rounded-lg transition-colors flex items-center gap-2 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Confirmar Resultado e Avançar Rodada
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Unified Collapsible Bottom Tactical & Performance Dock */}
      <div
        className={`absolute bottom-3 left-1/2 -translate-x-1/2 z-10 w-[min(980px,96vw)] transition-transform duration-200 ${
          dockCollapsed ? 'translate-y-[calc(100%-34px)]' : 'translate-y-0'
        }`}
      >
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setDockCollapsed((c) => !c)}
            className="px-4 py-1 bg-[#121A22] border border-b-0 border-white/12 rounded-t-lg text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
          >
            {dockCollapsed ? '▴ Mostrar Painel Tático Ao Vivo' : '▾ Ocultar Painel'}
          </button>
        </div>

        <div className="bg-[#0E151D]/95 border border-white/12 rounded-xl shadow-2xl overflow-hidden">
          {/* Dock Tabs */}
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-2 bg-[#121A22]">
            <div className="flex items-center gap-1.5 overflow-x-auto">
              {(
                [
                  { id: 'analytics', label: 'Desempenho Tático Ao Vivo', icon: Activity },
                  { id: 'tactics', label: 'Ajustes em Tempo Real', icon: Sliders },
                  { id: 'subs', label: `Substituições (${subsUsed}/5)`, icon: RefreshCw },
                  { id: 'events', label: `Lances (${snapshot.events.length})`, icon: Zap },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setDockTab(tab.id)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      dockTab === tab.id
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-300 hover:bg-white/8'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="hidden sm:flex items-center gap-3 text-xs font-mono tabular-nums text-slate-300">
              <span>xG {snapshot.homeXg.toFixed(2)} - {snapshot.awayXg.toFixed(2)}</span>
              <span className="text-slate-600">|</span>
              <span>Posse {snapshot.homePossession}%</span>
            </div>
          </div>

          {/* Dock Body */}
          <div className="p-4 max-h-[210px] overflow-y-auto">
            {dockTab === 'analytics' && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
                {/* Stat Bars */}
                <div className="space-y-2 text-xs">
                  <div>
                    <div className="flex justify-between font-mono tabular-nums mb-1">
                      <span>{snapshot.homePossession}%</span>
                      <span className="text-slate-400">Posse de Bola</span>
                      <span>{100 - snapshot.homePossession}%</span>
                    </div>
                    <div className="h-2 bg-slate-800 rounded-full overflow-hidden flex">
                      <div
                        className="h-full bg-emerald-500"
                        style={{ width: `${snapshot.homePossession}%` }}
                      />
                      <div
                        className="h-full bg-amber-500"
                        style={{ width: `${100 - snapshot.homePossession}%` }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between font-mono tabular-nums mb-1">
                      <span>{snapshot.homeXg.toFixed(2)}</span>
                      <span className="text-slate-400">Gols Esperados (xG)</span>
                      <span>{snapshot.awayXg.toFixed(2)}</span>
                    </div>
                    <div className="h-2 bg-slate-800 rounded-full overflow-hidden flex">
                      <div
                        className="h-full bg-emerald-500"
                        style={{
                          width: `${
                            snapshot.homeXg + snapshot.awayXg > 0
                              ? (snapshot.homeXg / (snapshot.homeXg + snapshot.awayXg)) * 100
                              : 50
                          }%`,
                        }}
                      />
                      <div className="h-full bg-amber-500 flex-1" />
                    </div>
                  </div>

                  <div className="flex justify-between pt-1 text-slate-300 font-mono tabular-nums">
                    <span>Chutes: {snapshot.homeShots} ({snapshot.homeShotsOnTarget})</span>
                    <span>Passes: {snapshot.homePasses} / {snapshot.awayPasses}</span>
                  </div>
                </div>

                {/* Live Pitch Heatmap & Shot Map */}
                <div className="flex flex-col items-center">
                  <div className="text-[11px] text-slate-400 mb-1">
                    Mapa de Calor & Finalizações em Tempo Real
                  </div>
                  <svg
                    viewBox="0 0 200 120"
                    className="w-full max-w-[240px] h-[115px] rounded-lg border border-white/15 bg-[#154524]"
                  >
                    {/* Heatmap grid cells */}
                    {snapshot.heatmapGrid.map((val, idx) => {
                      const gx = idx % 10;
                      const gz = Math.floor(idx / 10);
                      const intensity = Math.min(0.85, val / maxHeat);
                      return (
                        <rect
                          key={idx}
                          x={gx * 20}
                          y={gz * 20}
                          width={20}
                          height={20}
                          fill={intensity > 0.55 ? '#EF4444' : '#F59E0B'}
                          fillOpacity={intensity * 0.55}
                        />
                      );
                    })}
                    {/* Pitch lines */}
                    <rect x={4} y={4} width={192} height={112} fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth={1} />
                    <line x1={100} y1={4} x2={100} y2={116} stroke="rgba(255,255,255,0.45)" strokeWidth={1} />
                    <circle cx={100} cy={60} r={16} fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth={1} />
                    {/* Shot markers */}
                    {snapshot.shots.map((s, idx) => (
                      <circle
                        key={idx}
                        cx={(s.x / 100) * 192 + 4}
                        cy={(s.y / 100) * 112 + 4}
                        r={s.isGoal ? 4.2 : 2.6}
                        fill={s.isGoal ? '#10B981' : s.team === 'home' ? '#FFFFFF' : '#F59E0B'}
                        stroke="#09111A"
                        strokeWidth={0.8}
                      />
                    ))}
                  </svg>
                </div>

                {/* Zone Control & Momentum */}
                <div className="space-y-2.5 text-xs">
                  <div>
                    <div className="flex justify-between text-slate-400 mb-1">
                      <span>Terço Def. {snapshot.zoneTime.def}%</span>
                      <span>Meio {snapshot.zoneTime.mid}%</span>
                      <span>Terço Atq. {snapshot.zoneTime.atk}%</span>
                    </div>
                    <div className="h-2.5 rounded-full overflow-hidden flex bg-slate-800">
                      <div className="bg-sky-500" style={{ width: `${snapshot.zoneTime.def}%` }} />
                      <div className="bg-slate-400" style={{ width: `${snapshot.zoneTime.mid}%` }} />
                      <div className="bg-emerald-500" style={{ width: `${snapshot.zoneTime.atk}%` }} />
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-slate-400 mb-1">
                      Ímpeto da Partida (Momentum)
                    </div>
                    <div className="h-12 bg-[#0B1117] border border-white/8 rounded-lg flex items-center px-1.5 gap-1">
                      {snapshot.momentum.map((m, idx) => {
                        const h = Math.max(4, Math.min(20, Math.abs(m) * 0.22));
                        return (
                          <div key={idx} className="flex-1 flex flex-col items-center justify-center h-full">
                            <div
                              className={`w-full rounded-sm ${m >= 0 ? 'bg-emerald-500' : 'bg-amber-500'}`}
                              style={{
                                height: `${h}px`,
                                transform: m >= 0 ? `translateY(-${h / 2}px)` : `translateY(${h / 2}px)`,
                              }}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {dockTab === 'tactics' && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Formação em Campo</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(Object.keys(FORMATION_SLOTS) as FormationKey[]).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => handleFormationChange(f)}
                        className={`px-2 py-1.5 text-xs font-mono font-semibold rounded-lg border cursor-pointer ${
                          liveTactics.formation === f
                            ? 'bg-emerald-600 border-emerald-500 text-white'
                            : 'bg-[#141E28] border-white/10 text-slate-300 hover:bg-[#1C2836]'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Mentalidade</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'defensiva', label: 'Defensiva' },
                        { id: 'equilibrada', label: 'Equilibrada' },
                        { id: 'ofensiva', label: 'Ofensiva' },
                        { id: 'pressao_total', label: 'Pressão Total' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => handleMentalityChange(m.id)}
                        className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap ${
                          liveTactics.mentality === m.id
                            ? 'bg-emerald-600 border-emerald-500 text-white'
                            : 'bg-[#141E28] border-white/10 text-slate-300 hover:bg-[#1C2836]'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">
                    Pressão & Impacto Tático ({liveMetrics.tacticalFit}% encaixe)
                  </label>
                  <div className="flex gap-1.5 mb-2">
                    {(
                      [
                        { id: 'contencao', label: 'Contenção' },
                        { id: 'padrao', label: 'Padrão' },
                        { id: 'gegenpress', label: 'Gegenpress' },
                      ] as const
                    ).map((pr) => (
                      <button
                        key={pr.id}
                        type="button"
                        onClick={() => handlePressingChange(pr.id)}
                        className={`flex-1 px-2 py-1.5 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap ${
                          liveTactics.pressing === pr.id
                            ? 'bg-emerald-600 border-emerald-500 text-white'
                            : 'bg-[#141E28] border-white/10 text-slate-300 hover:bg-[#1C2836]'
                        }`}
                      >
                        {pr.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-300 bg-[#0B1117] rounded-lg px-3 py-1.5 border border-white/8">
                    <span>ATQ {liveMetrics.attackPower}</span>
                    <span>MEI {liveMetrics.midfieldControl}</span>
                    <span>DEF {liveMetrics.defenseSolidity}</span>
                    <span>PRES {liveMetrics.pressingIntensity}</span>
                  </div>
                </div>
              </div>
            )}

            {dockTab === 'subs' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <div className="text-xs text-slate-400 mb-1.5">
                    1. Selecione quem sai (Fadiga & Nota Ao Vivo)
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 max-h-[140px] overflow-y-auto pr-1">
                    {userActors.map((a) => (
                      <button
                        key={a.playerId}
                        type="button"
                        onClick={() => setSelectedOutId(a.playerId)}
                        className={`flex items-center justify-between px-2.5 py-1.5 text-xs rounded-lg border cursor-pointer ${
                          selectedOutId === a.playerId
                            ? 'bg-amber-600/30 border-amber-500 text-white'
                            : 'bg-[#141E28] border-white/10 text-slate-200 hover:bg-[#1D2A38]'
                        }`}
                      >
                        <span className="truncate max-w-[110px]">{a.name}</span>
                        <span className="font-mono text-[11px] text-emerald-400 tabular-nums">
                          {Math.round(a.fatigue)}% · {a.rating.toFixed(1)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-xs text-slate-400 mb-1.5">
                    2. Escolha o substituto no banco ({subsUsed}/5 usadas)
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 max-h-[140px] overflow-y-auto pr-1">
                    {liveTactics.benchIds.map((bid) => {
                      const bp = players[bid];
                      if (!bp) return null;
                      return (
                        <button
                          key={bid}
                          type="button"
                          disabled={!selectedOutId || subsUsed >= 5}
                          onClick={() => handleSub(bid)}
                          className="flex items-center justify-between px-2.5 py-1.5 text-xs rounded-lg border bg-[#141E28] border-white/10 text-slate-200 hover:border-emerald-500 disabled:opacity-45 cursor-pointer"
                        >
                          <span className="truncate max-w-[110px]">
                            {bp.position} · {bp.name}
                          </span>
                          <span className="font-mono text-[11px] text-sky-400 tabular-nums">
                            {bp.fitness}%
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {dockTab === 'events' && (
              <div className="space-y-1.5">
                {snapshot.events.length === 0 ? (
                  <div className="text-xs text-slate-400 py-4 text-center">
                    Aguardando os primeiros lances decisivos da partida...
                  </div>
                ) : (
                  snapshot.events.map((ev, idx) => (
                    <div
                      key={`${ev.minute}_${idx}`}
                      className="flex items-center gap-3 text-xs px-3 py-1.5 rounded-lg bg-[#141E28] border border-white/8"
                    >
                      <span className="font-mono font-bold text-emerald-400 w-8 shrink-0">
                        {ev.minute}&apos;
                      </span>
                      <Shield className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="text-slate-200">{ev.description}</span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
