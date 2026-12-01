//! What the stage needs from a recipe, as `src/providers/editStage.ts` (`stageRecipe`) sends it: the strengths already
//! resolved from the edit (`ownDenoiseStrength`, `noiseStrength`), and the lens, fringe and heal settings as stored.
//! Each part is checked the way the TypeScript checks it; an invalid part is skipped, as there.
use serde::Deserialize;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StageRecipe {
    /// Own (camera-aware) denoise strength, 0 to 1 (`ownDenoiseStrength(edit)`).
    #[serde(default)]
    pub own: f64,
    /// Colour noise strength, 0 to 1 (`noiseStrength(edit.denoise)`).
    #[serde(default)]
    pub chroma: f64,
    /// 2 when `edit.denoise > 1`, else 1.
    #[serde(default = "one")]
    pub chroma_radius: u8,
    /// Luminance noise strength, 0 to 1 (`noiseStrength(edit.denoiseLuminance)`).
    #[serde(default)]
    pub luma: f64,
    #[serde(default)]
    pub zones: Option<Zones>,
    #[serde(default)]
    pub lens: Option<LensCorrection>,
    /// Where the original photo's centre sits on the framed photo (`lensCentre`), 0..1.
    #[serde(default)]
    pub lens_centre: Option<LensCentre>,
    #[serde(default)]
    pub lateral_ca: Option<LateralCa>,
    #[serde(default)]
    pub defringe: Option<Defringe>,
    #[serde(default)]
    pub heal: Option<Vec<HealSpot>>,
}

fn one() -> u8 { 1 }

#[derive(Debug, Clone, Copy, Default, Deserialize)]
pub struct Zones {
    pub blacks: Option<f64>,
    pub shadows: Option<f64>,
    pub mids: Option<f64>,
    pub highlights: Option<f64>,
    pub whites: Option<f64>,
}

impl Zones {
    /// `zoneStrengths`: each zone clamped to 0..2, missing ones 0.
    pub fn strengths(z: Option<&Zones>) -> [f64; 5] {
        let Some(z) = z else { return [0.0; 5] };
        [z.blacks, z.shadows, z.mids, z.highlights, z.whites].map(|v| match v {
            Some(v) if v.is_finite() => v.clamp(0.0, 2.0),
            _ => 0.0,
        })
    }
    pub fn any(z: Option<&Zones>) -> bool { Zones::strengths(z).iter().any(|v| *v > 0.0) }
}

