/** Procedural pigment boundary shared by the video and its outward splatter. */
export const inkField = /* glsl */ `
float inkHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float inkNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(inkHash(i), inkHash(i + vec2(1,0)), f.x),
             mix(inkHash(i + vec2(0,1)), inkHash(i + vec2(1,1)), f.x), f.y);
}
float inkFbm(vec2 p) {
  float n = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { n += a * inkNoise(p); p = p * 2.03 + 7.1; a *= 0.5; }
  return n;
}
float inkDistance(vec2 uv, float style, float time) {
  vec2 q = uv * 2.0 - 1.0;
  float grain = inkFbm(q * vec2(9.0, 12.0) + vec2(time * 0.045, 0.0));
  if (style > 1.5) {
    float fibres = inkNoise(vec2(q.x * 2.0, q.y * 95.0));
    float sides = abs(q.x + 0.09 * sin(q.y * 5.0)) - (0.87 + fibres * 0.1);
    return max(sides, abs(q.y) - (0.83 + grain * 0.16));
  }
  float shape = pow(pow(abs(q.x), 6.0) + pow(abs(q.y), 6.0), 1.0 / 6.0);
  return shape - (0.83 + grain * 0.20);
}
float inkCoverage(vec2 uv, float style, float progress, float time) {
  float boundary = inkDistance(uv, style, time);
  float edge = 1.0 - smoothstep(-0.012, 0.012, boundary);
  float spread;
  if (style > 1.5) {
    spread = uv.x + 0.13 * inkFbm(vec2(uv.x * 6.0, uv.y * 35.0));
  } else {
    spread = length((uv - vec2(0.45, 0.48)) * vec2(1.0, 0.9)) + 0.18 * inkFbm(uv * 14.0);
  }
  float wet = 1.0 - smoothstep(progress * 1.45 - 0.12, progress * 1.45 - 0.04, spread);
  return edge * wet * smoothstep(0.0, 0.06, progress);
}
`;
