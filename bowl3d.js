// The customer's own rice box as a 3D model, built in the browser from the board picture (composeTop in zbuduj.html):
// the rice surface is raised where meat and toppings pile up, gets grain-sized bumps from the photo's own light and dark,
// and the sauces are shiny while the rest stays matte. The result is a GLB blob URL that model-viewer, iPhone Quick Look
// (model-viewer turns it into USDZ) and xr.js can all load.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";

// red channel of a canvas as 0..1 floats
function channel(cv) {
  const { width: w, height: h } = cv, d = cv.getContext("2d").getImageData(0, 0, w, h).data, a = new Float32Array(w * h);
  for (let i = 0; i < a.length; i++) a[i] = d[i * 4] / 255;
  return a;
}
function luminance(cv) {
  const { width: w, height: h } = cv, d = cv.getContext("2d").getImageData(0, 0, w, h).data, a = new Float32Array(w * h);
  for (let i = 0; i < a.length; i++) a[i] = (d[i * 4] * .299 + d[i * 4 + 1] * .587 + d[i * 4 + 2] * .114) / 255;
  return a;
}
// box blur, run twice (close to a gaussian), clamped at the edges
function blur(a, w, h, r) {
  const t = new Float32Array(a.length), n = 2 * r + 1;
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) {
      let s = 0; const row = y * w;
      for (let k = -r; k <= r; k++) s += a[row + Math.min(w - 1, Math.max(0, k))];
      for (let x = 0; x < w; x++) {
        t[row + x] = s / n;
        s += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += t[Math.min(h - 1, Math.max(0, k)) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = s / n;
        s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x];
      }
    }
  }
  return a;
}
function sample(a, w, h, u, v) {          // bilinear, u/v 0..1 with v down (glTF and canvas agree)
  const x = Math.min(w - 1.001, Math.max(0, u * (w - 1))), y = Math.min(h - 1.001, Math.max(0, v * (h - 1)));
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
  return (a[i] * (1 - fx) + a[i + 1] * fx) * (1 - fy) + (a[i + w] * (1 - fx) + a[i + w + 1] * fx) * fy;
}
function canvasOf(w, h, fill) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const k = c.getContext("2d"), img = k.createImageData(w, h); fill(img.data); k.putImageData(img, 0, 0); return c;
}
function texture(cv, srgb) {
  const t = new THREE.CanvasTexture(cv); t.flipY = false; t.userData.mimeType = "image/jpeg";
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; return t;
}

export async function build(src, { color, height, gloss, hmax }) {
  const gltf = await new GLTFLoader().loadAsync(src);
  let top = null;
  gltf.scene.traverse(o => { if (o.isMesh && o.material && o.material.name === "top") top = o; });
  if (!top) throw new Error("bowl model has no top");

  // 1. shape: lift the rice where things pile up (soft mounds, nothing pokes through the cup wall)
  const hw = height.width, hh = height.height, H = blur(channel(height), hw, hh, 11);
  const geo = top.geometry, pos = geo.attributes.position, uv = geo.attributes.uv;
  let rmax = 0;
  for (let i = 0; i < pos.count; i++) rmax = Math.max(rmax, Math.hypot(pos.getX(i), pos.getZ(i)));
  for (let i = 0; i < pos.count; i++) {
    const q = Math.hypot(pos.getX(i), pos.getZ(i)) / rmax, fade = q < .82 ? 1 : Math.max(0, 1 - (q - .82) / .16);
    pos.setY(i, pos.getY(i) + sample(H, hw, hh, uv.getX(i), uv.getY(i)) * hmax * fade);
  }
  pos.needsUpdate = true; geo.computeVertexNormals(); geo.computeBoundingBox(); geo.computeBoundingSphere();

  // 2. bumps: grain-sized detail from the picture's own light and dark (same recipe as build_models.py normal_map)
  const cw = color.width, ch = color.height, L = luminance(color), B = blur(Float32Array.from(L), cw, ch, 3);
  const D = new Float32Array(L.length);
  for (let i = 0; i < L.length; i++) D[i] = L[i] - B[i];
  blur(D, cw, ch, 1);
  const STRENGTH = 9 * 4;                    // Sobel in numpy is 4x a central difference
  const normal = canvasOf(cw, ch, d => {
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      const i = y * cw + x, xl = Math.max(0, x - 1), xr = Math.min(cw - 1, x + 1), yu = Math.max(0, y - 1), yd = Math.min(ch - 1, y + 1);
      const dx = (D[y * cw + xr] - D[y * cw + xl]) * STRENGTH / 2, dy = (D[yd * cw + x] - D[yu * cw + x]) * STRENGTH / 2;
      const l = Math.hypot(dx, dy, 1), o = i * 4;
      d[o] = (-dx / l * .5 + .5) * 255; d[o + 1] = (dy / l * .5 + .5) * 255; d[o + 2] = (1 / l * .5 + .5) * 255; d[o + 3] = 255;
    }
  });

  // 3. shine: sauce is glossy, meat a little, rice and veg matte (glTF reads roughness from green, metalness from blue)
  const gw = gloss.width, gh = gloss.height, G = blur(channel(gloss), gw, gh, 1);
  const rough = canvasOf(gw, gh, d => {
    for (let i = 0; i < G.length; i++) { const o = i * 4; d[o] = 255; d[o + 1] = (.9 - .58 * Math.min(1, G[i])) * 255; d[o + 2] = 0; d[o + 3] = 255; }
  });

  const m = top.material;
  m.map = texture(color, true);
  m.normalMap = texture(normal, false);
  m.roughnessMap = texture(rough, false); m.roughness = 1; m.metalness = 0;
  m.needsUpdate = true;

  const glb = await new GLTFExporter().parseAsync(gltf.scene, { binary: true, maxTextureSize: 1024 });
  return URL.createObjectURL(new Blob([glb], { type: "model/gltf-binary" }));
}
