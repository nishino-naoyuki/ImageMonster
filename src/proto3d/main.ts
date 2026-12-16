import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { KaijuAnimator, type ClipName } from './animator.ts';
import { buildKaiju, type KaijuModel } from './kaijuModel.ts';
import { createBlobShadow, createOutlineMaterial, createToonGradient, createToonMaterial } from './toon.ts';
import './proto3d.css';

/**
 * 3D試作ビューア（種族00 怪獣・炎属性）。既存のS01〜S04とは独立した別ページ。
 * URL: /proto3d.html   クエリ: ?count=2（同時表示数） ?dpr=1.5 ?clip=walk ?rotate=0 ?view=side
 */

const params = new URLSearchParams(location.search);
const root = document.getElementById('proto3d-root');
if (!root) throw new Error('#proto3d-root not found');

root.innerHTML = `
  <canvas class="p3d-canvas"></canvas>
  <div class="p3d-title">IMAMON 3D試作 <span>種族00 怪獣（炎）</span></div>
  <div class="p3d-stats" data-stats></div>
  <div class="p3d-panel">
    <div class="p3d-row" data-group="clip">
      <button data-clip="idle">待機</button>
      <button data-clip="walk">歩き</button>
      <button data-clip="happy">喜び</button>
    </div>
    <div class="p3d-row">
      <button data-toggle="rotate">自動回転</button>
      <button data-toggle="outline">輪郭線</button>
      <button data-toggle="count">2体表示</button>
    </div>
    <div class="p3d-row" data-group="dpr">
      <span class="p3d-label">解像度</span>
      <button data-dpr="1">1.0</button>
      <button data-dpr="1.5">1.5</button>
      <button data-dpr="2">2.0</button>
      <button data-action="glb">GLB書き出し</button>
    </div>
  </div>
`;

const canvas = root.querySelector<HTMLCanvasElement>('canvas.p3d-canvas')!;
const statsEl = root.querySelector<HTMLDivElement>('[data-stats]')!;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: params.has('capture') });
renderer.outputColorSpace = THREE.SRGBColorSpace;
let dprCap = Number(params.get('dpr') ?? 2);
const applySize = (): void => {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, dprCap));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
};

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x35d6ee);

const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 50);
const view = params.get('view');
const camDir =
  view === 'side' ? new THREE.Vector3(1, 0.12, 0) : view === 'back' ? new THREE.Vector3(0, 0.15, -1) : new THREE.Vector3(0.45, 0.18, 1);
camera.position.copy(camDir.normalize().multiplyScalar(5.4)).add(new THREE.Vector3(0, 1.05, 0));

const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 1.05, 0);
controls.enableDamping = true;
controls.enablePan = false;
controls.minDistance = 3;
controls.maxDistance = 12;
controls.minPolarAngle = 0.3;
controls.maxPolarAngle = Math.PI / 2 + 0.05;
controls.autoRotate = params.get('rotate') !== '0';
controls.autoRotateSpeed = 1.6;

// ライト構成（設計書08 §4.2）：平行光源×1 ＋ 半球光×1
scene.add(new THREE.HemisphereLight(0xffffff, 0x9fdbe6, 0.9));
const sun = new THREE.DirectionalLight(0xffffff, 2.4);
sun.position.set(2.5, 4, 3);
scene.add(sun);
// 影の向きを常にカメラ側から当てたいので、ライトをカメラに追従させる
const sunOffset = sun.position.clone();

// 地面（淡い円形ステージ）
const ground = new THREE.Mesh(new THREE.CircleGeometry(2.4, 48), new THREE.MeshBasicMaterial({ color: 0x7fe6f2 }));
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

const gradient = createToonGradient();
const toonMat = createToonMaterial(gradient);
const outlineMat = createOutlineMaterial();

type Instance = { model: KaijuModel; animator: KaijuAnimator; shadow: THREE.Mesh };
const instances: Instance[] = [];
let outlineOn = true;
let clip: ClipName = (params.get('clip') as ClipName | null) ?? 'idle';

const spawn = (x: number, phase: number): void => {
  const model = buildKaiju(toonMat, outlineMat);
  model.root.position.x = x;
  model.outline.visible = outlineOn;
  scene.add(model.root);
  const shadow = createBlobShadow(0.85);
  shadow.position.x = x;
  shadow.scale.set(1, 1.35, 1);
  scene.add(shadow);
  const animator = new KaijuAnimator(model);
  animator.update(phase);
  animator.play(clip);
  instances.push({ model, animator, shadow });
};

