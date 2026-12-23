/** Physical surface table for every material index in the aircraft asset: linear albedo, roughness, metalness, class. */
export const KIND = { PLAIN: 0, SKIN: 1, NOZZLE: 2, HOT: 3, LENS: 4, FORM: 5, PANEL: 6, SCREEN: 7, LAMP: 8, GLOSS: 9, FABRIC: 10, NAV: 11 } as const;
export type Surf = { c: [number, number, number]; r: number; m: number; k: number };
const s = (c: number | [number, number, number], r: number, m = 0, k: number = KIND.PLAIN): Surf => ({ c: typeof c === 'number' ? [c, c, c] : c, r, m, k });
export const SURFACES: Record<string, Surf> = {
  skin: s(0.2, 0.37, 0.46, KIND.SKIN), edge: s(0.2, 0.68, 0.1, KIND.SKIN), duct: s(0.34, 0.5), dark: s(0.012, 0.8), nose: s(0.2, 0.37, 0.46, KIND.SKIN), cove: s(0.012, 0.8), web: s(0.012, 0.8),
  nozzle: s([0.27, 0.245, 0.22], 0.38, 0.85, KIND.NOZZLE), nozzle_in: s([0.095, 0.082, 0.074], 0.62, 0.4, KIND.HOT), bay: s(0.66, 0.4), glass: s(0.02, 0.05, 0, KIND.GLOSS), frame: s([0.045, 0.047, 0.05], 0.5, 0.1),
  fan: s([0.42, 0.43, 0.45], 0.3, 0.95), hot: s([0.10, 0.085, 0.075], 0.6, 0.5, KIND.HOT),
  gear_paint: s(0.68, 0.32), chrome: s([0.78, 0.79, 0.81], 0.1, 1), rubber: s(0.017, 0.82), gear_dark: s(0.045, 0.5, 0.3), hub: s([0.55, 0.56, 0.57], 0.34, 0.75), lens: s(0.8, 0.08, 0, KIND.LENS), hose: s(0.016, 0.6),
  ck_panel: s(0.05, 0.62, 0, KIND.PANEL), ck_black: s(0.028, 0.66), ck_grey: s([0.075, 0.078, 0.082], 0.58), ck_metal: s([0.5, 0.5, 0.52], 0.32, 0.9), ck_knob: s(0.022, 0.42), ck_rubber: s(0.02, 0.75), ck_cushion: s([0.055, 0.06, 0.05], 0.92, 0, KIND.FABRIC), ck_strap: s([0.17, 0.165, 0.13], 0.85, 0, KIND.FABRIC),
  ck_lens: s([0.012, 0.02, 0.016], 0.08, 0, KIND.GLOSS), ck_yellow: s([0.62, 0.42, 0.03], 0.45), ck_red: s([0.30, 0.012, 0.010], 0.42), ck_lamp: s(0.06, 0.25, 0, KIND.LAMP), ck_button: s(0.045, 0.45), ck_olive: s([0.056, 0.063, 0.043], 0.80, 0, KIND.FABRIC), ck_glare: s(0.011, 0.95), ck_white: s(0.55, 0.45),
  scr_pmfd: s(0.01, 0.14, 0, KIND.SCREEN), scr_smfd_l: s(0.01, 0.14, 0, KIND.SCREEN), scr_smfd_r: s(0.01, 0.14, 0, KIND.SCREEN), scr_smfd_c: s(0.01, 0.14, 0, KIND.SCREEN), scr_ufd_l: s(0.01, 0.14, 0, KIND.SCREEN), scr_ufd_r: s(0.01, 0.14, 0, KIND.SCREEN),
  suit: s([0.078, 0.089, 0.066], 0.86, 0, KIND.FABRIC), gsuit: s([0.058, 0.067, 0.049], 0.84, 0, KIND.FABRIC), vest: s([0.050, 0.056, 0.041], 0.85, 0, KIND.FABRIC), glove: s([0.062, 0.066, 0.052], 0.75, 0, KIND.FABRIC), boot: s(0.018, 0.4), helmet: s([0.27, 0.275, 0.28], 0.34), visor: s([0.012, 0.010, 0.008], 0.05, 0, KIND.GLOSS), mask: s([0.035, 0.038, 0.036], 0.55), harness: s([0.05, 0.055, 0.04], 0.8, 0, KIND.FABRIC),
  formlight: s([0.35, 0.4, 0.28], 0.4, 0, KIND.FORM), navlight: s(0.55, 0.12, 0, KIND.NAV), hud_glass: s(0.02, 0.05, 0, KIND.GLOSS), hud_rim: s(0.02, 0.5),
};
export const DISPLAY_ORDER = ['scr_pmfd', 'scr_smfd_l', 'scr_smfd_r', 'scr_smfd_c', 'scr_ufd_l', 'scr_ufd_r'] as const;
