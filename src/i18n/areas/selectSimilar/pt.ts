import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** European Portuguese. DRAFT: written without a native speaker's check. */
export const pt: AreaTranslation<typeof source> = {
  tool: `Selecionar área semelhante`,
  about: `Seleciona os píxeis contíguos com cor e brilho semelhantes ao ponto que tocar. Não encontra nem contorna o motivo.`,
  start: `Selecionar área semelhante`,
  reading: `A preparar a fotografia…`,
  ready: `Toque numa área da fotografia. São selecionados os píxeis contíguos com cor e brilho semelhantes.`,
  removeHint: `No modo Remover, ou com Alt premida, um toque retira uma área.`,
  working: `A atualizar a seleção…`,
  scope: `O que toca`,
  scopeObject: `Objeto ou zona`,
  scopeBackground: `Céu ou fundo`,
  scopeNote: `Céu ou fundo segue mudanças suaves de cor, como num céu. Num motivo pode alastrar demasiado.`,
  areas: (n: number) => `Áreas selecionadas: ${n}`,
  newArea: `Nova área`,
  tapLayer: `Toque aqui para selecionar uma área semelhante`,
  keyboard: `As setas movem o ponteiro. Enter seleciona aí; Alt e Enter retiram uma área.`,
  nothing: `Nada foi selecionado aí. Experimente outro ponto.`,
  spreads: (pct: number) => `Essa área ocupava mais de ${pct}% da fotografia, por isso nada foi alterado. Para um céu ou fundo, escolha Céu ou fundo.`,
  large: (pct: number) => `A seleção cobre cerca de ${pct}% da fotografia. Verifique-a antes de editar.`,
  failed: `Selecionar área semelhante parou. Nada foi alterado.`,
  layerName: `Área semelhante`,
  layerNameOutside: `Fora da área semelhante`,
  nextTap: (scope: string) => `Próximo toque: ${scope}.`,
};
