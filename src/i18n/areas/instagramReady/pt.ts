import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Portuguese (European). DRAFT: written without a native speaker's check. */
export const pt: AreaTranslation<typeof source> = {
  button: `Pronta para o Instagram`,
  hint: `Edita esta foto, enquadra-a e guarda-a para o Instagram num só passo.`,
  start: (n: number) => plural(n, { one: `A preparar ${n} foto para o Instagram.`, other: `A preparar ${n} fotos para o Instagram.` }),
  portrait: `Enquadrada em 4:5 à volta do motivo.`,
  square: `Enquadrada em quadrado à volta do motivo.`,
  whole: `A imagem inteira é mantida, porque um enquadramento mais apertado cortaria o motivo.`,
  noSubject: `Não foi encontrado um motivo claro, por isso a imagem inteira é mantida.`,
  tooTall: `A imagem é mais alta do que o Instagram mostra, por isso o meio é enquadrado em 4:5.`,
  ownFrame: `O seu próprio enquadramento para o Instagram é mantido.`,
  wide: `É mais larga do que o Instagram mostra, por isso o Instagram vai cortar os lados.`,
  autoApplied: `Edição automática aplicada.`,
  ownEdit: `A sua própria edição é mantida.`,
  choose: `Escolha primeiro uma foto.`,
  running: `Pronta para o Instagram ainda está a trabalhar. Aguarde que termine.`,
  failed: (name: string) => `Não foi possível preparar ${name} para o Instagram. Nada foi alterado.`,
};
