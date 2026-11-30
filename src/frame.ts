import * as THREE from 'three';

// The playfield is built in a "table frame": x across (-10..10), z down the slope (-18 top .. +20 exit),
// y along the table normal. The frame is tilted around X so +z runs downhill.
export const TILT = THREE.MathUtils.degToRad(11);
export const TABLE_Q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), TILT);
export const TABLE_QI = TABLE_Q.clone().invert();
export const TABLE_O = new THREE.Vector3(0, 0, 0);

const _v = new THREE.Vector3();

export function toWorld(x: number, y: number, z: number, out = new THREE.Vector3()) {
  return out.set(x, y, z).applyQuaternion(TABLE_Q).add(TABLE_O);
}
export function dirToWorld(x: number, y: number, z: number, out = new THREE.Vector3()) {
  return out.set(x, y, z).applyQuaternion(TABLE_Q);
}
export function toLocal(p: { x: number; y: number; z: number }, out = new THREE.Vector3()) {
  return out.set(p.x, p.y, p.z).sub(TABLE_O).applyQuaternion(TABLE_QI);
}
export function dirToLocal(p: { x: number; y: number; z: number }, out = new THREE.Vector3()) {
  return out.set(p.x, p.y, p.z).applyQuaternion(TABLE_QI);
}
/** world quaternion for a rotation of `yaw` radians around the table normal */
export function tableYawQ(yaw: number, out = new THREE.Quaternion()) {
  return out.setFromAxisAngle(_v.set(0, 1, 0), yaw).premultiply(TABLE_Q);
}
