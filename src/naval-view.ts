import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput } from 'maplibre-gl';
import { createNavalWater } from './naval-water';

export interface NavalViewOptions {
  longitude: number;
  latitude: number;
  heading?: number;
  altitude?: number;
  id?: string;
}

/** Decorative, unarmed 3D vessel overlay. Call map.addLayer(createNavalView(options)). */
export function createNavalView(options: NavalViewOptions): CustomLayerInterface {
  let renderer: THREE.WebGLRenderer;
  let map: { triggerRepaint(): void };
  let removed = false;
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  const vessel = new THREE.Group();
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const hullMaterial = new THREE.MeshStandardMaterial({ color: 0x52646d, roughness: 0.8 });
  const deckMaterial = new THREE.MeshStandardMaterial({ color: 0x83949b, roughness: 0.75 });
  const glassMaterial = new THREE.MeshStandardMaterial({ color: 0x203944, roughness: 0.35 });

  function box(w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    vessel.add(mesh);
  }

  const shape = new THREE.Shape();
  shape.moveTo(-8, -42);
  shape.lineTo(8, -42);
  shape.lineTo(13, 25);
  shape.lineTo(0, 55);
  shape.lineTo(-13, 25);
  shape.closePath();
  const hull = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 5, bevelEnabled: false }), hullMaterial);
  hull.rotation.x = -Math.PI / 2;
  vessel.add(hull);

  box(18, 2, 32, 0, 6, 5, deckMaterial);
  box(14, 6, 14, 0, 9, 8, hullMaterial);
  box(12, 2, 12, 0, 13, 9, glassMaterial);
  box(2, 12, 2, 0, 13, 4, deckMaterial);
  vessel.rotation.y = -(options.heading ?? 0) * Math.PI / 180;
  scene.add(vessel);
  const water = createNavalWater(vessel.rotation.y);
  scene.add(water.mesh);
  scene.add(new THREE.AmbientLight(0xffffff, 1.2));
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(40, 100, 60);
  scene.add(sun);

  const origin = MercatorCoordinate.fromLngLat([options.longitude, options.latitude], options.altitude ?? 0);
  const scale = origin.meterInMercatorCoordinateUnits();

  return {
    id: options.id ?? 'naval-view',
    type: 'custom',
    renderingMode: '3d',
    onAdd(owner, gl) {
      map = owner;
      renderer = new THREE.WebGLRenderer({ canvas: owner.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
      const modelUrl = import.meta.env.BASE_URL + 'models/aircraft/11_low_poly_us_navy_ddg-51_uss_arleigh_burke..glb';
      new GLTFLoader().load(modelUrl, gltf => {
        const model = gltf.scene;
        if (removed) return;
        const bounds = new THREE.Box3().setFromObject(model);
        const size = bounds.getSize(new THREE.Vector3());
        const center = bounds.getCenter(new THREE.Vector3());
        const length = Math.max(size.x, size.z);
        if (!Number.isFinite(length) || length <= 0) return;
        const factor = 155 / length;
        model.position.set(-center.x * factor, -bounds.min.y * factor, -center.z * factor);
        model.scale.setScalar(factor);
        for (const child of [...vessel.children]) {
          vessel.remove(child);
          if (child instanceof THREE.Mesh) child.geometry.dispose();
        }
        vessel.add(model);
        owner.triggerRepaint();
      }, undefined, error => console.warn('Naval model unavailable; using fallback.', error));
    },
    prerender() {
      renderer.resetState();
      water.update(renderer, performance.now());
    },
    render(gl: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput) {
      const projection = new THREE.Matrix4().fromArray(args.defaultProjectionData.fallbackMatrix);
      const transform = new THREE.Matrix4()
        .makeTranslation(origin.x, origin.y, origin.z)
        .scale(new THREE.Vector3(scale, -scale, scale));
      const upright = new THREE.Matrix4().makeRotationX(Math.PI / 2);
      camera.projectionMatrix = projection.multiply(transform).multiply(upright);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      water.look(camera.projectionMatrixInverse);
      renderer.resetState();
      renderer.setViewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      renderer.render(scene, camera);
      // Keep drawing while the view is open, so the water moves.
      if (!still) map.triggerRepaint();
    },
    onRemove() {
      removed = true;
      vessel.traverse(object => {
        if (object instanceof THREE.Mesh) { object.geometry.dispose(); (Array.isArray(object.material) ? object.material : [object.material]).forEach(material => material.dispose()); }
      });
      hullMaterial.dispose();
      deckMaterial.dispose();
      glassMaterial.dispose();
      water.dispose();
      renderer?.dispose();
    },
  };
}
