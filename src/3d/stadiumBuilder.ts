import * as THREE from 'three';
import { Club } from '../types/game';

export interface StadiumAssets {
  disposables: Array<{ dispose: () => void }>;
  crowdMesh: THREE.InstancedMesh;
  crowdHeadMesh: THREE.InstancedMesh;
  crowdBaseTransforms: Array<{ x: number; y: number; z: number; rotY: number; phase: number }>;
  cornerFlags: THREE.Mesh[];
  ledBoardsMat: THREE.MeshStandardMaterial;
}

export function createPitchTextures(): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const w = 1536;
  const h = 1020;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Mowed grass stripes (18 bands) with subtle natural tone variation
  const stripeCount = 18;
  const stripeW = w / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#1C6432' : '#23753C';
    ctx.fillRect(i * stripeW, 0, stripeW + 1, h);
  }

  // Subtle cross-cut mow pattern
  ctx.fillStyle = 'rgba(255,255,255,0.018)';
  for (let y = 0; y < h; y += 64) {
    if ((y / 64) % 2 === 0) ctx.fillRect(0, y, w, 32);
  }

  // Natural wear in goalmouths & center circle
  const addWear = (cx: number, cy: number, rx: number, ry: number, alpha: number) => {
    const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, Math.max(rx, ry));
    grad.addColorStop(0, `rgba(110, 92, 54, ${alpha})`);
    grad.addColorStop(1, 'rgba(110, 92, 54, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  };
  addWear(62, h / 2, 42, 70, 0.24);
  addWear(w - 62, h / 2, 42, 70, 0.24);
  addWear(w / 2, h / 2, 48, 48, 0.14);

  // Organic turf micro-grain
  for (let i = 0; i < 9000; i++) {
    const gx = (i * 7919) % w;
    const gy = (i * 6271) % h;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.03)' : 'rgba(5,20,10,0.04)';
    ctx.fillRect(gx, gy, 2, 2);
  }

  // Crisp chalk pitch markings
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.94)';
  ctx.lineWidth = 5;

  const padX = 48;
  const padY = 39;
  const fw = w - padX * 2;
  const fh = h - padY * 2;

  ctx.strokeRect(padX, padY, fw, fh);

  // Halfway line & center circle
  ctx.beginPath();
  ctx.moveTo(w / 2, padY);
  ctx.lineTo(w / 2, padY + fh);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 117, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#F8FAFC';
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 7, 0, Math.PI * 2);
  ctx.fill();

  const boxW = 213;
  const boxH = 510;
  const sixW = 72;
  const sixH = 234;
  const cy = h / 2;

  // Left box
  ctx.strokeRect(padX, cy - boxH / 2, boxW, boxH);
  ctx.strokeRect(padX, cy - sixH / 2, sixW, sixH);
  ctx.beginPath();
  ctx.arc(padX + 147, cy, 111, -0.68, 0.68);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(padX + 147, cy, 6, 0, Math.PI * 2);
  ctx.fill();

  // Right box
  ctx.strokeRect(padX + fw - boxW, cy - boxH / 2, boxW, boxH);
  ctx.strokeRect(padX + fw - sixW, cy - sixH / 2, sixW, sixH);
  ctx.beginPath();
  ctx.arc(padX + fw - 147, cy, 111, Math.PI - 0.68, Math.PI + 0.68);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(padX + fw - 147, cy, 6, 0, Math.PI * 2);
  ctx.fill();

  // Corner arcs
  const cr = 21;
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

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;

  // Roughness map (damp/matte grass variation)
  const rCanvas = document.createElement('canvas');
  rCanvas.width = 256;
  rCanvas.height = 256;
  const rCtx = rCanvas.getContext('2d')!;
  rCtx.fillStyle = '#cfcfcf';
  rCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2000; i++) {
    const v = 180 + (i % 65);
    rCtx.fillStyle = `rgb(${v},${v},${v})`;
    rCtx.fillRect((i * 53) % 256, (i * 97) % 256, 2, 2);
  }
  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(16, 10);

  return { map, roughnessMap };
}

function createNetTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);
  ctx.strokeStyle = 'rgba(241, 245, 249, 0.85)';
  ctx.lineWidth = 4;
  const step = 32;
  for (let x = 0; x <= 128; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 128);
    ctx.stroke();
  }
  for (let y = 0; y <= 128; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(128, y);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createLedBoardTexture(homeClub: Club, awayClub: Club, competitionLabel?: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 96;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#09111A';
  ctx.fillRect(0, 0, c.width, c.height);

  // Club color accents
  ctx.fillStyle = homeClub.primaryColor;
  ctx.fillRect(0, 0, 260, c.height);
  ctx.fillStyle = '#10B981';
  ctx.fillRect(264, 0, 250, c.height);
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(518, 0, 250, c.height);
  ctx.fillStyle = awayClub.primaryColor;
  ctx.fillRect(772, 0, 252, c.height);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 30px Outfit, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(homeClub.shortName + ' · ' + homeClub.stadiumName.slice(0, 14).toUpperCase(), 130, 48);
  ctx.fillText('DIRETORIA PRO', 389, 48);
  ctx.fillText((competitionLabel || 'TEMPORADA OFICIAL').slice(0, 18).toUpperCase(), 643, 48);
  ctx.fillText(awayClub.shortName + ' · FUTEBOL', 898, 48);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildGoalWithMeshNet(side: -1 | 1, netTex: THREE.CanvasTexture): THREE.Group {
  const group = new THREE.Group();
  const postMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.22,
    metalness: 0.55,
  });

  const netTexBack = netTex.clone();
  netTexBack.repeat.set(16, 6);
  netTexBack.needsUpdate = true;

  const netMat = new THREE.MeshStandardMaterial({
    map: netTexBack,
    transparent: true,
    alphaTest: 0.15,
    side: THREE.DoubleSide,
    roughness: 0.85,
  });

  const postGeo = new THREE.CylinderGeometry(0.08, 0.08, 2.44, 10);
  const crossGeo = new THREE.CylinderGeometry(0.08, 0.08, 7.32, 10);
  const backSupportGeo = new THREE.CylinderGeometry(0.05, 0.05, 2.35, 8);

  const leftPost = new THREE.Mesh(postGeo, postMat);
  leftPost.position.set(0, 1.22, -3.66);
  const rightPost = new THREE.Mesh(postGeo, postMat);
  rightPost.position.set(0, 1.22, 3.66);

  const crossbar = new THREE.Mesh(crossGeo, postMat);
  crossbar.rotation.x = Math.PI / 2;
  crossbar.position.set(0, 2.44, 0);

  const backTop = new THREE.Mesh(crossGeo, postMat);
  backTop.rotation.x = Math.PI / 2;
  backTop.position.set(side * 2.1, 2.36, 0);

  const backBottom = new THREE.Mesh(crossGeo, postMat);
  backBottom.rotation.x = Math.PI / 2;
  backBottom.position.set(side * 2.1, 0.05, 0);

  const backLeft = new THREE.Mesh(backSupportGeo, postMat);
  backLeft.rotation.z = side * 0.65;
  backLeft.position.set(side * 1.05, 1.2, -3.66);

  const backRight = new THREE.Mesh(backSupportGeo, postMat);
  backRight.rotation.z = side * 0.65;
  backRight.position.set(side * 1.05, 1.2, 3.66);

  const netBack = new THREE.Mesh(new THREE.PlaneGeometry(7.32, 2.4, 1, 1), netMat);
  netBack.rotation.y = Math.PI / 2;
  netBack.position.set(side * 2.1, 1.2, 0);

  const netTop = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 7.32, 1, 1), netMat);
  netTop.rotation.x = Math.PI / 2;
  netTop.position.set(side * 1.05, 2.4, 0);

  const netSideL = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 2.4, 1, 1), netMat);
  netSideL.position.set(side * 1.05, 1.2, -3.66);

  const netSideR = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 2.4, 1, 1), netMat);
  netSideR.position.set(side * 1.05, 1.2, 3.66);

  group.add(
    leftPost,
    rightPost,
    crossbar,
    backTop,
    backBottom,
    backLeft,
    backRight,
    netBack,
    netTop,
    netSideL,
    netSideR,
  );
  group.position.set(side * 52.5, 0, 0);
  return group;
}

