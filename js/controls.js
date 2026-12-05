/* Controls, the same as on arteeh.com: WASD (Shift to run), a touch joystick on phones,
   the left thumbstick to walk and the right one to snap-turn in VR.
   Walking goes through aframe-extras' movement-controls, so the navmesh still keeps you on the island. */

const joy = { x: 0, y: 0 };

// Joystick and left thumbstick, as a movement-controls input ("stick" in its controls list).
AFRAME.registerComponent("stick-controls", {
  schema: { enabled: { default: true } },
  init() {
    this.stick = { x: 0, y: 0 };
    this.v = new THREE.Vector3();
    document.querySelector("#left-hand")?.addEventListener("thumbstickmoved", (e) => {
      this.stick.x = e.detail.x;
      this.stick.y = e.detail.y;
    });
  },
  input() {
    let x = joy.x, y = -joy.y;
    if (Math.hypot(this.stick.x, this.stick.y) > 0.15) { x += this.stick.x; y += this.stick.y; }
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    return this.v.set(x, 0, y);
  },
  isVelocityActive() {
    return this.data.enabled && this.input().lengthSq() > 0.0001;
  },
  getVelocityDelta() {
    return this.input().clone();
  },
});

// Vary the starting point on the arrival path, not inside the greenhouse or off the island.
AFRAME.registerComponent("visitor-spawn", {
  init() {
    const floor = this.el.sceneEl.querySelector("[nav-mesh]");
    const choose = () => {
      const mesh = floor.getObject3D("mesh");
      if (!mesh) return;
      mesh.updateWorldMatrix(true, true);
      const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
      for (let i = 0; i < 16; i++) {
        const angle = Math.random() * Math.PI * 2;
        const radius = 1.65 * Math.sqrt(Math.random());
        ray.ray.origin.set(8.6 + radius * Math.cos(angle), 2, 4 + radius * Math.sin(angle));
        const [ground] = ray.intersectObject(mesh, true);
        // Reject gaps around props and the steep part of the rim.
        if (!ground || ground.point.y < -.22) continue;
        this.el.object3D.position.copy(ground.point);
        this.el.components["movement-controls"]?.updateNavLocation();
        break;
      }
    };
    if (floor.getObject3D("mesh")) choose();
    else floor.addEventListener("model-loaded", choose, {once: true});
  }
});

// Right thumbstick: turn 30° at a time, around your head so you don't slide sideways.
AFRAME.registerComponent("snap-turn", {
  init() {
    this.turned = false;
    this.head = new THREE.Vector3();
    document.querySelector("#right-hand")?.addEventListener("thumbstickmoved", (e) => this.turn(e.detail.x));
  },
  turn(x) {
    if (Math.abs(x) < 0.3) { this.turned = false; return; }
    if (this.turned || Math.abs(x) < 0.75) return;
    this.turned = true;
    const rig = this.el.object3D, a = x > 0 ? -Math.PI / 6 : Math.PI / 6;
    this.el.sceneEl.camera.getWorldPosition(this.head);
    const off = rig.position.clone().sub(this.head).applyAxisAngle(THREE.Object3D.DEFAULT_UP, a);
    rig.position.set(this.head.x + off.x, rig.position.y, this.head.z + off.z);
    rig.rotation.y += a;
  },
});

// Touch joystick, bottom left on phones and tablets.
window.addEventListener("DOMContentLoaded", () => {
  const pad = document.getElementById("joy"), knob = document.getElementById("knob");
  if (!pad) return;
  let id = null;
  const move = (e) => {
    const b = pad.getBoundingClientRect();
    let dx = e.clientX - (b.left + b.width / 2), dy = e.clientY - (b.top + b.height / 2);
    const max = b.width / 2, l = Math.hypot(dx, dy);
    if (l > max) { dx *= max / l; dy *= max / l; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    joy.x = dx / max;
    joy.y = -dy / max;
  };
  pad.addEventListener("pointerdown", (e) => { id = e.pointerId; pad.setPointerCapture(id); move(e); e.preventDefault(); });
  pad.addEventListener("pointermove", (e) => { if (e.pointerId === id) move(e); });
  const end = (e) => { if (e.pointerId !== id) return; id = null; joy.x = joy.y = 0; knob.style.transform = ""; };
  pad.addEventListener("pointerup", end);
  pad.addEventListener("pointercancel", end);
});
