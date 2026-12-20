/* The lens and tube helpers the FLIR, NVG and CRT shaders call, ported from God's Eye View
   (src/styles/sensorWarp.js), Copyright (c) 2026 Bilawal Sidhu, MIT License:
   https://github.com/bilawalsidhu/gods-eye-view
   Only the GLSL side is kept: this app has no click pick on the warped picture. */

const KEYHOLE_OUTER_RADIUS = 1.05;
const TUBE_VIGNETTE_INNER_RADIUS = 1.0;
const TUBE_VIGNETTE_OUTER_RADIUS = 1.45;
const NVG = { k1: 0.25, k2: 0.075 };
const CRT = { k1: 0.4, k2: 0 };
const FLIR = { k1: 0, k2: 0 };

const glslFloat = (n: number): string => (Number.isInteger(n) ? n.toFixed(1) : String(n));

export const SENSOR_WARP_GLSL = /* glsl */ `
    const float SENSOR_KEYHOLE_OUTER_RADIUS = ${glslFloat(KEYHOLE_OUTER_RADIUS)};
    const float SENSOR_TUBE_INNER_RADIUS = ${glslFloat(TUBE_VIGNETTE_INNER_RADIUS)};
    const float SENSOR_TUBE_OUTER_RADIUS = ${glslFloat(TUBE_VIGNETTE_OUTER_RADIUS)};
    const float SENSOR_NVG_K1 = ${glslFloat(NVG.k1)};
    const float SENSOR_NVG_K2 = ${glslFloat(NVG.k2)};
    const float SENSOR_CRT_K1 = ${glslFloat(CRT.k1)};
    const float SENSOR_CRT_K2 = ${glslFloat(CRT.k2)};
    const float SENSOR_FLIR_K1 = ${glslFloat(FLIR.k1)};
    const float SENSOR_FLIR_K2 = ${glslFloat(FLIR.k2)};

    vec2 sensorBarrel(vec2 uv, float k1, float k2) {
      vec2 c = uv * 2.0 - 1.0;
      float r2 = dot(c, c);
      c *= 1.0 + k1 * r2 + k2 * r2 * r2;
      return c * 0.5 + 0.5;
    }

    float sensorApertureRadius(vec2 uv, vec2 dims) {
      vec2 c = uv * 2.0 - 1.0;
      c.x *= dims.x / dims.y;
      return length(c);
    }

    float sensorTubeMask(float radius) {
      return pow(1.0 - smoothstep(SENSOR_TUBE_INNER_RADIUS, SENSOR_TUBE_OUTER_RADIUS, radius), 0.7);
    }
`;
