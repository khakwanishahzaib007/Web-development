export type QualityTier = 'ultra' | 'balanced' | 'low';

export interface QualitySettings {
  tier: QualityTier;
  label: string;
  dprCap: number;
  shadowMapSize: number;
  shadowRadius: number;
  particleScale: number;
  bloom: boolean;
  bloomResolutionScale: number;
  vignette: boolean;
  msaaSamples: number;
  canvasAntialias: boolean;
  pointLights: number;
  textureSize: number;
  enemyShadows: boolean;
  debrisShadows: boolean;
  anisotropy: number;
}

export const QUALITY: Record<QualityTier, QualitySettings> = {
  ultra: {
    tier: 'ultra', label: 'Ultra', dprCap: 2, shadowMapSize: 2048, shadowRadius: 3, particleScale: 1, bloom: true,
    bloomResolutionScale: 0.5, vignette: true, msaaSamples: 4, canvasAntialias: false, pointLights: 4, textureSize: 512,
    enemyShadows: true, debrisShadows: true, anisotropy: 8,
  },
  balanced: {
    tier: 'balanced', label: 'Balanced', dprCap: 1.5, shadowMapSize: 1024, shadowRadius: 2.5, particleScale: 0.6, bloom: true,
    bloomResolutionScale: 0.4, vignette: true, msaaSamples: 2, canvasAntialias: false, pointLights: 2, textureSize: 512,
    enemyShadows: true, debrisShadows: false, anisotropy: 4,
  },
  low: {
    tier: 'low', label: 'Low', dprCap: 1, shadowMapSize: 512, shadowRadius: 1.5, particleScale: 0.3, bloom: false,
    bloomResolutionScale: 0.3, vignette: false, msaaSamples: 0, canvasAntialias: true, pointLights: 0, textureSize: 256,
    enemyShadows: false, debrisShadows: false, anisotropy: 1,
  },
};

export const QUALITY_TIERS: QualityTier[] = ['ultra', 'balanced', 'low'];

/** Device pixel ratio actually used for rendering: capped per tier and hard-capped at 2. */
export function effectiveDpr(deviceDpr: number, tier: QualityTier): number {
  const d = Number.isFinite(deviceDpr) && deviceDpr > 0 ? deviceDpr : 1;
  return Math.min(d, QUALITY[tier].dprCap, 2);
}

/** Pick a sensible default from coarse device hints (no GPU queries needed). */
export function defaultTier(hints: { cores?: number; memory?: number; mobile?: boolean }): QualityTier {
  if (hints.mobile) return 'low';
  if ((hints.cores ?? 8) <= 4 || (hints.memory ?? 8) <= 4) return 'balanced';
  return 'ultra';
}
