//! The camera profile file: fitted statistics only, safe to share.
//!
//! A profile holds what was learned about one camera and picture style and nothing about the photographs it was learned
//! from: no paths, dates, GPS, lens or serial numbers, and the number of pairs only as a bucket (50+, 200+, 1000+).
//! Reading is strict: an unknown schema, a profile made for another version of Kestrel's develop, or any field this
//! version does not know is refused rather than guessed at, so nothing personal can ride along in an extra field.

use super::fit_colour::{LookFit, Mat3, Sectors, SECTORS};
use super::fit_detail_noise::{DetailNoiseFit, IsoTrend};
use super::fit_tone::{Curve, KNOT_COUNT, KNOT_LO, KNOT_STEP};
use super::json::Json;
use super::key::StyleKey;

pub const SCHEMA: &str = "inflight-camera-profile/1";
/// The develop the profile's curves were fitted against. Bumped whenever the develop's output changes, so an old
/// profile is refitted rather than applied to pictures it was not made for.
pub const DEVELOP_VERSION: u32 = 1;

/// How many pairs a profile was fitted from, as a bucket only.
pub fn pair_bucket(n: usize) -> &'static str {
    match n {
        n if n >= 1000 => "1000+",
        n if n >= 200 => "200+",
        n if n >= 50 => "50+",
        _ => "under 50",
    }
}

/// A camera profile.
#[derive(Clone, Debug, PartialEq)]
pub struct CameraProfile {
    pub make: String,
    pub model: String,
    pub style: String,
    pub base: Option<String>,
    pub adjust_hash: Option<String>,
    pub active_d_lighting: Option<String>,
    pub high_iso_nr: Option<String>,
    pub firmware_major: Option<u32>,
    pub pairs: String,
    /// Knot values (encoded JPEG level 0..1) for R, G, B at KNOT_LO + i × KNOT_STEP stops.
    pub curves: [Vec<f64>; 3],
    pub mid_slope_levels_per_stop: f64,
    pub matrix: Mat3,
    pub sectors: Option<Sectors>,
    pub detail_noise: Option<DetailNoiseFit>,
    pub tone_rms_levels: f64,
    pub held_out_de00: f64,
    pub held_out_de00_sectors: f64,
}

impl CameraProfile {
    pub fn from_fit(key: &StyleKey, pairs: usize, look: &LookFit, detail_noise: Option<DetailNoiseFit>) -> Self {
        CameraProfile {
            make: key.make.clone(),
            model: key.model.clone(),
            style: key.style.clone(),
            base: key.base.clone(),
            adjust_hash: key.adjust_hash.clone(),
            active_d_lighting: key.active_d_lighting.clone(),
            high_iso_nr: key.high_iso_nr.clone(),
            firmware_major: key.firmware_major,
            pairs: pair_bucket(pairs).into(),
            curves: [look.curves[0].values.clone(), look.curves[1].values.clone(), look.curves[2].values.clone()],
            mid_slope_levels_per_stop: look.mid_slope_levels_per_stop,
            matrix: look.matrix,
            sectors: look.sectors.clone(),
            detail_noise,
            tone_rms_levels: look.tone_rms_levels,
            held_out_de00: look.held_out_de00,
            held_out_de00_sectors: look.held_out_de00_sectors,
        }
    }

    pub fn curve(&self, c: usize) -> Curve {
        Curve::new(self.curves[c].clone())
    }

