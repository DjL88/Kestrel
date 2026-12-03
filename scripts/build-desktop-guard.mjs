/** Release-only desktop build gate; intentionally pure for deterministic tests. */
export function assertReleaseBuildArgs(args) {
  for (const arg of args) {
    if (arg === '--debug' || arg.startsWith('--debug=') || arg === '-d') {
      throw new Error('Desktop installer must be an optimised release build (debug mode refused).');
    }
    if (arg === '--profile' || arg.startsWith('--profile=')) {
      throw new Error('Custom desktop build profiles are not verified release builds.');
    }
  }
}
export function assertChildSucceeded(result, step) {
  if (result.error) throw new Error(step + ' could not start: ' + result.error.message);
  if (result.signal) throw new Error(step + ' terminated by signal ' + result.signal);
  if (result.status !== 0) throw new Error(step + ' failed with exit status ' + String(result.status));
}

/**
 * Settings an installer for the owner must carry, or sign-in, Pro and the online helper quietly switch off (as happened
 * on 25 Nov 2026). All are public build settings read from .env.local / the environment, never secrets in the repo.
 */
export const RELEASE_ONLINE_SETTINGS = [
  'VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_AUTH_DOMAIN', 'VITE_FIREBASE_PROJECT_ID', 'VITE_FIREBASE_APP_ID',
  'VITE_GOOGLE_SIGNIN_CLIENT_ID', 'VITE_KESTREL_SITE_URL', 'VITE_KESTREL_CONTROL_PLANE_URL', 'VITE_KESTREL_GRANT_KEYS',
];

/**
 * Where installers get optional model packs and model updates: the models bucket and the public half of the one manifest
 * key (infra/gcp/variables.tf model_manifest_keys). Public build settings, not secrets. Owner approved shipping them in
 * release builds on 26 Nov 2026. A value already set in .env.local or the environment wins.
 */
export const RELEASE_MODEL_SOURCE = {
  VITE_KESTREL_MODEL_BASE_URL: 'https://storage.googleapis.com/kestrel-hosting-kestrel-models',
  VITE_KESTREL_MODEL_KEYS: 'kestrel-2026-11=fRgITdAJPfCXpyEJ7DZml8316QBUgNlPsc3TPw07ZUw=',
};

/** The model source settings for a release build: the given ones where set, the pinned public ones otherwise. */
export function releaseModelSource(env) {
  return Object.fromEntries(Object.entries(RELEASE_MODEL_SOURCE).map(([name, fallback]) =>
    [name, typeof env[name] === 'string' && env[name].trim() !== '' ? env[name] : fallback]));
}

const SIGLIP2 = 'https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX/resolve/ba1f3b0843f24bc5417d38e19c37b287d719b2f4/onnx/';
const SAM21 = 'https://huggingface.co/onnx-community/sam2.1-hiera-tiny-ONNX/resolve/814a066640debee5a91e70aa401fb8e17e030503/onnx/';

/**
 * Where an installer downloads the V3 packs the models bucket does not hold yet (SigLIP 2 subject labels, SAM 2.1
 * subject outline; both Apache-2.0): the upstream file at the exact revision pinned in src/core/optionalModels.ts. Each
 * file is still checked against its pinned SHA-256 and size on arrival and on every read, and nothing downloads without
 * the photographer's consent. Without these the packs were offered in the app but every download failed (the bucket's
 * <sha256>/<file> addresses are 404). The SHA-256 here is only for the test that keeps it in step with the pins.
 * BioCLIP 2's fp16 export and species lists have no upstream copy; they must be uploaded to the bucket first.
 */
export const DESKTOP_PACK_UPSTREAM = {
  VITE_SIGLIP2_MODEL_URL: { url: SIGLIP2 + 'vision_model_int8.onnx', sha256: '0dd31785a2713f1113ef2272472165c69d580473dae38d7b47568ac587795e70' },
  VITE_SAM21_ENCODER_URL: { url: SAM21 + 'vision_encoder_int8.onnx', sha256: 'd848e08b747ba44ee59b31246988528d5ecc67d1e1c0a2f5c08395c86d92176f' },
  VITE_SAM21_ENCODER_DATA_URL: { url: SAM21 + 'vision_encoder_int8.onnx_data', sha256: '4359d45f8aafcbc69f945e714af7fb06b74b24c753b5af86b6a230ecd0e737bc' },
  VITE_SAM21_DECODER_URL: { url: SAM21 + 'prompt_encoder_mask_decoder.onnx', sha256: '874414704c5d686db7d206a35f6e15d26563d50c8c4468fccc6739bd7e491dcf' },
  VITE_SAM21_DECODER_DATA_URL: { url: SAM21 + 'prompt_encoder_mask_decoder.onnx_data', sha256: 'e9874d900dd4134ed60eab1e97910327c2419e0b2954485d8fd6e7f1a1470f47' },
};