function buildDugoutBench(club: Club, x: number, z: number): THREE.Group {
  const bench = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.65 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    transparent: true,
    opacity: 0.25,
    roughness: 0.15,
    metalness: 0.2,
  });
  const seatMat = new THREE.MeshStandardMaterial({ color: club.primaryColor, roughness: 0.7 });

  const base = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.18, 2.2), frameMat);
  base.position.y = 0.09;

  const backWall = new THREE.Mesh(new THREE.BoxGeometry(9.5, 2.3, 0.12), glassMat);
  backWall.position.set(0, 1.25, 1.05);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(9.7, 0.12, 2.5), frameMat);
  roof.position.set(0, 2.42, 0);
  roof.rotation.x = 0.12;

  bench.add(base, backWall, roof);

  for (let i = -3; i <= 3; i++) {
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.55, 0.75), seatMat);
    seat.position.set(i * 1.2, 0.45, 0.2);
    bench.add(seat);
  }

  bench.position.set(x, 0, z);
  return bench;
}

function buildFloodlightTower(x: number, z: number, enableSpotLight: boolean): THREE.Group {
  const g = new THREE.Group();
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.45,
    metalness: 0.7,
  });
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfff7ed,
    emissiveIntensity: 2.2,
    roughness: 0.2,
  });

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.85, 32, 8), steelMat);
  mast.position.y = 16;

  const headFrame = new THREE.Mesh(new THREE.BoxGeometry(1.4, 3.2, 7.5), steelMat);
  headFrame.position.y = 32;

  const lampPanel = new THREE.Mesh(new THREE.BoxGeometry(0.3, 2.6, 6.8), lampMat);
  lampPanel.position.set(x > 0 ? -0.7 : 0.7, 32, 0);

  g.add(mast, headFrame, lampPanel);

  if (enableSpotLight) {
    const spot = new THREE.SpotLight(0xfff4e0, 4200, 180, Math.PI / 4, 0.55, 1.4);
    spot.position.set(0, 31.5, 0);
    spot.target.position.set(-x * 0.65, 0, -z * 0.65);
    g.add(spot, spot.target);
  }

  g.position.set(x, 0, z);
  g.lookAt(0, 0, 0);
  return g;
}