#[derive(Debug, Clone, Copy, Deserialize)]
pub struct LensCentre {
    pub x: f64,
    pub y: f64,
    #[serde(default)]
    pub r: Option<f64>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct LensCorrection {
    pub distortion: Option<f64>,
    pub vignetting: Option<f64>,
    pub profile: Option<LensProfile>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct LensProfile {
    #[serde(default)]
    pub name: String,
    pub distortion: Option<DistortionProfile>,
    pub vignetting: Option<VignettingProfile>,
    #[serde(default)]
    pub notes: Option<Vec<String>>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DistortionProfile { pub model: String, pub k: Vec<f64>, pub scale: f64 }

#[derive(Debug, Clone, Deserialize)]
pub struct VignettingProfile { pub k: Vec<f64>, pub scale: f64 }

const NOTES: [&str; 4] = ["no-vignetting", "no-aperture", "no-distortion", "assumed-sensor"];
fn terms(k: &[f64], n: usize) -> bool { k.len() == n && k.iter().all(|t| t.is_finite() && t.abs() < 5.0) }
fn scale_ok(v: f64) -> bool { v.is_finite() && v > 0.05 && v < 20.0 }

impl LensProfile {
    /// `validLensProfile`.
    pub fn valid(&self) -> bool {
        if self.name.trim().is_empty() || self.name.encode_utf16().count() > 200 {
            return false;
        }
        if let Some(d) = &self.distortion {
            let count = match d.model.as_str() { "ptlens" => 3, "poly3" => 1, "poly5" => 2, _ => return false };
            if !terms(&d.k, count) || !scale_ok(d.scale) {
                return false;
            }
        }
        if let Some(v) = &self.vignetting {
            if !terms(&v.k, 3) || !scale_ok(v.scale) {
                return false;
            }
        }
        if let Some(notes) = &self.notes {
            if !notes.iter().all(|n| NOTES.contains(&n.as_str())) {
                return false;
            }
        }
        self.distortion.is_some() || self.vignetting.is_some()
    }
}

impl LensCorrection {
    /// `validLens`.
    pub fn valid(&self) -> bool {
        self.distortion.is_none_or(|v| v.is_finite() && (-1.0..=1.0).contains(&v))
            && self.vignetting.is_none_or(|v| v.is_finite() && (0.0..=1.0).contains(&v))
            && self.profile.as_ref().is_none_or(|p| p.valid())
    }
    /// `hasLensCorrection`.
    pub fn has_correction(&self) -> bool {
        self.distortion.is_some_and(|v| v != 0.0) || self.vignetting.is_some_and(|v| v != 0.0) || self.profile.is_some()
    }
}

#[derive(Debug, Clone, Copy, Deserialize)]
pub struct LateralCa { pub red: Option<f64>, pub blue: Option<f64> }

impl LateralCa {
    pub fn valid(&self) -> Option<(f64, f64)> {
        let ok = |v: Option<f64>| v.filter(|v| v.is_finite() && (-1.0..=1.0).contains(v));
        Some((ok(self.red)?, ok(self.blue)?))
    }
    /// `hasLateralCa` (no range check, as there).
    pub fn has(&self) -> bool { self.red.is_some_and(|v| v != 0.0) || self.blue.is_some_and(|v| v != 0.0) }
}

#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Defringe { pub purple: Option<f64>, pub green: Option<f64> }

impl Defringe {
    pub fn valid(&self) -> Option<(f64, f64)> {
        let ok = |v: Option<f64>| v.filter(|v| v.is_finite() && (0.0..=1.0).contains(v));
        Some((ok(self.purple)?, ok(self.green)?))
    }
    /// `hasDefringe`.
    pub fn has(&self) -> bool { self.purple.is_some_and(|v| v > 0.0) || self.green.is_some_and(|v| v > 0.0) }
}

#[derive(Debug, Clone, Deserialize)]
pub struct HealSpot {
    #[serde(default)]
    pub id: Option<String>,
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub sx: Option<f64>,
    pub sy: Option<f64>,
    pub r: Option<f64>,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub feather: Option<f64>,
    #[serde(default)]
    pub hidden: Option<bool>,
}

/// A heal spot that passed `validHealSpot`.
#[derive(Debug, Clone, Copy)]
pub struct Spot { pub x: f64, pub y: f64, pub sx: f64, pub sy: f64, pub r: f64, pub heal: bool, pub feather: Option<f64> }

pub const MIN_HEAL_RADIUS: f64 = 0.002;
pub const MAX_HEAL_RADIUS: f64 = 0.15;

impl HealSpot {
    /// The spot when it is visible and valid (`!spot.hidden && validHealSpot(spot)`).
    pub fn usable(&self) -> Option<Spot> {
        if self.hidden == Some(true) {
            return None;
        }
        let id = self.id.as_deref()?;
        let len = id.encode_utf16().count();
        if len == 0 || len > 80 {
            return None;
        }
        let within = |v: Option<f64>, lo: f64, hi: f64| v.filter(|v| v.is_finite() && *v >= lo && *v <= hi);
        let heal = match self.mode.as_deref() { Some("heal") => true, Some("clone") => false, _ => return None };
        let feather = match self.feather { None => None, Some(f) => Some(within(Some(f), 0.0, 1.0)?) };
        Some(Spot {
            x: within(self.x, 0.0, 1.0)?,
            y: within(self.y, 0.0, 1.0)?,
            sx: within(self.sx, 0.0, 1.0)?,
            sy: within(self.sy, 0.0, 1.0)?,
            r: within(self.r, MIN_HEAL_RADIUS, MAX_HEAL_RADIUS)?,
            heal,
            feather,
        })
    }
}
