// Universal AI Laboratory — Three.js 3D bench (procedural apparatus, no
// external models). Three.js loads from CDN via the import map in index.html;
// nothing binary is vendored into the repo. If WebGL or the CDN fails, app.js
// falls back to the 2D canvas bench so the demo never fails.

export function cssToRgb(css) {
  const m = String(css).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
  if (!m) return { r: 200, g: 230, b: 255, a: 0.4 };
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] == null ? 1 : Number(m[4]) };
}

export function meniscusRule(family) {
  return family === 'permanganateRedox' ? 'top' : 'bottom';
}

export function flaskLiquidScale(flaskVolumeCm3, maxCm3 = 120) {
  return Math.max(0.04, Math.min(1, flaskVolumeCm3 / maxCm3));
}

function makeLabel(THREE, text) {
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(10,24,48,0.85)';
  ctx.fillRect(0, 0, 256, 64);
  ctx.strokeStyle = '#39c2d7';
  ctx.strokeRect(1, 1, 254, 62);
  ctx.fillStyle = '#e8f4ff';
  ctx.font = '24px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(text, 128, 40);
  const texture = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true }));
  sprite.scale.set(1.15, 0.29, 1);
  return sprite;
}

function buretteScaleTexture(THREE) {
  const canvas = document.createElement('canvas');
  canvas.width = 128; canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 128, 1024);
  ctx.fillStyle = '#e8f4ff';
  ctx.strokeStyle = '#e8f4ff';
  ctx.font = '26px monospace';
  for (let i = 0; i <= 50; i += 1) {
    const y = 30 + (i / 50) * 960;
    const long = i % 5 === 0;
    ctx.fillRect(8, y, long ? 52 : 30, 2);
    if (long) ctx.fillText(String(i), 66, y + 8);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  return texture;
}

