import { motionBlurDrafts } from './motionBlurWords';
import { localise, localiseFor, type AreaEntry } from '../../localise';
import { brightDetailDrafts } from './brightDetailDrafts';
import { menusEditPanelDrafts } from './menusEditPanelDrafts';
import { menusViewDrafts } from './menusViewDrafts';
import { menusChooseDrafts } from './menusChooseDrafts';
import { menusShareDrafts } from './menusShareDrafts';
import { explainEditDrafts } from './explainEditDrafts';
import { drivesDrafts } from './drivesDrafts';
import { homeWordsDrafts } from './homeWordsDrafts';
import { byoAiDrafts } from './byoAiDrafts';
import { startupDrafts } from './startupDrafts';
import { lutWordsDrafts } from './lutWordsDrafts';
import { importListingDrafts } from './importListingDrafts';
import { shareMenusDrafts } from './shareMenusDrafts';
import { syncWordsDrafts } from './syncWordsDrafts';
import { plansDrafts } from './plansDrafts';
import { combineDrafts } from './combineDrafts';
import { liveShootDrafts } from './liveShootDrafts';
import { jobControlsDrafts } from './jobControlsDrafts';
import { copyToDrafts } from './copyToDrafts';
import { shareOverlayDrafts } from './shareOverlayDrafts';
import { usageDrafts } from './usageDrafts';
import { photoBarDrafts } from './photoBarDrafts';
import { lrPresetDrafts } from './lrPresetDrafts';
import { tagFilterDrafts } from './tagFilterDrafts';
import type { LanguageCode } from '../../../core/locale';
import { source } from './source';
import { enUS } from './en-US';
import { enCA } from './en-CA';
import { cy } from './cy';
import { gd } from './gd';
import { ga } from './ga';
import { fr } from './fr';
import { de } from './de';
import { es } from './es';
import { nl } from './nl';
import { it } from './it';
import { pt } from './pt';
import { da } from './da';
import { sv } from './sv';
import { nb } from './nb';
import { fi } from './fi';
import { is } from './is';
import { placesDrafts } from './placesDrafts';
import { chooseDrafts } from './chooseDrafts';
import { editDrafts } from './editDrafts';
import { shareDrafts } from './shareDrafts';
import { adjustDrafts } from './adjustDrafts';
import { toolsDrafts } from './toolsDrafts';
import { packsDrafts } from './packsDrafts';
import { foundDrafts } from './foundDrafts';
import { accountDrafts } from './accountDrafts';
import { accountScreenDrafts } from './accountScreenDrafts';
import { shareVideoDrafts } from './shareVideoDrafts';
import { zoomSaveDrafts } from './zoomSaveDrafts';
import { shareKeepDrafts } from './shareKeepDrafts';
import { projectAddDrafts } from './projectAddDrafts';
import { cameraDetailsDrafts } from './cameraDetailsDrafts';
import { canvasDrafts } from './canvasDrafts';
import { round2Drafts } from './round2Drafts';
import { savingDrafts } from './savingDrafts';
import { shareFinishDrafts } from './shareFinishDrafts';
import type { DraftLanguage } from './source';
import { burstsDrafts } from './burstsDrafts';
import { cloudJobsDrafts } from './cloudJobsDrafts';
import { cloudSourcesDrafts } from './cloudSourcesDrafts';
import { cloudAnalyseDrafts } from './cloudAnalyseDrafts';
import { ownAiDrafts } from './ownAiDrafts';
import { eyeModelDrafts } from './eyeModelDrafts';
import { offlineDrafts } from './offlineDrafts';
import { hybridDrafts } from './hybridDrafts';
import { prewarmDrafts } from './prewarmDrafts';
import { graphicsDrafts } from './graphicsDrafts';
import { autoCorrectDrafts } from './autoCorrectDrafts';
import { learningDrafts } from './learningDrafts';
import { relinkDrafts } from './relinkDrafts';
import { editRouteDrafts } from './editRouteDrafts';
import { stylesDrafts } from './stylesDrafts';
import { styleLearnDrafts } from './styleLearnDrafts';
import { placeNamesDrafts } from './placeNamesDrafts';
import { maskAtmosphereDrafts } from './maskAtmosphereDrafts';
import { finishToolsDrafts } from './finishToolsDrafts';
import { subjectsDrafts } from './subjectsDrafts';
import { accountMenuDrafts } from './accountMenuDrafts';
import { settingsTabsDrafts } from './settingsTabsDrafts';
import { shareSplitDrafts } from './shareSplitDrafts';
import { reopenWordsDrafts } from './reopenWordsDrafts';
import { clientPicksWordsDrafts } from './clientPicksWordsDrafts';
import { driveShareWordsDrafts } from './driveShareWordsDrafts';
import { chooseParityDrafts } from './chooseParityDrafts';
import { projectsMoreDrafts } from './projectsMoreDrafts';
import { lensFringeDrafts } from './lensFringeDrafts';
import { whiteBalanceDrafts } from './whiteBalanceDrafts';
import { commandSearchDrafts } from './commandSearchDrafts';
import { styleAreasDrafts } from './styleAreasDrafts';
import { builtInStyleDrafts } from './builtInStyleDrafts';