const setCount = (n: number): void => {
  while (instances.length > 0) {
    const it = instances.pop()!;
    scene.remove(it.model.root, it.shadow);
    it.model.dispose();
    it.shadow.geometry.dispose();
    const m = it.shadow.material as THREE.MeshBasicMaterial;
    m.map?.dispose();
    m.dispose();
  }
  if (n === 1) spawn(0, 0);
  else {
    spawn(-1.15, 0);
    spawn(1.15, 0.7);
  }
  ground.scale.setScalar(n === 1 ? 1 : 1.5);
  controls.target.set(0, 1.05, 0);
  const dir = camera.position.clone().sub(controls.target).normalize();
  camera.position.copy(controls.target).add(dir.multiplyScalar(n === 1 ? 5.4 : 7.6));
};
setCount(Number(params.get('count') ?? 1) === 2 ? 2 : 1);

// ---- UI ----
const refreshButtons = (): void => {
  root.querySelectorAll<HTMLButtonElement>('[data-clip]').forEach((b) => b.classList.toggle('on', b.dataset.clip === clip));
  root.querySelectorAll<HTMLButtonElement>('[data-dpr]').forEach((b) => b.classList.toggle('on', Number(b.dataset.dpr) === dprCap));
  root.querySelector('[data-toggle="rotate"]')?.classList.toggle('on', controls.autoRotate);
  root.querySelector('[data-toggle="outline"]')?.classList.toggle('on', outlineOn);
  root.querySelector('[data-toggle="count"]')?.classList.toggle('on', instances.length === 2);
};

root.addEventListener('click', (ev) => {
  const btn = (ev.target as HTMLElement).closest('button');
  if (!btn) return;
  if (btn.dataset.clip) {
    clip = btn.dataset.clip as ClipName;
    instances.forEach((i) => i.animator.play(clip));
  } else if (btn.dataset.dpr) {
    dprCap = Number(btn.dataset.dpr);
    applySize();
  } else if (btn.dataset.toggle === 'rotate') {
    controls.autoRotate = !controls.autoRotate;
  } else if (btn.dataset.toggle === 'outline') {
    outlineOn = !outlineOn;
    instances.forEach((i) => (i.model.outline.visible = outlineOn));
  } else if (btn.dataset.toggle === 'count') {
    setCount(instances.length === 2 ? 1 : 2);
  } else if (btn.dataset.action === 'glb') {
    void exportGlb();
  }
  refreshButtons();
});

async function exportGlb(): Promise<void> {
  const first = instances[0];
  if (!first) return;
  // 輪郭線（独自シェーダ）は glTF に載らないので本体だけ書き出す
  first.model.outline.visible = false;
  try {
    const result = await new GLTFExporter().parseAsync(first.model.root, { binary: true, onlyVisible: true });
    const blob = new Blob([result as ArrayBuffer], { type: 'model/gltf-binary' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'kaiju00_fire_proto.glb';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  } finally {
    first.model.outline.visible = outlineOn;
  }
}

window.addEventListener('resize', applySize);
applySize();
refreshButtons();

// ---- ループ ----
const timer = new THREE.Timer();
timer.connect(document);
let frames = 0;
let acc = 0;
let fps = 0;
let worst = 0;

const tick = (): void => {
  timer.update();
  const dt = Math.min(timer.getDelta(), 0.1);
  frames++;
  acc += dt;
  worst = Math.max(worst, dt);
  instances.forEach((i) => {
    i.animator.update(dt);
    const hy = i.model.bones.hips.position.y - i.model.rest.hips.position.y;
    const s = 1 - Math.min(0.4, hy * 1.5);
    i.shadow.scale.set(s, 1.35 * s, 1);
  });
  controls.update(dt);
  sun.position.copy(camera.position).add(sunOffset).sub(controls.target);
  renderer.render(scene, camera);

  if (acc >= 0.5) {
    fps = frames / acc;
    const info = renderer.info.render;
    const m = instances[0]?.model.stats;
    statsEl.textContent =
      `${fps.toFixed(0)} fps（最遅 ${(worst * 1000).toFixed(0)} ms）\n` +
      `描画: ${info.triangles.toLocaleString()} tris / ${info.calls} draw calls\n` +
      (m ? `1体: 本体 ${m.bodyTriangles.toLocaleString()} + 輪郭 ${m.outlineTriangles.toLocaleString()} tris・部品 ${m.parts}\n` : '') +
      `DPR ${renderer.getPixelRatio().toFixed(2)} / ${renderer.domElement.width}×${renderer.domElement.height}`;
    frames = 0;
    acc = 0;
    worst = 0;
  }
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);

// スクリーンショット・計測用（?capture のときだけ公開）
if (params.has('capture')) {
  (window as unknown as { __proto3d: unknown }).__proto3d = { renderer, scene, camera, controls, instances };
}
