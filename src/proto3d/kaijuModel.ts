import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * 種族00「怪獣系」（炎属性）の3D試作モデル。
 * 元絵: IMAMON_Antigravity_V19/references/original_00.png（正面・側面・背面の3面図）。
 *
 * 作り方: 3面図を目視で読み取り、球・円錐などの原始形状をコードで組み立てる。
 * 全部位を1つの SkinnedMesh に結合し、骨格（THREE.Bone 12本：腰・胸・頭・腕・脚・尻尾4節）で動かす。
 * → 本体1ドローコール＋輪郭線1ドローコール（設計書08 §5.2 の 1〜3 DrawCalls/体）。
 * ウェイトは部位単位の剛体（1頂点1ボーン・ウェイト1.0）。関節は球の重なりで隠している。
 */

export type BoneName =
  | 'root'
  | 'hips'
  | 'chest'
  | 'head'
  | 'armL'
  | 'armR'
  | 'legL'
  | 'legR'
  | 'tail0'
  | 'tail1'
  | 'tail2'
  | 'tail3';

export type KaijuPalette = {
  body: number;
  belly: number;
  spike: number;
  horn: number;
  eyeWhite: number;
  iris: number;
  pupil: number;
  mouth: number;
  tongue: number;
  tooth: number;
};

/** 元絵（炎属性）から拾った配色 */
export const FIRE_PALETTE: KaijuPalette = {
  body: 0xf5841f,
  belly: 0x2fc4a8,
  spike: 0x1fae96,
  horn: 0xf3d79c,
  eyeWhite: 0xffffff,
  iris: 0x17a59b,
  pupil: 0x141414,
  mouth: 0x9b1f35,
  tongue: 0xef6f82,
  tooth: 0xfffaf0
};

export type KaijuModel = {
  root: THREE.Group;
  bones: Record<BoneName, THREE.Bone>;
  /** ボーン初期姿勢（アニメーションの基準） */
  rest: Record<BoneName, { position: THREE.Vector3; rotation: THREE.Euler; scale: THREE.Vector3 }>;
  body: THREE.SkinnedMesh;
  outline: THREE.SkinnedMesh;
  stats: { bodyTriangles: number; outlineTriangles: number; drawCalls: number; parts: number };
  dispose: () => void;
};

type PartOptions = {
  pos: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
  /** 輪郭線の太さ（0で輪郭線なし） */
  outline?: number;
};

type PartEntry = { geom: THREE.BufferGeometry; outline: number; bone: number };

const DEFAULT_OUTLINE = 0.018;

/** 先端に向かって横に曲がる円錐（角・爪用）。base が y=0、先端が y=h。 */
function bentCone(radius: number, height: number, bend: number, radial = 10): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(radius, height, radial, 6);
  g.translate(0, height / 2, 0);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) / height;
    p.setX(i, p.getX(i) + bend * t * t * height);
  }
  g.computeVertexNormals();
  return g;
}

/** base を原点に置いた円錐（トゲ・爪用） */
function cone(radius: number, height: number, radial = 8): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(radius, height, radial, 1);
  g.translate(0, height / 2, 0);
  return g;
}

function sphere(w: number, h: number): THREE.BufferGeometry {
  return new THREE.SphereGeometry(1, w, h);
}

