import type { AreaEntry } from '../localise';
import { aiReviewArea } from './aiReview';
import { appArea } from './app';
import { collageOutputArea } from './collageOutput';
import { colourArea } from './colour';
import { editorArea } from './editor';
import { emailArea } from './email';
import { engineArea } from './engine';
import { exportArea } from './export';
import { hdrArea } from './hdr';
import { brushArea } from './brush';
import { healArea } from './heal';
import { importTimingsArea } from './importTimings';
import { libraryArea } from './library';
import { hubProgressArea } from './hubProgress';
import { livePanelArea } from './livePanel';
import { originalCheckArea } from './originalCheck';
import { looksArea } from './looks';
import { panoArea } from './pano';
import { workflowArea } from './workflow';
import { phoneCullArea } from './phoneCull';
import { photoTagsArea } from './photoTags';
import { previewArea } from './preview';
import { shootMomentsArea } from './shootMoments';
import { speciesAreaArea } from './speciesArea';
import { stackArea } from './stack';
import { projectsArea } from './projects';
import { selectSimilarArea } from './selectSimilar';
import { v2Area } from './v2';
import { v3Area } from './v3';
import { vehiclesArea } from './vehicles';
import { verificationArea } from './verification';
import { viewerArea } from './viewer';
import { welcomeArea } from './welcome';

/**
 * Every area of the app's words, for the completeness tests in `src/core/locale.test.ts`. Each area lives in its own
 * folder: `source.ts` (British English), one file per language, and `index.ts`, which exports the area's words for
 * the session's language and an `AreaEntry`.
 */
export const AREAS: AreaEntry[] = [aiReviewArea, appArea, brushArea, collageOutputArea, colourArea, editorArea, emailArea, engineArea, exportArea, hdrArea, healArea, hubProgressArea, importTimingsArea, libraryArea, livePanelArea, looksArea, originalCheckArea, panoArea, phoneCullArea, photoTagsArea, previewArea, projectsArea, selectSimilarArea, shootMomentsArea, speciesAreaArea, stackArea, v2Area, v3Area, vehiclesArea, verificationArea, viewerArea, welcomeArea, workflowArea];
