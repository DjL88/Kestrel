import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Portuguese (European). DRAFT: written without a native speaker's check. */
export const pt: AreaTranslation<typeof source> = {
  button: `Pronta a publicar`,
  hint: `Edita esta foto, enquadra cada formato assinalado à volta do motivo e guarda-os num só passo.`,
  start: (n: number) => plural(n, { one: `A preparar ${n} foto para publicar.`, other: `A preparar ${n} fotos para publicar.` }),
  saved: (n: number) => plural(n, { one: `${n} foto guardada para o Instagram.`, other: `${n} fotos guardadas para o Instagram.` }),
  formatsFramed: (n: number) => plural(n, { one: `${n} formato enquadrado à volta do motivo.`, other: `${n} formatos enquadrados à volta do motivo.` }),
  formatsCut: (names: string) => `Parte do motivo fica fora de ${names}, por isso verifique aí o enquadramento.`,
  formatsKept: (n: number) => plural(n, { one: `${n} manteve o enquadramento que já tinha.`, other: `${n} mantiveram o enquadramento que já tinham.` }),
  formatsMiddle: `Não foi encontrado um motivo claro, por isso cada formato assinalado mostra o meio da imagem.`,
  portrait: `Enquadrada em 4:5 à volta do motivo.`,
  square: `Enquadrada em quadrado à volta do motivo.`,
  whole: `A imagem inteira é mantida, porque um enquadramento mais apertado cortaria o motivo.`,
  noSubject: `Não foi encontrado um motivo claro, por isso a imagem inteira é mantida.`,
  tooTall: `A imagem é mais alta do que o Instagram mostra, por isso o meio é enquadrado em 4:5.`,
  keptFrame: `O enquadramento para o Instagram que já tinha é mantido.`,
  wide: `É mais larga do que o Instagram mostra, por isso o Instagram vai cortar os lados.`,
  tall: `É mais alta do que o Instagram mostra, por isso o Instagram vai cortar a parte de cima e a de baixo.`,
  autoApplied: `Edição automática aplicada.`,
  keptEdit: `A edição que esta foto já tinha é mantida.`,
  choose: `Escolha primeiro uma foto.`,
  running: `Pronta a publicar ainda está a trabalhar. Aguarde que termine.`,
  failed: (name: string) => `Não foi possível preparar ${name} para publicar. Não foi guardado nenhum ficheiro para ela.`,
};