export async function initBench3D(container, { onSelect = () => {}, onError = () => {} } = {}) {
  let THREE;
  let OrbitControls;
  try {
    THREE = await import('three');
    ({ OrbitControls } = await import('three/addons/controls/OrbitControls.js'));
  } catch (err) {
    onError(err);
    return null;
  }

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch (err) {
    onError(err);
    return null;
  }
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio ?? 1, 2));
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0d1f38);
  scene.fog = new THREE.Fog(0x0d1f38, 12, 30);

  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
  camera.position.set(3.4, 2.6, 5.2);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 1.1, 0);
  controls.enableDamping = true;
  controls.minDistance = 3;
  controls.maxDistance = 10;
  controls.minPolarAngle = 0.5;
  controls.maxPolarAngle = 1.45;
  controls.minAzimuthAngle = -0.9;
  controls.maxAzimuthAngle = 0.9;
  controls.enablePan = false;

  scene.add(new THREE.AmbientLight(0xbfe3ff, 0.75));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(4, 7, 5);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x39c2d7, 0.7);
  rim.position.set(-5, 3, -4);
  scene.add(rim);

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xdff3ff, transparent: true, opacity: 0.22, roughness: 0.08,
    metalness: 0, side: THREE.DoubleSide, depthWrite: false,
  });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x8fb8d8, roughness: 0.35, metalness: 0.8 });
  const benchMat = new THREE.MeshStandardMaterial({ color: 0x10233d, roughness: 0.9 });

  // Bench top + grid
  const benchTop = new THREE.Mesh(new THREE.BoxGeometry(7.5, 0.18, 3.4), benchMat);
  benchTop.position.y = -0.09;
  scene.add(benchTop);
  const grid = new THREE.GridHelper(7.5, 15, 0x1e5a84, 0x16324f);
  grid.position.y = 0.005;
  scene.add(grid);

  // Retort stand
  const stand = new THREE.Group();
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.08, 0.9), metalMat);
  base.position.set(-0.7, 0.04, 0);
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 3.4, 16), metalMat);
  rod.position.set(-1.25, 1.7, 0);
  const clampArm = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.06, 0.06), metalMat);
  clampArm.position.set(-0.95, 2.85, 0);
  stand.add(base, rod, clampArm);
  scene.add(stand);

  // Burette: glass tube, scale sleeve, liquid column, tap, jet
  const burette = new THREE.Group();
  const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 2.6, 32, 1, true), glassMat);
  tube.position.y = 2.15;
  const scale = new THREE.Mesh(
    new THREE.CylinderGeometry(0.095, 0.095, 2.5, 32, 1, true),
    new THREE.MeshBasicMaterial({ map: buretteScaleTexture(THREE), transparent: true, side: THREE.DoubleSide }),
  );
  scale.position.y = 2.15;
  const buretteLiquidMat = new THREE.MeshStandardMaterial({ color: 0x78c8ff, transparent: true, opacity: 0.75, roughness: 0.2 });
  const buretteLiquid = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 1, 24), buretteLiquidMat);
  const meniscus = new THREE.Mesh(
    new THREE.TorusGeometry(0.07, 0.008, 8, 24),
    new THREE.MeshBasicMaterial({ color: 0xffffff }),
  );
  meniscus.rotation.x = Math.PI / 2;
  const tap = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 0.05), new THREE.MeshStandardMaterial({ color: 0x39c2d7, roughness: 0.4 }));
  tap.position.y = 0.82;
  const jet = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.012, 0.22, 12), glassMat);
  jet.position.y = 0.7;
  burette.add(tube, scale, buretteLiquid, meniscus, tap, jet);
  burette.position.set(-0.62, 0, 0);
  burette.userData.apparatus = 'burette';
  scene.add(burette);

  // Falling droplet (animated on additions)
  const droplet = new THREE.Mesh(
    new THREE.SphereGeometry(0.03, 12, 12),
    new THREE.MeshStandardMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.9 }),
  );
  droplet.visible = false;
  scene.add(droplet);
  let dropletT = 1;

  // Conical flask (lathe profile) + liquid
  const flaskGroup = new THREE.Group();
  const profile = [];
  profile.push(new THREE.Vector2(0.001, 0));
  profile.push(new THREE.Vector2(0.42, 0));
  profile.push(new THREE.Vector2(0.13, 0.62));
  profile.push(new THREE.Vector2(0.13, 0.95));
  profile.push(new THREE.Vector2(0.15, 0.98));
  const flaskGlass = new THREE.Mesh(new THREE.LatheGeometry(profile, 40), glassMat);
  const flaskLiquidMat = new THREE.MeshStandardMaterial({ color: 0xf0f8ff, transparent: true, opacity: 0.45, roughness: 0.15 });
  const flaskLiquid = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.4, 1, 32), flaskLiquidMat);
  flaskGroup.add(flaskGlass, flaskLiquid);
  flaskGroup.position.set(-0.62, 0, 0);
  flaskGroup.userData.apparatus = 'flask';
  scene.add(flaskGroup);
  const flaskHome = flaskGroup.position.clone();

  // Pipette resting at an angle + wash bottle + indicator bottle
  const pipette = new THREE.Group();
  const pipTube = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.012, 1.7, 12), glassMat);
  const pipBulb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12), glassMat);
  pipBulb.position.y = 0.45;
  pipBulb.scale.y = 1.6;
  pipette.add(pipTube, pipBulb);
  pipette.position.set(1.15, 0.85, -0.5);
  pipette.rotation.z = 0.5;
  pipette.userData.apparatus = 'pipette';
  scene.add(pipette);

  const washBottle = new THREE.Group();
  const washBody = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.55, 24),
    new THREE.MeshStandardMaterial({ color: 0xe8f4ff, transparent: true, opacity: 0.5, roughness: 0.3 }));
  washBody.position.y = 0.28;
  const washSpout = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.4, 8), metalMat);
  washSpout.position.set(0.12, 0.62, 0);
  washSpout.rotation.z = -0.7;
  washBottle.add(washBody, washSpout);
  washBottle.position.set(1.9, 0, 0.5);
  washBottle.userData.apparatus = 'wash-bottle';
  scene.add(washBottle);

  const indicatorBottle = new THREE.Group();
  const indBody = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.13, 0.34, 20),
    new THREE.MeshStandardMaterial({ color: 0xff69b4, transparent: true, opacity: 0.65, roughness: 0.25 }));
  indBody.position.y = 0.17;
  const indCap = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.08, 12), metalMat);
  indCap.position.y = 0.38;
  indicatorBottle.add(indBody, indCap);
  indicatorBottle.position.set(1.35, 0, 0.75);
  indicatorBottle.userData.apparatus = 'indicator';
  scene.add(indicatorBottle);

  const labels = [
    ['Burette 50 cm3', -0.62, 3.65, 0],
    ['Conical flask', -0.62, 1.25, 0],
    ['Pipette', 1.5, 1.9, -0.5],
    ['Wash bottle', 1.9, 0.95, 0.5],
    ['Indicator', 1.35, 0.62, 0.75],
  ];
  for (const [text, x, y, z] of labels) {
    const label = makeLabel(THREE, text);
    label.position.set(x, y, z);
    scene.add(label);
  }

  // Selection highlight
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const selectables = [burette, flaskGroup, pipette, washBottle, indicatorBottle];
  let selected = null;
  function setSelected(obj) {
    if (selected) selected.traverse((o) => { if (o.material?.emissive) o.material.emissive.setHex(0x000000); });
    selected = obj;
    if (selected) selected.traverse((o) => { if (o.material?.emissive) o.material.emissive.setHex(0x16405e); });
    onSelect(obj?.userData.apparatus ?? null);
  }
  renderer.domElement.addEventListener('pointerdown', (event) => {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(selectables, true);
    if (hits.length) {
      let obj = hits[0].object;
      while (obj && !obj.userData.apparatus) obj = obj.parent;
      setSelected(obj);
    }
  });

  let lastVolume = 0;
  let frames = 0;
  let fps = 0;
  let fpsWindowStart = performance.now();
  let swirlWobble = 0;

  function resize() {
    const w = container.clientWidth || 760;
    const h = container.clientHeight || 440;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  resizeObserver?.observe(container);

  function update(vm, interaction = {}) {
    const remaining = vm.state.buretteRemainingCm3;
    const liquidH = Math.max(0.02, (remaining / 50) * 2.45);
    buretteLiquid.scale.y = liquidH;
    buretteLiquid.position.y = 0.92 + liquidH / 2;
    meniscus.position.y = 0.92 + liquidH;
    const titrantRgb = vm.plan.titrant === 'potassiumPermanganate'
      ? { r: 150, g: 40, b: 200, a: 0.9 } : { r: 120, g: 200, b: 255, a: 0.7 };
    buretteLiquidMat.color.setRGB(titrantRgb.r / 255, titrantRgb.g / 255, titrantRgb.b / 255);
    buretteLiquidMat.opacity = titrantRgb.a;

    const flaskScale = flaskLiquidScale(vm.state.flaskVolumeCm3);
    flaskLiquid.scale.y = 0.12 + flaskScale * 0.4;
    flaskLiquid.position.y = flaskLiquid.scale.y / 2 + 0.02;
    const rgb = cssToRgb(vm.state.flaskCss);
    flaskLiquidMat.color.setRGB(rgb.r / 255, rgb.g / 255, rgb.b / 255);
    flaskLiquidMat.opacity = Math.max(0.25, rgb.a);

    if (vm.state.volumeAddedCm3 > lastVolume) {
      dropletT = 0;
      droplet.visible = true;
      droplet.material.color.copy(buretteLiquidMat.color);
      tap.rotation.z = 0.6;
    }
    lastVolume = vm.state.volumeAddedCm3;

    // Hand interaction: flask follows the grab, tilts on pour, wobbles on swirl.
    if (interaction.grabbed && interaction.flaskTarget) {
      flaskGroup.position.x = flaskHome.x + interaction.flaskTarget.x;
      flaskGroup.position.y = Math.max(0, interaction.flaskTarget.y);
      flaskGroup.rotation.z = THREE.MathUtils.degToRad(-(interaction.tiltDeg ?? 0) * 0.6);
    } else {
      flaskGroup.position.lerp(flaskHome, 0.2);
      flaskGroup.rotation.z *= 0.8;
    }
    if (interaction.swirling) swirlWobble = 1;
    if (swirlWobble > 0.01) {
      flaskGroup.rotation.x = Math.sin(performance.now() / 90) * 0.05 * swirlWobble;
      flaskLiquid.rotation.y += 0.15 * swirlWobble;
      swirlWobble *= 0.96;
    }
    if (interaction.selected) {
      const obj = selectables.find((o) => o.userData.apparatus === interaction.selected);
      if (obj && obj !== selected) setSelected(obj);
    }
  }

  let running = true;
  function animate() {
    if (!running) return;
    requestAnimationFrame(animate);
    controls.update();
    if (dropletT < 1) {
      dropletT = Math.min(1, dropletT + 0.06);
      droplet.position.set(-0.62, 0.62 - dropletT * 0.45, 0);
      if (dropletT >= 1) { droplet.visible = false; tap.rotation.z = 0; }
    }
    renderer.render(scene, camera);
    frames += 1;
    const now = performance.now();
    if (now - fpsWindowStart >= 1000) {
      fps = frames;
      frames = 0;
      fpsWindowStart = now;
    }
  }
  animate();

  return {
    update,
    get fps() { return fps; },
    setSelectedByName(name) {
      const obj = selectables.find((o) => o.userData.apparatus === name);
      if (obj) setSelected(obj);
    },
    dispose() {
      running = false;
      resizeObserver?.disconnect();
      controls.dispose();
      renderer.dispose();
      container.removeChild(renderer.domElement);
    },
  };
}
