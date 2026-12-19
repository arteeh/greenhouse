(() => {
  const THREE = AFRAME.THREE;
  const MAX_STEP_HEIGHT = 0.65;
  const MIN_PORTAL_Y = -0.22;
  const MIN_PORTAL_NORMAL_Y = 0.85;
  const DOWN = new THREE.Vector3(0, -1, 0);

  let navMesh = null;
  const ray = new THREE.Raycaster();
  const origin = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const normalMatrix = new THREE.Matrix3();

  function refreshNavMesh(floorEl) {
    const mesh = floorEl?.getObject3D('mesh');
    if (!mesh) return null;
    mesh.updateWorldMatrix(true, true);
    navMesh = mesh;
    return navMesh;
  }

  function sampleGround(x, z, refY) {
    if (!navMesh) return null;
    const startY = Number.isFinite(refY) ? Math.max(refY + 2.5, 5) : 5;
    origin.set(x, startY, z);
    ray.set(origin, DOWN);
    const hits = ray.intersectObject(navMesh, true);
    if (!hits.length) return null;
    if (!Number.isFinite(refY)) return hits[0];
    let best = hits[0];
    let bestDy = Math.abs(best.point.y - refY);
    for (let i = 1; i < hits.length; i += 1) {
      const dy = Math.abs(hits[i].point.y - refY);
      if (dy < bestDy) {
        best = hits[i];
        bestDy = dy;
      }
    }
    return best;
  }

  function pathWalkable(from, toX, toZ) {
    const dist = Math.hypot(toX - from.x, toZ - from.z);
    const steps = Math.max(1, Math.ceil(dist / 0.25));
    let curY = from.y;
    let lastHit = null;
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      const x = from.x + (toX - from.x) * t;
      const z = from.z + (toZ - from.z) * t;
      const hit = sampleGround(x, z, curY);
      if (!hit) return null;
      if (Math.abs(hit.point.y - curY) > MAX_STEP_HEIGHT) return null;
      curY = hit.point.y;
      lastHit = hit;
    }
    return lastHit;
  }

  function constrain(from, to) {
    if (!from || !to) return (to || from || new THREE.Vector3()).clone();
    if (!navMesh) return from.clone();
    const direct = pathWalkable(from, to.x, to.z);
    if (direct) return direct.point.clone();

    const slideX = Math.abs(to.x - from.x) > 1e-4 ? pathWalkable(from, to.x, from.z) : null;
    if (slideX) return slideX.point.clone();
    const slideZ = Math.abs(to.z - from.z) > 1e-4 ? pathWalkable(from, from.x, to.z) : null;
    if (slideZ) return slideZ.point.clone();

    const stay = sampleGround(from.x, from.z, from.y);
    return stay ? stay.point.clone() : from.clone();
  }

  function validate(point) {
    if (!navMesh || !point || ![point.x, point.y, point.z].every(Number.isFinite)) return false;
    if (Math.hypot(point.x - 8.6, point.z - 4) < 2.45) return false;
    const hit = sampleGround(point.x, point.z, point.y);
    if (!hit) return false;
    if (hit.point.y < MIN_PORTAL_Y) return false;
    if (Math.abs(hit.point.y - point.y) > 0.75) return false;
    if (hit.face) {
      normalMatrix.getNormalMatrix(hit.object.matrixWorld);
      normal.copy(hit.face.normal).applyMatrix3(normalMatrix).normalize();
      if (normal.y < MIN_PORTAL_NORMAL_Y) return false;
    }
    return true;
  }

  function spawnOnArrivalPath(rig) {
    if (!navMesh || !rig) return;
    for (let i = 0; i < 16; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const radius = 1.65 * Math.sqrt(Math.random());
      const x = 8.6 + radius * Math.cos(angle);
      const z = 4 + radius * Math.sin(angle);
      const hit = sampleGround(x, z, 0.25);
      if (!hit || hit.point.y < MIN_PORTAL_Y) continue;
      rig.object3D.position.copy(hit.point);
      return;
    }
  }

  function install() {
    const scene = document.querySelector('a-scene');
    const rig = document.querySelector('#rig');
    const floor = scene?.querySelector('[data-floor]');
    if (!scene || !rig) return;

    const hook = () => {
      const controls = rig.components && rig.components['aw-controls'];
      if (controls) controls.constrain = constrain;
      const portals = scene.components && scene.components['aw-portals'];
      if (portals) {
        portals.validate = validate;
        portals.groundHeight = (p) => navMesh && sampleGround(p.x, p.z, p.y)?.point.y;
      }
    };

    const onNavReady = () => {
      if (refreshNavMesh(floor)) {
        spawnOnArrivalPath(rig);
        hook();
      }
    };

    if (floor) {
      if (floor.getObject3D('mesh')) onNavReady();
      else floor.addEventListener('model-loaded', onNavReady, { once: true });
    }

    rig.addEventListener('componentinitialized', (e) => {
      if (e.detail?.name === 'aw-controls') hook();
    });
    scene.addEventListener('componentinitialized', (e) => {
      if (e.detail?.name === 'aw-portals') hook();
    });
    const installObjectiveGraphics = () => {
      const G = window.AWorldsGraphics;
      const ctrl = G && G.getController(scene);
      if (!ctrl) return;
      const modelEls = scene.querySelectorAll('a-entity[gltf-model]');
      for (const el of modelEls) {
        const applyAniso = () => {
          const obj = el.getObject3D && el.getObject3D('mesh');
          if (obj) ctrl.registerAnisotropy(obj);
        };
        if (el.getObject3D && el.getObject3D('mesh')) applyAniso();
        else el.addEventListener('model-loaded', applyAniso, { once: true });
      }
      const skyEl = scene.querySelector('a-sky');
      const skyImg = document.getElementById('sky');
      const applySkyEnv = () => {
        if (skyEl) {
          const skyMesh = skyEl.getObject3D('mesh');
          if (skyMesh) ctrl.registerAnisotropy(skyMesh);
        }
        if (skyImg && skyImg.complete && skyImg.naturalWidth > 0) {
          const envTex = new THREE.Texture(skyImg);
          envTex.colorSpace = THREE.SRGBColorSpace;
          envTex.needsUpdate = true;
          ctrl.setEnvironmentFromTexture(envTex, {
            groundColor: '#244032',
            boost: 1.05,
            intensity: 0.72,
            probeIntensity: 0.38,
            zenith: '#2c4678',
            horizon: '#4a647a',
            nadir: '#263f30'
          });
        }
      };
      if (skyImg && skyImg.complete && skyImg.naturalWidth > 0) applySkyEnv();
      else if (skyImg) skyImg.addEventListener('load', applySkyEnv, { once: true });
    };

    const onSceneReady = () => {
      hook();
      installObjectiveGraphics();
    };
    if (scene.hasLoaded) onSceneReady();
    else scene.addEventListener('loaded', onSceneReady, { once: true });
  }

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', install, { once: true });
  } else {
    install();
  }
})();