export function buildStadiumEnvironment(
  scene: THREE.Scene,
  homeClub: Club,
  awayClub: Club,
  competitionLabel: string | undefined,
  isSoftwareGl: boolean,
  maxAnisotropy: number,
): StadiumAssets {
  const disposables: Array<{ dispose: () => void }> = [];

  // Outer stadium apron ground
  const apron = new THREE.Mesh(
    new THREE.PlaneGeometry(360, 300),
    new THREE.MeshStandardMaterial({ color: 0x0b1220, roughness: 0.94, metalness: 0.04 }),
  );
  apron.rotation.x = -Math.PI / 2;
  apron.position.y = -0.05;
  apron.receiveShadow = true;
  scene.add(apron);

  // Track surround around pitch
  const track = new THREE.Mesh(
    new THREE.PlaneGeometry(126, 86),
    new THREE.MeshStandardMaterial({ color: 0x162432, roughness: 0.85, metalness: 0.05 }),
  );
  track.rotation.x = -Math.PI / 2;
  track.position.y = -0.015;
  track.receiveShadow = true;
  scene.add(track);

  // Main Pitch Turf
  const { map: pitchMap, roughnessMap: pitchRough } = createPitchTextures();
  pitchMap.anisotropy = maxAnisotropy;
  disposables.push(pitchMap, pitchRough);

  const pitchMat = new THREE.MeshStandardMaterial({
    map: pitchMap,
    roughnessMap: pitchRough,
    roughness: 0.84,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const pitch = new THREE.Mesh(new THREE.PlaneGeometry(112, 74), pitchMat);
  pitch.rotation.x = -Math.PI / 2;
  pitch.receiveShadow = true;
  scene.add(pitch);

  // Goals with mesh nets
  const netTex = createNetTexture();
  disposables.push(netTex);
  scene.add(buildGoalWithMeshNet(-1, netTex));
  scene.add(buildGoalWithMeshNet(1, netTex));

  // Corner Flags
  const cornerFlags: THREE.Mesh[] = [];
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 });
  const flagMat = new THREE.MeshStandardMaterial({
    color: homeClub.primaryColor,
    roughness: 0.65,
    side: THREE.DoubleSide,
  });
  const corners: Array<[number, number]> = [
    [-52.5, -34],
    [52.5, -34],
    [-52.5, 34],
    [52.5, 34],
  ];
  for (const [cx, cz] of corners) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.5, 6), poleMat);
    pole.position.set(cx, 0.75, cz);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.45, 0.3), flagMat);
    flag.position.set(cx + 0.22, 1.32, cz);
    scene.add(pole, flag);
    cornerFlags.push(flag);
  }

  // Perimeter LED Ad Boards (4 sides)
  const ledTex = createLedBoardTexture(homeClub, awayClub, competitionLabel);
  disposables.push(ledTex);
  const ledBoardsMat = new THREE.MeshStandardMaterial({
    map: ledTex,
    emissiveMap: ledTex,
    emissive: 0xffffff,
    emissiveIntensity: 0.45,
    roughness: 0.35,
  });
  const northBoards = new THREE.Mesh(new THREE.BoxGeometry(114, 1.15, 0.4), ledBoardsMat);
  northBoards.position.set(0, 0.58, -39.2);
  const southBoards = new THREE.Mesh(new THREE.BoxGeometry(114, 1.15, 0.4), ledBoardsMat);
  southBoards.position.set(0, 0.58, 39.2);
  const westBoards = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.15, 76), ledBoardsMat);
  westBoards.position.set(-59.5, 0.58, 0);
  const eastBoards = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.15, 76), ledBoardsMat);
  eastBoards.position.set(59.5, 0.58, 0);
  scene.add(northBoards, southBoards, westBoards, eastBoards);

  // Dugouts / Team Benches (South touchline) & Player Tunnel (North center)
  scene.add(buildDugoutBench(homeClub, -16, 37.2));
  scene.add(buildDugoutBench(awayClub, 16, 37.2));

  const tunnelGroup = new THREE.Group();
  const tunnelArch = new THREE.Mesh(
    new THREE.BoxGeometry(7.2, 3.4, 4.8),
    new THREE.MeshStandardMaterial({ color: homeClub.primaryColor, roughness: 0.65 }),
  );
  tunnelArch.position.y = 1.7;
  const tunnelVoid = new THREE.Mesh(
    new THREE.BoxGeometry(5.6, 2.7, 5.0),
    new THREE.MeshStandardMaterial({ color: 0x05080f, roughness: 0.95 }),
  );
  tunnelVoid.position.y = 1.35;
  tunnelGroup.add(tunnelArch, tunnelVoid);
  tunnelGroup.position.set(0, 0, -41.5);
  scene.add(tunnelGroup);

  // 4 Stadium Grandstand Tiers with Club Accent Fascia
  const standMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85, metalness: 0.1 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.55 });
  const fasciaMat = new THREE.MeshStandardMaterial({ color: homeClub.primaryColor, roughness: 0.6 });

  const addStand = (x: number, z: number, len: number, rotY: number) => {
    const stand = new THREE.Group();
    for (let tier = 0; tier < 4; tier++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(len, 2.2, 4.5), standMat);
      step.position.set(0, 1.1 + tier * 2.2, tier * 3.8);
      stand.add(step);
    }
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(len, 0.55, 0.3), fasciaMat);
    fascia.position.set(0, 12.9, 0.2);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(len + 2, 0.6, 16), roofMat);
    roof.position.set(0, 13.6, 8);
    stand.add(fascia, roof);
    stand.position.set(x, 0, z);
    stand.rotation.y = rotY;
    scene.add(stand);
  };
  addStand(0, -45, 118, Math.PI);
  addStand(0, 45, 118, 0);
  addStand(-66, 0, 76, -Math.PI / 2);
  addStand(66, 0, 76, Math.PI / 2);

  // Instanced Crowd Spectators (960 fans with bodies + heads)
  const crowdCount = 960;
  const crowdGeo = new THREE.BoxGeometry(0.55, 0.72, 0.42);
  const crowdHeadGeo = new THREE.SphereGeometry(0.18, 6, 5);
  const crowdMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
  const crowdHeadMat = new THREE.MeshStandardMaterial({ color: 0xd9a883, roughness: 0.7 });

  const crowdMesh = new THREE.InstancedMesh(crowdGeo, crowdMat, crowdCount);
  const crowdHeadMesh = new THREE.InstancedMesh(crowdHeadGeo, crowdHeadMat, crowdCount);
  const crowdBaseTransforms: StadiumAssets['crowdBaseTransforms'] = [];

  const homeCol = new THREE.Color(homeClub.primaryColor);
  const homeSec = new THREE.Color(homeClub.secondaryColor);
  const awayCol = new THREE.Color(awayClub.primaryColor);
  const neutralCol = new THREE.Color(0x94a3b8);
  const dummy = new THREE.Matrix4();
  const col = new THREE.Color();

  for (let i = 0; i < crowdCount; i++) {
    const side = i % 4;
    const tier = Math.floor(i / 4) % 4;
    const along = ((i * 37 + tier * 13) % 197) / 197 - 0.5;
    let cx = 0;
    let cz = 0;
    let rotY = 0;
    const cy = 2.6 + tier * 2.2;
    if (side === 0) {
      cx = along * 110;
      cz = -45 - tier * 3.8;
      rotY = 0;
    } else if (side === 1) {
      cx = along * 110;
      cz = 45 + tier * 3.8;
      rotY = Math.PI;
    } else if (side === 2) {
      cx = -66 - tier * 3.8;
      cz = along * 68;
      rotY = Math.PI / 2;
    } else {
      cx = 66 + tier * 3.8;
      cz = along * 68;
      rotY = -Math.PI / 2;
    }

    crowdBaseTransforms.push({ x: cx, y: cy, z: cz, rotY, phase: (i % 19) * 0.35 });
    dummy.makeTranslation(cx, cy, cz);
    crowdMesh.setMatrixAt(i, dummy);
    dummy.makeTranslation(cx, cy + 0.52, cz);
    crowdHeadMesh.setMatrixAt(i, dummy);

    if (i % 6 === 0) col.copy(neutralCol);
    else if (i % 4 === 0) col.copy(awayCol);
    else if (i % 3 === 0) col.copy(homeSec);
    else col.copy(homeCol);
    crowdMesh.setColorAt(i, col);
  }
  crowdMesh.instanceMatrix.needsUpdate = true;
  if (crowdMesh.instanceColor) crowdMesh.instanceColor.needsUpdate = true;
  crowdMesh.computeBoundingSphere();
  crowdHeadMesh.instanceMatrix.needsUpdate = true;
  crowdHeadMesh.computeBoundingSphere();
  scene.add(crowdMesh, crowdHeadMesh);

  // 4 Corner Floodlight Towers (2 spotlights on desktop GPU for dramatic night lighting)
  scene.add(
    buildFloodlightTower(-66, -48, !isSoftwareGl),
    buildFloodlightTower(66, -48, false),
    buildFloodlightTower(-66, 48, false),
    buildFloodlightTower(66, 48, !isSoftwareGl),
  );

  return {
    disposables,
    crowdMesh,
    crowdHeadMesh,
    crowdBaseTransforms,
    cornerFlags,
    ledBoardsMat,
  };
}
