const _lut: string[] = Array.from({ length: 256 }, (_, i) => (i < 16 ? '0' : '') + i.toString(16))

let _seed = 1234567

const DEG2RAD = Math.PI / 180
const RAD2DEG = 180 / Math.PI

function generateUUID() {
  const d0 = (Math.random() * 0xffffffff) | 0
  const d1 = (Math.random() * 0xffffffff) | 0
  const d2 = (Math.random() * 0xffffffff) | 0
  const d3 = (Math.random() * 0xffffffff) | 0
  const uuid =
    _lut[d0 & 0xff] +
    _lut[(d0 >> 8) & 0xff] +
    _lut[(d0 >> 16) & 0xff] +
    _lut[(d0 >> 24) & 0xff] +
    '-' +
    _lut[d1 & 0xff] +
    _lut[(d1 >> 8) & 0xff] +
    '-' +
    _lut[((d1 >> 16) & 0x0f) | 0x40] +
    _lut[(d1 >> 24) & 0xff] +
    '-' +
    _lut[(d2 & 0x3f) | 0x80] +
    _lut[(d2 >> 8) & 0xff] +
    '-' +
    _lut[(d2 >> 16) & 0xff] +
    _lut[(d2 >> 24) & 0xff] +
    _lut[d3 & 0xff] +
    _lut[(d3 >> 8) & 0xff] +
    _lut[(d3 >> 16) & 0xff] +
    _lut[(d3 >> 24) & 0xff]

  return 'id:' + uuid.toLowerCase()
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function euclideanModulo(n: number, m: number) {
  return ((n % m) + m) % m
}

function mapLinear(x: number, a1: number, a2: number, b1: number, b2: number) {
  return b1 + ((x - a1) * (b2 - b1)) / (a2 - a1)
}

function inverseLerp(x: number, y: number, value: number) {
  return x !== y ? (value - x) / (y - x) : 0
}

function lerp(x: number, y: number, t: number) {
  return (1 - t) * x + t * y
}

function damp(x: number, y: number, lambda: number, dt: number) {
  return lerp(x, y, 1 - Math.exp(-lambda * dt))
}

function pingpong(x: number, length = 1) {
  return length - Math.abs(euclideanModulo(x, length * 2) - length)
}

function smoothstep(x: number, min: number, max: number) {
  if (x <= min) return 0
  if (x >= max) return 1
  x = (x - min) / (max - min)
  return x * x * (3 - 2 * x)
}

function smootherstep(x: number, min: number, max: number) {
  if (x <= min) return 0
  if (x >= max) return 1
  x = (x - min) / (max - min)
  return x * x * x * (x * (x * 6 - 15) + 10)
}

function randInt(low: number, high: number) {
  return low + Math.floor(Math.random() * (high - low + 1))
}

function randFloat(low: number, high: number) {
  return low + Math.random() * (high - low)
}

function randFloatSpread(range: number) {
  return range * (0.5 - Math.random())
}

function seededRandom(s: number) {
  if (s !== undefined) _seed = s
  let t = (_seed += 0x6d2b79f5)
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

function degToRad(degrees: number) {
  return degrees * DEG2RAD
}

function radToDeg(radians: number) {
  return radians * RAD2DEG
}

function isPowerOfTwo(value: number) {
  return (value & (value - 1)) === 0 && value !== 0
}

function ceilPowerOfTwo(value: number) {
  return Math.pow(2, Math.ceil(Math.log(value) / Math.LN2))
}

function floorPowerOfTwo(value: number) {
  return Math.pow(2, Math.floor(Math.log(value) / Math.LN2))
}

export {
  ceilPowerOfTwo,
  clamp,
  damp,
  DEG2RAD,
  degToRad,
  euclideanModulo,
  floorPowerOfTwo,
  generateUUID,
  inverseLerp,
  isPowerOfTwo,
  lerp,
  mapLinear,
  pingpong,
  RAD2DEG,
  radToDeg,
  randFloat,
  randFloatSpread,
  randInt,
  seededRandom,
  smootherstep,
  smoothstep
}