    pub fn to_json(&self) -> Json {
        let opt = |o: &Option<String>| o.clone().map(Json::Str).unwrap_or(Json::Null);
        let trend = |t: &IsoTrend| Json::obj(vec![("atIso1000", Json::Num(t.at_iso_1000)), ("perStop", Json::Num(t.per_stop))]);
        Json::obj(vec![
            ("schema", Json::Str(SCHEMA.into())),
            ("developVersion", Json::Num(DEVELOP_VERSION as f64)),
            (
                "camera",
                Json::obj(vec![
                    ("make", Json::Str(self.make.clone())),
                    ("model", Json::Str(self.model.clone())),
                    ("firmwareMajor", self.firmware_major.map(|v| Json::Num(v as f64)).unwrap_or(Json::Null)),
                ]),
            ),
            (
                "style",
                Json::obj(vec![
                    ("name", Json::Str(self.style.clone())),
                    ("base", opt(&self.base)),
                    ("adjustHash", opt(&self.adjust_hash)),
                    ("activeDLighting", opt(&self.active_d_lighting)),
                    ("highIsoNr", opt(&self.high_iso_nr)),
                ]),
            ),
            ("pairs", Json::Str(self.pairs.clone())),
            (
                "tone",
                Json::obj(vec![
                    ("knotFromStops", Json::Num(KNOT_LO)),
                    ("knotStepStops", Json::Num(KNOT_STEP)),
                    ("r", Json::num_arr(&self.curves[0])),
                    ("g", Json::num_arr(&self.curves[1])),
                    ("b", Json::num_arr(&self.curves[2])),
                    ("midSlopeLevelsPerStop", Json::Num(self.mid_slope_levels_per_stop)),
                ]),
            ),
            (
                "colour",
                Json::obj(vec![
                    ("matrix", Json::Arr(self.matrix.iter().map(|r| Json::num_arr(r)).collect())),
                    (
                        "hueSectors",
                        self.sectors
                            .as_ref()
                            .map(|s| {
                                Json::obj(vec![
                                    ("hueShiftDeg", Json::num_arr(&s.hue_shift_deg)),
                                    ("chromaScale", Json::num_arr(&s.chroma_scale)),
                                ])
                            })
                            .unwrap_or(Json::Null),
                    ),
                ]),
            ),
            (
                "detail",
                self.detail_noise
                    .map(|d| Json::obj(vec![("fine", trend(&d.bands[0])), ("medium", trend(&d.bands[1])), ("coarse", trend(&d.bands[2]))]))
                    .unwrap_or(Json::Null),
            ),
            (
                "noise",
                self.detail_noise
                    .map(|d| Json::obj(vec![("luminance", trend(&d.noise[0])), ("colour", trend(&d.noise[1]))]))
                    .unwrap_or(Json::Null),
            ),
            (
                "quality",
                Json::obj(vec![
                    ("toneRmsLevels", Json::Num(self.tone_rms_levels)),
                    ("heldOutDeltaE00", Json::Num(self.held_out_de00)),
                    ("heldOutDeltaE00WithSectors", Json::Num(self.held_out_de00_sectors)),
                ]),
            ),
        ])
    }

    pub fn to_text(&self) -> String {
        self.to_json().to_text()
    }