/** The upstream pack addresses for a desktop build: a value already set in .env.local or the environment wins. */
export function desktopPackUpstream(env) {
  return Object.fromEntries(Object.entries(DESKTOP_PACK_UPSTREAM).map(([name, { url }]) =>
    [name, typeof env[name] === 'string' && env[name].trim() !== '' ? env[name] : url]));
}

/**
 * Public client ids that switch on "Sign in with Dropbox / Google Drive / OneDrive" (docs/CLOUD-CONNECTORS.md). Not
 * required: without one that button says the copy is not registered. A release build lists the missing ones as a warning.
 */
export const RELEASE_DRIVE_SETTINGS = ['VITE_DROPBOX_APP_KEY', 'VITE_DROPBOX_PHOTOS_APP_KEY', 'VITE_GOOGLE_DRIVE_CLIENT_ID', 'VITE_GOOGLE_DRIVE_CLIENT_SECRET', 'VITE_GOOGLE_DRIVE_WEB_CLIENT_ID', 'VITE_GOOGLE_PICKER_API_KEY', 'VITE_GOOGLE_CLOUD_PROJECT_NUMBER', 'VITE_ONEDRIVE_CLIENT_ID'];

export function missingDriveSettings(env) {
  return RELEASE_DRIVE_SETTINGS.filter((name) => typeof env[name] !== 'string' || env[name].trim() === '');
}

/** Refuse a release build that is missing any of them, naming each one. */
export function assertReleaseOnlineSettings(env) {
  const missing = RELEASE_ONLINE_SETTINGS.filter((name) => typeof env[name] !== 'string' || env[name].trim() === '');
  if (missing.length) {
    throw new Error('Release build is missing online settings: ' + missing.join(', ') + '. Add them to .env.local (see .env.example and infra/gcp/README.md), or set KESTREL_RELEASE=0 for a local test build.');
  }
}

/**
 * The site address baked into a release build must be the one public origin (config/public-site.json), which is the one
 * the desktop opener scope allows. Any other address makes Apple sign-in fail with "Not allowed to open url".
 */
export function assertSiteOriginAllowed(env, publicOrigin) {
  const raw = typeof env.VITE_KESTREL_SITE_URL === 'string' ? env.VITE_KESTREL_SITE_URL.trim() : '';
  if (!raw) return;
  let origin = '';
  try { origin = new URL(raw).origin; } catch { /* reported below */ }
  if (origin !== publicOrigin) {
    throw new Error(`VITE_KESTREL_SITE_URL is ${raw}, but desktop builds may only open ${publicOrigin} (Apple sign-in would fail with "Not allowed to open url"). Set VITE_KESTREL_SITE_URL=${publicOrigin} in .env.local, or KESTREL_RELEASE=0 for a local test build.`);
  }
}

/** The local connected beta installer must not look ready when Firebase or Cloud Runner is missing. */
const BETA_PUBLIC_SETTINGS = [
  'VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_AUTH_DOMAIN', 'VITE_FIREBASE_PROJECT_ID', 'VITE_FIREBASE_APP_ID',
  'VITE_KESTREL_CONTROL_PLANE_URL', 'VITE_KESTREL_GRANT_KEYS', 'VITE_INFLIGHT_PROCESSING_URL',
];
const BETA_HTTPS_SETTINGS = ['VITE_KESTREL_CONTROL_PLANE_URL', 'VITE_INFLIGHT_PROCESSING_URL'];

export function assertLocalBetaServices(env) {
  if (env.KESTREL_BETA_SERVICES !== '1') return;
  const set = (name) => typeof env[name] === 'string' && env[name].trim() !== '';
  const problems = [];
  const missing = BETA_PUBLIC_SETTINGS.filter((name) => !set(name));
  if (missing.length) problems.push('Missing public settings: ' + missing.join(', ') + '.');

  for (const name of BETA_HTTPS_SETTINGS.filter(set)) {
    let valid = false;
    try {
      const url = new URL(env[name].trim());
      valid = url.protocol === 'https:' && !!url.hostname && !url.username && !url.password && !url.search && !url.hash;
    } catch { /* Report the setting name, never the value. */ }
    if (!valid) problems.push(name + ' must be an HTTPS address without credentials, a query or a fragment.');
  }

  const secrets = Object.keys(env).filter((name) => /^VITE_.*(?:SECRET|TOKEN|PASSWORD|PRIVATE_KEY)(?:_|$)/.test(name) && set(name)).sort();
  if (secrets.length) problems.push('Remove browser-bound secret settings: ' + secrets.join(', ') + '.');
  if (problems.length) throw new Error('Connected beta preflight: ' + problems.join(' ') + ' See docs/DESKTOP.md.');
}
