/* Thermal look ported from Aegis Martin (src/components/VisionLooks.tsx).
   Palette follows God's Eye View (MIT). It colours by brightness, not by real temperature.
   The original is an SVG filter and CSS overlay; this is the same steps as one shader. */
import type { FilterShader } from './registry';

export const ironbowShader: FilterShader = {
  name: 'ironbow',
  uniforms: {},
  fragmentShader: /* glsl */ `
    uniform sampler2D colorTexture;
    uniform float intensity;
    in vec2 v_textureCoordinates;

    // Brightness to colour: seven evenly spaced stops.
    vec3 palette(float t) {
      const vec3 stops[7] = vec3[7](
        vec3(0.0, 0.0, 0.0),
        vec3(0.13, 0.0, 0.30),
        vec3(0.49, 0.0, 0.45),
        vec3(0.86, 0.10, 0.18),
        vec3(1.0, 0.55, 0.0),
        vec3(1.0, 0.91, 0.32),
        vec3(1.0, 1.0, 1.0)
      );
      float s = clamp(t, 0.0, 1.0) * 6.0;
      int i = int(min(floor(s), 5.0));
      return mix(stops[i], stops[i + 1], s - float(i));
    }

    void main() {
      vec2 uv = v_textureCoordinates;
      vec3 original = texture(colorTexture, uv).rgb;
      float luma = dot(original, vec3(0.299, 0.587, 0.114));
      // Lift the shadows, or a dark map stays black.
      vec3 color = palette(pow(luma, 0.75));

      // Scanlines: one dark line in every three screen pixels.
      float line = 1.0 - step(1.0, mod(gl_FragCoord.y / czm_pixelRatio, 3.0));
      color *= 1.0 - 0.16 * line;

      // Vignette: clear to 55% of the way to the corner, then darker.
      float edge = length(uv - 0.5) * 1.41421356;
      color *= 1.0 - 0.45 * clamp((edge - 0.55) / 0.45, 0.0, 1.0);

      out_FragColor = vec4(mix(original, color, intensity), 1.0);
    }
  `,
};
