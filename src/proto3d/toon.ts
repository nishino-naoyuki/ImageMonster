import * as THREE from 'three';

/** 3階調のトゥーン用グラデーションマップ（設計書08 §4.1：NearestFilterでシャープな境界） */
export function createToonGradient(): THREE.DataTexture {
  const tones = [125, 200, 255];
  const data = new Uint8Array(tones.length * 4);
  tones.forEach((v, i) => {
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  });
  const tex = new THREE.DataTexture(data, tones.length, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export function createToonMaterial(gradientMap: THREE.Texture): THREE.MeshToonMaterial {
  return new THREE.MeshToonMaterial({ vertexColors: true, gradientMap });
}

/**
 * 背面押し出し法（Inverted Hull）の輪郭線マテリアル（設計書08 §4.1 方式A）。
 * 頂点属性 outlineW（部位ごとの太さ）だけ法線方向に押し出し、裏面のみ単色で描く。
 * SkinnedMesh 用にスキニング処理を通してから押し出す。
 */
export function createOutlineMaterial(color = 0x1b1412): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uScale: { value: 1.0 }
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <skinning_pars_vertex>
      attribute float outlineW;
      uniform float uScale;
      void main() {
        #include <skinbase_vertex>
        #include <beginnormal_vertex>
        #include <skinnormal_vertex>
        #include <begin_vertex>
        #include <skinning_vertex>
        transformed += normalize(objectNormal) * outlineW * uScale;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      void main() {
        gl_FragColor = vec4(uColor, 1.0);
      }
    `
  });
}

/** 丸影（Blob Shadow）。設計書08 §5.2 のスマホ向け影方式。 */
export function createBlobShadow(radius: number): THREE.Mesh {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(0,40,60,0.45)');
    g.addColorStop(0.6, 'rgba(0,40,60,0.25)');
    g.addColorStop(1, 'rgba(0,40,60,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(radius * 2, radius * 2),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.002;
  return mesh;
}
