// Builds a small 3D model of the customer's order in the browser and returns it as a GLB file (metres, y up).
// Tacos: the photo's own outline, given thickness like a pressed parcel, with the photo on top.
// Rice box: a kraft bowl with the customer's composed top-down picture as its top.
// model-viewer shows it, places it in AR at true size, and makes the iPhone (USDZ) version itself.
import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

// Outline of the opaque part of a cut-out photo: rays from the centre, smoothed. Points in 0..1 image space (y down).
function outline(img, rays = 180) {
  const W = 240, H = Math.round(W * img.naturalHeight / img.naturalWidth);
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0, W, H);
  const a = x.getImageData(0, 0, W, H).data;
  const solid = (i, j) => i >= 0 && j >= 0 && i < W && j < H && a[(j * W + i) * 4 + 3] > 140;
  const cx = W / 2, cy = H / 2, max = Math.hypot(W, H) / 2, rs = [];
  for (let k = 0; k < rays; k++) {
    const t = k / rays * Math.PI * 2, dx = Math.cos(t), dy = Math.sin(t);
    let r = max; while (r > 1 && !solid(Math.round(cx + dx * r), Math.round(cy + dy * r))) r -= .5;
    rs.push(r);
  }
  const sm = rs.map((_, k) => { let s = 0; for (let d = -3; d <= 3; d++) s += rs[(k + d + rays) % rays]; return s / 7; });
  return sm.map((r, k) => { const t = k / rays * Math.PI * 2; return [(cx + Math.cos(t) * r) / W, (cy + Math.sin(t) * r) / H]; });
}

function photoTexture(img, fill, size = 1024) {
  const c = document.createElement("canvas"), k = size / Math.max(img.naturalWidth, img.naturalHeight);
  c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  const x = c.getContext("2d"); x.fillStyle = fill; x.fillRect(0, 0, c.width, c.height);
  // grow the photo's edge colours outward under it, so the rounded sides never show the transparent border
  for (const r of [24, 16, 10, 6, 3]) for (let k = 0; k < 16; k++) { const t = k / 16 * Math.PI * 2; x.drawImage(img, Math.cos(t) * r, Math.sin(t) * r, c.width, c.height); }
  x.drawImage(img, 0, 0, c.width, c.height);
  return canvasTexture(c);
}
function canvasTexture(c) { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; }
const mat = (o) => new THREE.MeshStandardMaterial(Object.assign({ roughness: .85, metalness: 0 }, o));

function tacos({ img, width, thick, side }) {
  const w = width, h = width * img.naturalHeight / img.naturalWidth;
  const bt = thick * .42, bs = Math.min(.01, w * .045);           // rounded edge: how far it bulges up and out
  const pts = outline(img).map(([u, v]) => {
    const x = (u - .5) * w, y = (.5 - v) * h, d = Math.hypot(x, y), k = d > bs ? (d - bs) / d : 0;
    return new THREE.Vector2(x * k, y * k);
  });
  const shape = new THREE.Shape(pts);
  // the photo lies on top exactly where it is in the picture; the rounded edge picks up the photo's own outer rim
  const at = (v, i, k = 1) => new THREE.Vector2(v[i * 3] / w * k + .5, v[i * 3 + 1] / h * k + .5);
  const uv = { generateTopUV: (g, v, a, b, c) => [at(v, a), at(v, b), at(v, c)], generateSideWallUV: (g, v, a, b, c, d) => [a, b, c, d].map(i => at(v, i, .97)) };
  const geo = new THREE.ExtrudeGeometry(shape, { depth: Math.max(.001, thick - 2 * bt), bevelEnabled: true, bevelThickness: bt, bevelSize: bs, bevelSegments: 6, curveSegments: 6, UVGenerator: uv });
  geo.rotateX(-Math.PI / 2); geo.translate(0, bt, 0);
  geo.deleteAttribute("normal");
  const smooth = mergeVertices(geo, 1e-5); smooth.computeVertexNormals();   // one smooth surface, no flat facets
  return new THREE.Mesh(smooth, mat({ map: photoTexture(img, side) }));
}

function bowl({ canvas, diameter, height, kraft }) {
  const R = diameter / 2, r0 = R * .74, H = height, g = new THREE.Group();
  const prof = [[0, 0], [r0 - .006, 0], [r0, .004], [R - .003, H - .004], [R, H], [R - .0035, H + .0012], [R - .005, H - .002]].map(([x, y]) => new THREE.Vector2(x, y));
  g.add(new THREE.Mesh(new THREE.LatheGeometry(prof, 72), mat({ color: new THREE.Color(kraft), roughness: .95, side: THREE.DoubleSide })));
  const top = new THREE.CircleGeometry(R - .0015, 96); top.rotateX(-Math.PI / 2); top.translate(0, H - .0008, 0);
  g.add(new THREE.Mesh(top, mat({ map: canvasTexture(canvas) })));
  return g;
}

export async function buildGLB(spec) {
  const scene = new THREE.Scene(), obj = spec.kind === "rice" ? bowl(spec) : tacos(spec);
  obj.name = spec.name || "bon-tacos"; scene.add(obj);
  const box = new THREE.Box3().setFromObject(obj), size = box.getSize(new THREE.Vector3());
  const buf = await new GLTFExporter().parseAsync(scene, { binary: true, maxTextureSize: 1024 });
  return { url: URL.createObjectURL(new Blob([buf], { type: "model/gltf-binary" })), size: { w: size.x, h: size.y, d: size.z } };
}
