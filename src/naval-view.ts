import * as THREE from 'three';
import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput } from 'maplibre-gl';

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
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  const vessel = new THREE.Group();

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
    onAdd(map, gl) {
      renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
    },
    render(_gl: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput) {
      const projection = new THREE.Matrix4().fromArray(args.defaultProjectionData.fallbackMatrix);
      const transform = new THREE.Matrix4()
        .makeTranslation(origin.x, origin.y, origin.z)
        .scale(new THREE.Vector3(scale, -scale, scale));
      const upright = new THREE.Matrix4().makeRotationX(Math.PI / 2);
      camera.projectionMatrix = projection.multiply(transform).multiply(upright);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      renderer.resetState();
      renderer.render(scene, camera);
    },
    onRemove() {
      vessel.traverse(object => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      });
      hullMaterial.dispose();
      deckMaterial.dispose();
      glassMaterial.dispose();
      renderer?.dispose();
    },
  };
}