export function buildKaiju(material: THREE.Material, outlineMaterial: THREE.Material, palette: KaijuPalette = FIRE_PALETTE): KaijuModel {
  const root = new THREE.Group();
  root.name = 'kaiju00';

  const boneList: THREE.Bone[] = [];
  const mk = (name: BoneName, parent: THREE.Object3D, abs: [number, number, number]): THREE.Bone => {
    const o = new THREE.Bone();
    boneList.push(o);
    o.name = name;
    parent.updateMatrixWorld(true);
    const local = parent.worldToLocal(new THREE.Vector3(...abs));
    o.position.copy(local);
    parent.add(o);
    return o;
  };

  // ---- 骨格（ボーン相当）。座標は絶対座標で書き、親ローカルへ変換する ----
  const rootBone = mk('root', root, [0, 0, 0]);
  const hips = mk('hips', rootBone, [0, 0.78, 0]);
  const chest = mk('chest', hips, [0, 1.12, 0.02]);
  const head = mk('head', chest, [0, 1.55, 0.06]);
  const armL = mk('armL', chest, [0.4, 1.2, 0.06]);
  const armR = mk('armR', chest, [-0.4, 1.2, 0.06]);
  const legL = mk('legL', hips, [0.33, 0.62, 0.0]);
  const legR = mk('legR', hips, [-0.33, 0.62, 0.0]);
  const tail0 = mk('tail0', hips, [0, 0.66, -0.36]);
  const tail1 = mk('tail1', tail0, [0, 0.56, -0.78]);
  const tail2 = mk('tail2', tail1, [0, 0.54, -1.12]);
  const tail3 = mk('tail3', tail2, [0, 0.6, -1.4]);

  const bones: Record<BoneName, THREE.Bone> = {
    root: rootBone,
    hips,
    chest,
    head,
    armL,
    armR,
    legL,
    legR,
    tail0,
    tail1,
    tail2,
    tail3
  };
  root.updateMatrixWorld(true);

  const parts: PartEntry[] = [];

  const add = (bone: THREE.Bone, base: THREE.BufferGeometry, color: number, o: PartOptions): void => {
    const g = base.clone();
    g.deleteAttribute('uv');
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(...o.pos),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...(o.rot ?? [0, 0, 0]))),
      new THREE.Vector3(...(o.scale ?? [1, 1, 1]))
    );
    g.applyMatrix4(m); // SkinnedMesh はモデル空間（=絶対座標）で頂点を持つ
    const c = new THREE.Color(color);
    const n = g.attributes.position!.count;
    const cols = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      cols[i * 3] = c.r;
      cols[i * 3 + 1] = c.g;
      cols[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const bi = boneList.indexOf(bone);
    const skinIndex = new Uint16Array(n * 4);
    const skinWeight = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      skinIndex[i * 4] = bi;
      skinWeight[i * 4] = 1;
    }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
    parts.push({ geom: g, outline: o.outline ?? DEFAULT_OUTLINE, bone: bi });
  };

  const P = palette;
  // 分割数はスマホ予算（設計書08 §5.2：本体3,000〜6,000 tris）に合わせて抑えている
  const S_BIG = sphere(16, 10);
  const S_MID = sphere(12, 8);
  const S_SMALL = sphere(8, 6);
  const S_TINY = sphere(6, 4);

  // ---- 胴体 ----
  add(hips, S_BIG, P.body, { pos: [0, 0.84, -0.04], scale: [0.52, 0.52, 0.48] });
  add(chest, S_BIG, P.body, { pos: [0, 1.2, 0.02], scale: [0.43, 0.4, 0.4] });
  // お腹（ティール）。正面・側面とも前に張り出している
  add(hips, S_BIG, P.belly, { pos: [0, 0.98, 0.17], scale: [0.35, 0.5, 0.33], outline: 0.012 });
  // お腹の横縞（細い濃色リング）
  const stripe = new THREE.TorusGeometry(1, 0.035, 3, 12, Math.PI * 0.9);
  for (const [y, w] of [
    [1.22, 0.27],
    [1.08, 0.33],
    [0.94, 0.345],
    [0.8, 0.32],
    [0.66, 0.24]
  ] as const) {
    const zc = 0.17 + 0.33 * Math.sqrt(Math.max(0, 1 - ((y - 0.98) / 0.5) ** 2)) - w * 0.95;
    add(hips, stripe, 0x1d9a86, {
      pos: [0, y, zc],
      rot: [Math.PI / 2, 0, Math.PI * 0.05],
      scale: [w, w, 0.25],
      outline: 0
    });
  }

  // ---- 頭部 ----
  add(head, S_BIG, P.body, { pos: [0, 1.82, 0.06], scale: [0.46, 0.4, 0.42] });
  add(head, S_MID, P.body, { pos: [0, 1.76, 0.4], scale: [0.29, 0.16, 0.27] }); // 鼻先（側面図の前に突き出た口先）
  add(head, S_BIG, P.belly, { pos: [0, 1.6, 0.25], scale: [0.45, 0.2, 0.33] }); // 下あご・ほお（ティール）
  // 口（開いた口の内側）と舌
  add(head, S_MID, P.mouth, { pos: [0, 1.665, 0.5], scale: [0.21, 0.07, 0.1], outline: 0.012 });
  add(head, S_SMALL, P.tongue, { pos: [0, 1.648, 0.565], scale: [0.12, 0.035, 0.05], outline: 0 });
  // 歯（上2本・下2本）
  for (const sx of [1, -1]) {
    add(head, cone(0.026, 0.06, 6), P.tooth, { pos: [sx * 0.11, 1.705, 0.575], rot: [Math.PI, 0, 0], outline: 0.006 });
    add(head, cone(0.022, 0.05, 6), P.tooth, { pos: [sx * 0.14, 1.63, 0.56], outline: 0.006 });
  }
  // 鼻の穴
  for (const sx of [1, -1]) {
    add(head, S_TINY, 0x7a3a10, { pos: [sx * 0.06, 1.81, 0.6], scale: [0.018, 0.012, 0.01], outline: 0 });
  }
  // 目（白目→虹彩→瞳→ハイライト）
  for (const sx of [1, -1]) {
    add(head, S_MID, P.eyeWhite, { pos: [sx * 0.17, 1.9, 0.41], scale: [0.1, 0.12, 0.07], outline: 0.012 });
    add(head, S_SMALL, P.iris, { pos: [sx * 0.165, 1.89, 0.465], scale: [0.066, 0.086, 0.03], outline: 0 });
    add(head, S_SMALL, P.pupil, { pos: [sx * 0.165, 1.885, 0.487], scale: [0.036, 0.052, 0.016], outline: 0 });
    add(head, S_TINY, 0xffffff, { pos: [sx * 0.15 + 0.012, 1.925, 0.5], scale: [0.02, 0.02, 0.01], outline: 0 });
    // まゆの隆起（少しつり目に見える角度）
    add(head, S_SMALL, P.body, { pos: [sx * 0.17, 2.01, 0.37], rot: [0, 0, sx * -0.3], scale: [0.12, 0.045, 0.07], outline: 0.01 });
  }
  // 角（クリーム色、外へ開いてから内へ曲がる）
  for (const sx of [1, -1]) {
    add(head, bentCone(0.1, 0.4, -sx * 0.55, 10), P.horn, { pos: [sx * 0.31, 2.0, -0.02], rot: [-0.15, 0, -sx * 0.55] });
  }
  // 頭頂のトゲ（中央大＋後ろ左右小）
  add(head, cone(0.11, 0.28), P.spike, { pos: [0, 2.12, 0.08], rot: [-0.15, 0, 0], scale: [0.5, 1, 1] });
  for (const sx of [1, -1]) {
    add(head, cone(0.08, 0.18), P.spike, { pos: [sx * 0.13, 2.1, -0.08], rot: [-0.4, 0, -sx * 0.3], scale: [0.5, 1, 1] });
  }
  // ほおのトゲ（左右に2本ずつ）
  for (const sx of [1, -1]) {
    add(head, cone(0.06, 0.17), P.spike, { pos: [sx * 0.42, 1.78, -0.06], rot: [0, sx * 0.8, -sx * 1.35], scale: [1, 1, 0.5] });
    add(head, cone(0.05, 0.13), P.spike, { pos: [sx * 0.42, 1.65, -0.04], rot: [0, sx * 0.8, -sx * 1.75], scale: [1, 1, 0.5] });
  }

  // ---- 腕 ----
  for (const [arm, sx] of [
    [armL, 1],
    [armR, -1]
  ] as const) {
    add(arm, S_MID, P.body, { pos: [sx * 0.5, 1.1, 0.1], rot: [0, 0, sx * 0.75], scale: [0.14, 0.24, 0.15] });
    add(arm, S_MID, P.body, { pos: [sx * 0.64, 0.95, 0.17], scale: [0.12, 0.1, 0.12] });
    for (const dz of [-0.06, 0.02, 0.1]) {
      add(arm, cone(0.028, 0.08, 6), P.horn, {
        pos: [sx * (0.67 + dz * 0.2), 0.88, 0.17 + dz],
        rot: [Math.PI - 0.3, 0, sx * -0.2],
        outline: 0.008
      });
    }
  }

  // ---- 脚 ----
  for (const [leg, sx] of [
    [legL, 1],
    [legR, -1]
  ] as const) {
    add(leg, S_BIG, P.body, { pos: [sx * 0.36, 0.48, 0.02], scale: [0.29, 0.36, 0.33] });
    add(leg, S_MID, P.body, { pos: [sx * 0.39, 0.1, 0.12], scale: [0.24, 0.11, 0.3] });
    for (const dx of [-0.11, 0, 0.11]) {
      add(leg, cone(0.045, 0.1, 6), P.horn, {
        pos: [sx * 0.39 + dx, 0.07, 0.38 - Math.abs(dx) * 0.4],
        rot: [Math.PI / 2 - 0.15, dx * 2, 0],
        outline: 0.008
      });
    }
  }

  // ---- 尻尾（4節） ----
  add(tail0, S_BIG, P.body, { pos: [0, 0.64, -0.56], rot: [0.25, 0, 0], scale: [0.3, 0.27, 0.38] });
  add(tail1, S_MID, P.body, { pos: [0, 0.54, -0.92], rot: [0.12, 0, 0], scale: [0.21, 0.19, 0.3] });
  add(tail2, S_MID, P.body, { pos: [0, 0.55, -1.24], rot: [-0.15, 0, 0], scale: [0.14, 0.13, 0.24] });
  add(tail3, cone(0.1, 0.34, 10), P.body, { pos: [0, 0.6, -1.38], rot: [-Math.PI / 2 - 0.35, 0, 0] });
  // 尻尾の腹側ティール
  add(tail0, S_MID, P.belly, { pos: [0, 0.54, -0.55], rot: [0.25, 0, 0], scale: [0.22, 0.2, 0.34], outline: 0.01 });
  add(tail1, S_SMALL, P.belly, { pos: [0, 0.47, -0.9], rot: [0.12, 0, 0], scale: [0.15, 0.13, 0.27], outline: 0.01 });

  // ---- 背中のトゲ（首〜尻尾の先まで、だんだん小さく） ----
  const spines: [THREE.Bone, number, number, number, number][] = [
    // bone, y, z, size, tilt
    [chest, 1.45, -0.22, 0.2, -0.45],
    [hips, 1.24, -0.38, 0.22, -0.7],
    [hips, 1.0, -0.5, 0.2, -0.9],
    [tail0, 0.86, -0.68, 0.17, -1.0],
    [tail1, 0.71, -0.96, 0.14, -1.0],
    [tail2, 0.66, -1.24, 0.11, -1.1],
    [tail3, 0.68, -1.44, 0.08, -1.2]
  ];
  for (const [bone, y, z, s, tilt] of spines) {
    const h = s * 1.3;
    add(bone, cone(h * 0.5, h, 8), P.spike, { pos: [0, y - h * 0.3, z], rot: [tilt * 0.8, 0, 0], scale: [0.4, 1, 1] });
  }

  // ---- 全部位を1メッシュに結合 ----
  const bodyGeom = mergeGeometries(
    parts.map((e) => e.geom),
    false
  );
  if (!bodyGeom) throw new Error('mergeGeometries failed');

  // 輪郭線用: 頂点を溶接して法線を平均化し（継ぎ目の割れ防止）、太さ属性を付ける
  const outlineGeom = mergeGeometries(
    parts
      .filter((e) => e.outline > 0)
      .map((e) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', e.geom.attributes.position!.clone());
        g.setAttribute('skinIndex', e.geom.attributes.skinIndex!.clone());
        g.setAttribute('skinWeight', e.geom.attributes.skinWeight!.clone());
        if (e.geom.index) g.setIndex(e.geom.index.clone());
        const welded = mergeVertices(g, 1e-4);
        welded.computeVertexNormals();
        const w = new Float32Array(welded.attributes.position!.count).fill(e.outline);
        welded.setAttribute('outlineW', new THREE.BufferAttribute(w, 1));
        g.dispose();
        return welded;
      }),
    false
  );
  if (!outlineGeom) throw new Error('mergeGeometries (outline) failed');
  parts.forEach((e) => e.geom.dispose());

  const skeleton = new THREE.Skeleton(boneList);
  const body = new THREE.SkinnedMesh(bodyGeom, material);
  body.name = 'kaiju00_body';
  const outline = new THREE.SkinnedMesh(outlineGeom, outlineMaterial);
  outline.name = 'kaiju00_outline';
  root.add(body, outline);
  root.updateMatrixWorld(true);
  body.bind(skeleton);
  outline.bind(skeleton, body.bindMatrix);
  body.frustumCulled = false;
  outline.frustumCulled = false;

  const tri = (g: THREE.BufferGeometry): number => (g.index?.count ?? g.attributes.position!.count) / 3;

  const rest = {} as KaijuModel['rest'];
  (Object.keys(bones) as BoneName[]).forEach((k) => {
    const b = bones[k];
    rest[k] = { position: b.position.clone(), rotation: b.rotation.clone(), scale: b.scale.clone() };
  });

  return {
    root,
    bones,
    rest,
    body,
    outline,
    stats: {
      bodyTriangles: tri(bodyGeom),
      outlineTriangles: tri(outlineGeom),
      drawCalls: 2,
      parts: parts.length
    },
    dispose: () => {
      bodyGeom.dispose();
      outlineGeom.dispose();
      skeleton.dispose();
    }
  };
}