    /// Read a profile, strictly.
    pub fn parse(text: &str) -> Result<CameraProfile, String> {
        let j = Json::parse(text)?;
        let only = |o: &Json, allowed: &[&str], what: &str| -> Result<(), String> {
            for k in o.keys() {
                if !allowed.contains(&k) {
                    return Err(format!("unknown field {what}.{k}"));
                }
            }
            Ok(())
        };
        only(&j, &["schema", "developVersion", "camera", "style", "pairs", "tone", "colour", "detail", "noise", "quality"], "profile")?;
        match j.get("schema").and_then(Json::as_str) {
            Some(SCHEMA) => {}
            other => return Err(format!("unknown schema {other:?}")),
        }
        match j.get("developVersion").and_then(Json::as_f64) {
            Some(v) if v == DEVELOP_VERSION as f64 => {}
            other => return Err(format!("made for develop version {other:?}, this is {DEVELOP_VERSION}; refit")),
        }
        fn need<'a>(o: &'a Json, k: &str) -> Result<&'a Json, String> {
            o.get(k).ok_or_else(|| format!("missing {k}"))
        }
        let opt_str = |o: &Json, k: &str| o.get(k).and_then(Json::as_str).map(String::from);
        let camera = need(&j, "camera")?;
        only(camera, &["make", "model", "firmwareMajor"], "camera")?;
        let style = need(&j, "style")?;
        only(style, &["name", "base", "adjustHash", "activeDLighting", "highIsoNr"], "style")?;
        let tone = need(&j, "tone")?;
        only(tone, &["knotFromStops", "knotStepStops", "r", "g", "b", "midSlopeLevelsPerStop"], "tone")?;
        if tone.get("knotFromStops").and_then(Json::as_f64) != Some(KNOT_LO)
            || tone.get("knotStepStops").and_then(Json::as_f64) != Some(KNOT_STEP)
        {
            return Err("tone knots differ from this version's".into());
        }
        let curve = |k: &str| -> Result<Vec<f64>, String> {
            let v = need(tone, k)?.as_f64_vec().ok_or("tone curve is not numbers")?;
            if v.len() != KNOT_COUNT || v.windows(2).any(|w| w[1] <= w[0]) {
                return Err(format!("tone curve {k} must have {KNOT_COUNT} rising values"));
            }
            Ok(v)
        };
        let colour = need(&j, "colour")?;
        only(colour, &["matrix", "hueSectors"], "colour")?;
        let rows = need(colour, "matrix")?.as_arr().ok_or("matrix")?;
        if rows.len() != 3 {
            return Err("matrix must be 3 x 3".into());
        }
        let mut matrix = [[0.0; 3]; 3];
        for (r, row) in rows.iter().enumerate() {
            let v = row.as_f64_vec().filter(|v| v.len() == 3).ok_or("matrix must be 3 x 3")?;
            matrix[r] = [v[0], v[1], v[2]];
        }
        let sectors = match colour.get("hueSectors") {
            None | Some(Json::Null) => None,
            Some(s) => {
                only(s, &["hueShiftDeg", "chromaScale"], "hueSectors")?;
                let h = need(s, "hueShiftDeg")?.as_f64_vec().filter(|v| v.len() == SECTORS).ok_or("hueShiftDeg")?;
                let c = need(s, "chromaScale")?.as_f64_vec().filter(|v| v.len() == SECTORS).ok_or("chromaScale")?;
                Some(Sectors { hue_shift_deg: h.try_into().unwrap(), chroma_scale: c.try_into().unwrap() })
            }
        };
        let trend = |o: &Json| -> Result<IsoTrend, String> {
            only(o, &["atIso1000", "perStop"], "trend")?;
            Ok(IsoTrend {
                at_iso_1000: need(o, "atIso1000")?.as_f64().ok_or("atIso1000")?,
                per_stop: need(o, "perStop")?.as_f64().ok_or("perStop")?,
            })
        };
        let detail_noise = match (j.get("detail"), j.get("noise")) {
            (Some(d @ Json::Obj(_)), Some(n @ Json::Obj(_))) => {
                only(d, &["fine", "medium", "coarse"], "detail")?;
                only(n, &["luminance", "colour"], "noise")?;
                Some(DetailNoiseFit {
                    bands: [trend(need(d, "fine")?)?, trend(need(d, "medium")?)?, trend(need(d, "coarse")?)?],
                    noise: [trend(need(n, "luminance")?)?, trend(need(n, "colour")?)?],
                })
            }
            _ => None,
        };
        let quality = need(&j, "quality")?;
        only(quality, &["toneRmsLevels", "heldOutDeltaE00", "heldOutDeltaE00WithSectors"], "quality")?;
        let qnum = |k: &str| quality.get(k).and_then(Json::as_f64).unwrap_or(f64::NAN);
        let pairs = need(&j, "pairs")?.as_str().ok_or("pairs")?.to_string();
        if !["under 50", "50+", "200+", "1000+"].contains(&pairs.as_str()) {
            return Err("pairs must be a bucket".into());
        }
        Ok(CameraProfile {
            make: opt_str(camera, "make").ok_or("missing camera.make")?,
            model: opt_str(camera, "model").ok_or("missing camera.model")?,
            firmware_major: camera.get("firmwareMajor").and_then(Json::as_f64).map(|v| v as u32),
            style: opt_str(style, "name").ok_or("missing style.name")?,
            base: opt_str(style, "base"),
            adjust_hash: opt_str(style, "adjustHash"),
            active_d_lighting: opt_str(style, "activeDLighting"),
            high_iso_nr: opt_str(style, "highIsoNr"),
            pairs,
            curves: [curve("r")?, curve("g")?, curve("b")?],
            mid_slope_levels_per_stop: tone.get("midSlopeLevelsPerStop").and_then(Json::as_f64).unwrap_or(f64::NAN),
            matrix,
            sectors,
            detail_noise,
            tone_rms_levels: qnum("toneRmsLevels"),
            held_out_de00: qnum("heldOutDeltaE00"),
            held_out_de00_sectors: qnum("heldOutDeltaE00WithSectors"),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> CameraProfile {
        let rising: Vec<f64> = (0..KNOT_COUNT).map(|i| 1.0 / (1.0 + (2f64).powf(-1.29 * (Curve::knot(i) + 2.4)))).collect();
        let rising: Vec<f64> = rising.iter().enumerate().map(|(i, v)| v + i as f64 * 1e-6).collect();
        CameraProfile {
            make: "nikon".into(),
            model: "NIKON Z 8".into(),
            style: "AUTO".into(),
            base: Some("AUTO".into()),
            adjust_hash: Some("1a2b3c4d".into()),
            active_d_lighting: Some("Auto".into()),
            high_iso_nr: Some("Normal".into()),
            firmware_major: Some(2),
            pairs: pair_bucket(1234).into(),
            curves: [rising.clone(), rising.clone(), rising],
            mid_slope_levels_per_stop: 57.0,
            matrix: [[1.2, -0.15, -0.05], [-0.07, 1.14, -0.07], [0.02, -0.19, 1.17]],
            sectors: Some(Sectors { hue_shift_deg: [1.5; SECTORS], chroma_scale: [1.1; SECTORS] }),
            detail_noise: Some(DetailNoiseFit {
                bands: [IsoTrend { at_iso_1000: 1.4, per_stop: 0.86 }; 3],
                noise: [IsoTrend { at_iso_1000: 0.44, per_stop: 0.8 }, IsoTrend { at_iso_1000: 0.19, per_stop: 0.67 }],
            }),
            tone_rms_levels: 1.25,
            held_out_de00: 1.8,
            held_out_de00_sectors: 1.4,
        }
    }

    #[test]
    fn the_schema_round_trips() {
        let p = sample();
        let back = CameraProfile::parse(&p.to_text()).unwrap();
        assert_eq!(back.to_text(), p.to_text());
        assert_eq!(back.pairs, "1000+");
        assert_eq!(back.make, "nikon");
        assert!((back.matrix[2][1] - -0.19).abs() < 1e-9);
        let none = CameraProfile { sectors: None, detail_noise: None, ..p };
        assert_eq!(CameraProfile::parse(&none.to_text()).unwrap().to_text(), none.to_text());
    }

    #[test]
    fn unknown_schema_develop_version_or_fields_are_refused() {
        let text = sample().to_text();
        let bad_schema = text.replace(SCHEMA, "inflight-camera-profile/99");
        assert!(CameraProfile::parse(&bad_schema).unwrap_err().contains("schema"));
        let bad_dev = text.replace("\"developVersion\": 1", "\"developVersion\": 2");
        assert!(CameraProfile::parse(&bad_dev).unwrap_err().contains("develop version"));
        let extra = text.replacen("\"pairs\"", "\"serialNumber\": \"3012345\",\n  \"pairs\"", 1);
        assert!(CameraProfile::parse(&extra).unwrap_err().contains("unknown field"));
        let gps = text.replacen("\"make\"", "\"gps\": [51.5, -0.1],\n    \"make\"", 1);
        assert!(CameraProfile::parse(&gps).is_err());
        let raw_count = text.replace("\"1000+\"", "\"1234\"");
        assert!(CameraProfile::parse(&raw_count).is_err());
    }

    #[test]
    fn holds_nothing_personal() {
        let text = sample().to_text().to_lowercase();
        for word in ["path", "date", "time", "gps", "lens", "serial", "folder", "filename", "owner", "artist", "copyright"] {
            assert!(!text.contains(word), "profile mentions {word}");
        }
        assert_eq!(pair_bucket(49), "under 50");
        assert_eq!(pair_bucket(50), "50+");
        assert_eq!(pair_bucket(200), "200+");
        assert_eq!(pair_bucket(999), "200+");
    }
}
