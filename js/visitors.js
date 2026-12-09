/* Shared by Hub and Greenhouse. Front of the helmet points along camera -Z. */
(() => {
  const {room} = document.currentScript.dataset;
  const server = document.querySelector('meta[name="presence-server"]')?.content;
  if (!server) return;

  const url = new URL(server, location.href);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost')) {
    console.warn('Visitor presence needs an HTTPS relay.');
    return;
  }

  const template = '#visitor-robot-v1';
  const colors = [0x56c2ad, 0x729bf5, 0xefab61, 0xe27da8, 0xa595ef, 0xaec969, 0xec796f, 0x66c7e1];
  const THREE = AFRAME.THREE;

  function roundedBox(width, height, depth, radius, bevel) {
    const x = width / 2 - bevel;
    const y = height / 2 - bevel;
    const r = radius - bevel;
    const shape = new THREE.Shape();
    shape.moveTo(-x + r, -y);
    shape.lineTo(x - r, -y);
    shape.quadraticCurveTo(x, -y, x, -y + r);
    shape.lineTo(x, y - r);
    shape.quadraticCurveTo(x, y, x - r, y);
    shape.lineTo(-x + r, y);
    shape.quadraticCurveTo(-x, y, -x, y - r);
    shape.lineTo(-x, -y + r);
    shape.quadraticCurveTo(-x, -y, -x + r, -y);
    return new THREE.ExtrudeGeometry(shape, {
      depth: depth - 2 * bevel, bevelThickness: bevel, bevelSize: bevel,
      bevelSegments: 3, curveSegments: 5
    }).translate(0, 0, bevel - depth / 2);
  }

  function registerRobot() {
    const shell = roundedBox(.44, .36, .34, .095, .028);
    const bezel = roundedBox(.37, .22, .05, .07, .013);
    const visor = roundedBox(.33, .168, .036, .054, .009);
    const light = roundedBox(.244, .020, .014, .009, .004);
    const collar = new THREE.CylinderGeometry(.113, .147, .062, 24);
    const dark = new THREE.MeshStandardMaterial({color: 0x33394c, roughness: .48});
    const glass = new THREE.MeshStandardMaterial({color: 0x101421, roughness: .32});
    const glow = new THREE.MeshBasicMaterial({color: 0xe4f6ff});

    AFRAME.registerComponent('visitor-robot', {
      schema: {type: 'int', default: 0},
      init() {
        if (this.el.hasAttribute('visitor-pose')) return;
        this.paint = new THREE.MeshStandardMaterial({roughness: .46, emissiveIntensity: .24});
        const head = new THREE.Group();
        const piece = (geometry, material, y, z) => {
          const mesh = new THREE.Mesh(geometry, material);
          mesh.position.set(0, y, z);
          head.add(mesh);
        };
        piece(shell, this.paint, 0, 0);
        piece(bezel, dark, -.006, -.164);
        piece(visor, glass, -.006, -.188);
        piece(light, glow, -.012, -.207);
        piece(collar, dark, -.234, .014);
        this.el.setObject3D('robot', head);
      },
      update() {
        if (!this.paint) return;
        const color = colors[this.data] ?? colors[0];
        this.paint.color.setHex(color);
        this.paint.emissive.setHex(color);
      },
      remove() {
        this.el.removeObject3D('robot');
        this.paint?.dispose();
      }
    });

    AFRAME.registerComponent('visitor-pose', {
      init() {
        this.quaternion = new THREE.Quaternion();
        this.el.object3D.rotation.order = 'YXZ';
      },
      play() { this.follow(); },
      tick() { this.follow(); },
      follow() {
        const camera = this.el.sceneEl.camera;
        if (!camera) return;
        camera.getWorldPosition(this.el.object3D.position);
        camera.getWorldQuaternion(this.quaternion);
        this.el.object3D.quaternion.copy(this.quaternion);
      }
    });
  }

  function load(src, hash) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.integrity = 'sha384-' + hash;
      script.crossOrigin = 'anonymous';
      script.onload = resolve;
      script.onerror = reject;
      document.head.append(script);
    });
  }

  async function start(scene) {
    await load('https://cdn.jsdelivr.net/npm/socket.io-client@4.8.4/dist/socket.io.min.js',
      'fBrXvbDtHoeKWJ/hcA6M+YGueiDW+h45I7V6F2kD1S8bOkrF9rZYPLVkCR6BLR/1');
    await load('https://cdn.jsdelivr.net/npm/networked-aframe@0.14.3/dist/networked-aframe.min.js',
      'vjyzizGdx9JQNFZt+LsRQDFowACHsSSO4oI8S3d7bXMDHfQrOl8W/HHfX/utpsey');

    await load('https://cdn.jsdelivr.net/npm/open-easyrtc@2.1.8/api/easyrtc.js',
      'E74Jf8LerNEYjORZIYeYt2sRp2ImuagDd7Uqri7HPoHq3k5DQxM+QCxZrWhrlni6');
    easyrtc.setUseFreshIceEachPeerConnection(true);
    registerRobot();
    const robot = document.createElement('template');
    robot.id = template.slice(1);
    robot.innerHTML = '<a-entity visitor-robot></a-entity>';
    scene.querySelector('a-assets').append(robot);
    NAF.schemas.add({template, components: ['position', 'rotation', 'visitor-robot']});
    document.body.addEventListener('connected', () => {
      // The local entity carries pose and paint but never renders a helmet.
      const pose = document.createElement('a-entity');
      pose.setAttribute('visitor-pose', '');
      pose.setAttribute('visitor-robot', crypto.getRandomValues(new Uint8Array(1))[0] % colors.length);
      pose.setAttribute('visible', false);
      pose.setAttribute('networked', {template, attachTemplateToLocal: false});
      scene.append(pose);
    }, {once: true});
    const receive = NAF.connection.receivedData.bind(NAF.connection);
    NAF.connection.receivedData = (from, type, packet, source) => {
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(from) || from === NAF.clientId) return;
      const d = type === 'u' ? packet : type === 'um' && packet?.d?.length === 1 ? packet.d[0] : null;
      if (d?.template !== template || d.owner !== from) return;
      const parts = {};
      for (const [i, limit] of [[0, 32], [1, 361]]) {
        const v = d.components?.[i];
        if (v && [v.x,v.y,v.z].every(n => Number.isFinite(n) && Math.abs(n) <= limit))
          parts[i] = {x:v.x, y:v.y, z:v.z};
      }
      const color = d.components?.[2];
      if (Number.isInteger(color) && color >= 0 && color < colors.length) parts[2] = color;
      const full = d.isFirstSync === true;
      if (full && (!parts[0] || !parts[1] || parts[2] === undefined)) return;
      if (full) Object.assign(parts, {position:parts[0], rotation:parts[1]});
      receive(from, 'u', {networkId:'visitor-'+from, creator:from, owner:from, lastOwnerTime:0,
        template, persistent:false, parent:null, components:parts, isFirstSync:full}, source);
    };
    scene.setAttribute('networked-scene', {serverURL: url.origin, room, app: room, adapter: 'easyrtc', audio: false, video: false});
  }

  // Counts a walk through a portal on the relay; nothing else is sent.
  window.visitorPortal = id => window.easyrtc?.webSocket?.emit('portal', id);

  window.addEventListener('DOMContentLoaded', () => {
    const scene = document.querySelector('a-scene');
    const connect = () => start(scene).catch(error => console.warn('Visitor presence could not start.', error));
    if (scene.hasLoaded) connect();
    else scene.addEventListener('loaded', connect, {once: true});
  }, {once: true});
})();