/** Each package's fragment drafts (see `source.ts`), laid over the language's main file. Add a fragment's drafts here. */
const FRAGMENT_DRAFTS = [lensFringeDrafts, builtInStyleDrafts, motionBlurDrafts, placesDrafts, chooseDrafts, editDrafts, shareDrafts, adjustDrafts, toolsDrafts, accountDrafts, burstsDrafts, shareVideoDrafts, packsDrafts, foundDrafts, canvasDrafts, round2Drafts, shareFinishDrafts, savingDrafts, editRouteDrafts, relinkDrafts, learningDrafts, stylesDrafts, cloudJobsDrafts, hybridDrafts, styleLearnDrafts, cloudAnalyseDrafts, zoomSaveDrafts, shareKeepDrafts, subjectsDrafts, prewarmDrafts, ownAiDrafts, projectAddDrafts, cloudSourcesDrafts, cameraDetailsDrafts, eyeModelDrafts, offlineDrafts, accountMenuDrafts, accountScreenDrafts, placeNamesDrafts, finishToolsDrafts, graphicsDrafts, chooseParityDrafts, shareSplitDrafts, autoCorrectDrafts, projectsMoreDrafts, whiteBalanceDrafts, commandSearchDrafts, styleAreasDrafts, reopenWordsDrafts, settingsTabsDrafts, clientPicksWordsDrafts, driveShareWordsDrafts, photoBarDrafts, lrPresetDrafts, tagFilterDrafts, usageDrafts, shareOverlayDrafts, liveShootDrafts, jobControlsDrafts, copyToDrafts, combineDrafts, plansDrafts, drivesDrafts, syncWordsDrafts, brightDetailDrafts, explainEditDrafts, homeWordsDrafts, byoAiDrafts, startupDrafts, lutWordsDrafts, importListingDrafts, shareMenusDrafts, menusEditPanelDrafts, menusViewDrafts, menusChooseDrafts, menusShareDrafts] as const;
const withFragments = <T extends object>(code: DraftLanguage, base: T): T =>
  Object.assign({}, base, ...FRAGMENT_DRAFTS.map((drafts) => drafts[code]), maskAtmosphereDrafts[code]) as T;

const translations = {
  'en-US': enUS, 'en-CA': enCA,
  cy: withFragments('cy', cy), gd: withFragments('gd', gd), ga: withFragments('ga', ga), fr: withFragments('fr', fr),
  de: withFragments('de', de), es: withFragments('es', es), nl: withFragments('nl', nl), it: withFragments('it', it),
  pt: withFragments('pt', pt), da: withFragments('da', da), sv: withFragments('sv', sv), nb: withFragments('nb', nb),
  fi: withFragments('fi', fi), is: withFragments('is', is),
};

/** Words for InFlight V3 (Add photos, Choose, Edit best, Export), in the session's language. */
export const v3Text = localise(source, translations);

/** The same words for a given language, for tests and previews. */
export const v3TextFor = (code: LanguageCode) => localiseFor(source, translations, code);

export const v3Area: AreaEntry = { name: 'v3', source, translations };
