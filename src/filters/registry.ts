/* The filters, in one order. The ids and the order follow God's Eye View's Look panel
   (src/ui/styleOrder.js, src/ui/visualPresets.js), Copyright (c) 2026 Bilawal Sidhu, MIT License:
   https://github.com/bilawalsidhu/gods-eye-view */
import { animeShader } from './anime';
import { retroShader } from './crt';
import { ironbowShader } from './ironbow';
import { nightVisionShader } from './nvg';
import { noirShader } from './noir';
import { thermalShader } from './thermal';

export type ShaderUniform = { default: number; min: number; max: number; label: string };

/** A second pass that draws into a texture the main pass then reads. */
export type ShaderPass = {
  name: string;
  /** The sampler the main shader reads this pass's picture through. */
  texture: string;
  /** The parameters this pass's shader reads. */
  uniforms: string[];
  fragmentShader: string;
};

export type FilterShader = {
  name: string;
  /** Steps per second of the shader's own clock (grain, haze). Absent: the picture is still. */
  timeHz?: number;
  passes?: ShaderPass[];
  uniforms: Record<string, ShaderUniform>;
  fragmentShader: string;
};

export const FILTER_ORDER = ['normal', 'thermal', 'whitehot', 'surveillance', 'retro', 'noir', 'anime'] as const;
export type FilterId = (typeof FILTER_ORDER)[number];

export const SHADERS: Record<Exclude<FilterId, 'normal'>, FilterShader> = {
  thermal: ironbowShader,
  whitehot: thermalShader,
  surveillance: nightVisionShader,
  retro: retroShader,
  noir: noirShader,
  anime: animeShader,
};

export const FILTER_LABELS: Record<FilterId, string> = {
  normal: 'EO',
  thermal: 'FLIR',
  whitehot: 'White Hot',
  surveillance: 'NVG',
  retro: 'Scope',
  noir: 'Recon',
  anime: 'Synthetic',
};

export const FILTER_TITLES: Record<FilterId, string> = {
  normal: 'Show the globe without a filter',
  thermal: 'Thermal colour map: dark is cold, white is hot',
  whitehot: 'Monochrome infrared with soft haze',
  surveillance: 'Night-vision goggles: green intensifier and a round tube',
  retro: 'CRT screen: RGB phosphor grille, scanlines and curved glass',
  noir: 'Black-and-white film with grain and a vignette',
  anime: 'Cel-shaded colour with illustrated outlines',
};
