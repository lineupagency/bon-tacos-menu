// Android AR for the rice box (the customer's own top can't go through Google's AR viewer).
// A ring follows the table under the middle of the screen; anything more than ~1 m below the phone (the floor) is ignored.
// Tap places the bowl and pins it there (with an anchor when the phone supports it); tap again to move it.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { XREstimatedLight } from "three/addons/webxr/XREstimatedLight.js";

export async function supported() {
  try { return !!navigator.xr && await navigator.xr.isSessionSupported("immersive-ar"); } catch (e) { return false; }
}

export async function start({ src, top, env, ui, hint, closeBtn, say }) {
  // ask for the camera straight away (the browser only allows it right after the tap), load the bowl while it opens
  ui.hidden = false;
  let session;
  try {
    session = await navigator.xr.requestSession("immersive-ar", { requiredFeatures: ["hit-test", "local"], optionalFeatures: ["dom-overlay", "anchors", "light-estimation"], domOverlay: { root: ui } });
  } catch (e) { ui.hidden = true; throw e; }
  say("search");
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.setSize(innerWidth, innerHeight);
  renderer.xr.enabled = true; renderer.xr.setReferenceSpaceType("local");
  renderer.toneMapping = THREE.NeutralToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.style.display = "none"; document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  // light: a warm café environment until the phone reports the room's own light, then the room's light and colour
  const hemi = new THREE.HemisphereLight(0xffffff, 0x8a7a66, .7), sun = new THREE.DirectionalLight(0xffffff, .9);
  sun.position.set(.3, 1, .4); scene.add(hemi, sun);
  let cafe = null, roomLight = false;
  if (env) new RGBELoader().loadAsync(env).then(t => {
    const pm = new THREE.PMREMGenerator(renderer); cafe = pm.fromEquirectangular(t).texture; t.dispose(); pm.dispose();
    if (!roomLight) scene.environment = cafe;
  }).catch(() => { hemi.intensity = 2.4; sun.intensity = 1.4; });
  else { hemi.intensity = 2.4; sun.intensity = 1.4; }
  const xrLight = new XREstimatedLight(renderer);
  xrLight.addEventListener("estimationstart", () => {
    roomLight = true; scene.add(xrLight); scene.remove(hemi, sun);
    if (xrLight.environment) scene.environment = xrLight.environment;
  });
  xrLight.addEventListener("estimationend", () => {
    roomLight = false; scene.remove(xrLight); scene.add(hemi, sun); scene.environment = cafe;
  });

  let gltf;
  try { gltf = await new GLTFLoader().loadAsync(src); } catch (e) { session.end().catch(() => {}); ui.hidden = true; throw e; }
  const model = gltf.scene;
  if (top) {
    const tex = new THREE.CanvasTexture(top); tex.flipY = false; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    model.traverse(o => { if (o.isMesh && o.material && o.material.name === "top") { o.material.map = tex; o.material.needsUpdate = true; } });
  }
  const size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
  // soft contact shadow so it sits on the table
  const sc = document.createElement("canvas"); sc.width = sc.height = 128;
  const sx = sc.getContext("2d"), g = sx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(0,0,0,.55)"); g.addColorStop(.55, "rgba(0,0,0,.3)"); g.addColorStop(1, "rgba(0,0,0,0)");
  sx.fillStyle = g; sx.fillRect(0, 0, 128, 128);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2; shadow.scale.set(size.x * 1.5, size.z * 1.5, 1); shadow.position.y = .001;
  const item = new THREE.Group(); item.add(shadow, model); item.visible = false; scene.add(item);
  const r = Math.max(size.x, size.z) / 2;
  const ring = new THREE.Mesh(new THREE.RingGeometry(r * 1.05, r * 1.2, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .9 }));
  ring.matrixAutoUpdate = false; ring.visible = false; scene.add(ring);

  await renderer.xr.setSession(session);
  const local = renderer.xr.getReferenceSpace();
  const viewer = await session.requestReferenceSpace("viewer");
  const source = await session.requestHitTestSource({ space: viewer });
  let placed = false, last = null, anchor = null, found = false;
  const m = new THREE.Matrix4(), up = new THREE.Vector3(), pos = new THREE.Vector3(), q = new THREE.Quaternion(), sc3 = new THREE.Vector3();

  function onSelect() {
    if (placed) { placed = false; if (anchor) { try { anchor.delete(); } catch (e) {} anchor = null; } say(found ? "tap" : "search"); return; }
    if (!last) return;
    m.fromArray(last.pose.transform.matrix); m.decompose(pos, q, sc3);
    const cam = renderer.xr.getCamera(); const yaw = Math.atan2(cam.position.x - pos.x, cam.position.z - pos.z);
    item.position.copy(pos); item.rotation.set(0, yaw, 0); item.visible = true; ring.visible = false; placed = true; say("placed");
    if (last.hit.createAnchor) last.hit.createAnchor().then(a => { if (placed) anchor = a; else a.delete(); }).catch(() => {});
    if (navigator.vibrate) navigator.vibrate(15);
  }
  session.addEventListener("select", onSelect);
  closeBtn.addEventListener("beforexrselect", e => e.preventDefault());
  const end = () => session.end().catch(() => {});
  closeBtn.addEventListener("click", end, { once: true });

  renderer.setAnimationLoop((t, frame) => {
    if (!frame) return;
    const vp = frame.getViewerPose(local);
    if (!placed && vp) {
      last = null;
      for (const hit of frame.getHitTestResults(source)) {
        const pose = hit.getPose(local); if (!pose) continue;
        m.fromArray(pose.transform.matrix); up.setFromMatrixColumn(m, 1);
        const drop = vp.transform.position.y - pose.transform.position.y;
        if (up.y > .9 && drop > .1 && drop < 1.0) { last = { hit, pose }; break; }   // a table-like surface, not the floor
      }
      ring.visible = !!last;
      if (last) ring.matrix.fromArray(last.pose.transform.matrix);
      if (!!last !== found) { found = !!last; say(found ? "tap" : "search"); }
    }
    if (placed && anchor) {
      const ap = frame.getPose(anchor.anchorSpace, local);
      if (ap) { m.fromArray(ap.transform.matrix); m.decompose(pos, q, sc3); item.position.copy(pos); }
    }
    renderer.render(scene, camera);
  });

  await new Promise(done => session.addEventListener("end", done, { once: true }));
  renderer.setAnimationLoop(null); ui.hidden = true;
  if (anchor) { try { anchor.delete(); } catch (e) {} }
  renderer.dispose(); renderer.domElement.remove();
}
