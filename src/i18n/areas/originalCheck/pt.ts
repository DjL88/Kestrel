import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Portuguese (você). DRAFT: written without a native speaker's check. */
export const pt: AreaTranslation<typeof source> = {
  checking: `Verificando o original`,
  changed: `Original alterado`,
  unchecked: `Ainda não verificado`,
  checkingHint: `Já pode escolhê-la, pô-la de lado e classificá-la. Exportar e Auto esperam que o ficheiro inteiro seja verificado.`,
  changedHint: `Este ficheiro não é o que foi adicionado. Para trabalhar nela, remova esta foto e adicione o ficheiro de novo.`,
  uncheckedHint: `O ficheiro inteiro não foi verificado. Exportar e Auto verificam-no primeiro, e deixam-no de fora se não puder ser lido.`,
  task: (n: number) => plural(n, { one: `Verificando 1 original`, other: `Verificando ${n} originais` }),
  group: `Verificando originais`,
  stage: `Lendo o original inteiro`,
  unreadable: (name: string) => `Não foi possível ler ${name}, por isso ainda não está verificado. Não é exportado até ser verificado.`,
  waitExport: (n: number) => plural(n, { one: `Primeiro verifica-se 1 original. Depois começa a exportação.`, other: `Primeiro verificam-se ${n} originais. Depois começa a exportação.` }),
  waitCull: (n: number) => plural(n, { one: `Primeiro verifica-se 1 original. Depois começa a seleção automática.`, other: `Primeiro verificam-se ${n} originais. Depois começa a seleção automática.` }),
  waitAuto: `Primeiro verifica-se este original. Depois o Auto começa.`,
  someNames: (names: string, more: number) => (more > 0 ? `${names} e mais ${more}` : names),
  notExported: (n: number, names: string) => plural(n, { one: `1 foto não foi exportada, porque o original mudou ou não pôde ser verificado: ${names}.`, other: `${n} fotos não foram exportadas, porque os originais mudaram ou não puderam ser verificados: ${names}.` }),
  nothingExported: (n: number, names: string) => plural(n, { one: `Nada foi exportado, porque o original mudou ou não pôde ser verificado: ${names}.`, other: `Nada foi exportado, porque os originais mudaram ou não puderam ser verificados: ${names}.` }),
  leftForReview: (n: number) => plural(n, { one: `1 foto ficou para rever, porque o original ainda não está verificado.`, other: `${n} fotos ficaram para rever, porque os originais ainda não estão verificados.` }),
  changedNotice: (name: string) => `${name} não é o ficheiro adicionado, por isso o Auto não o analisou. Remova-o e adicione o ficheiro de novo.`,
  reconnectChanged: (n: number) => plural(n, { one: `O original desta foto mudou depois de ser adicionada, por isso não pode ser ligada de novo. Remova-a e adicione o ficheiro de novo.`, other: `Os originais de ${n} fotos mudaram depois de serem adicionadas, por isso não podem ser ligadas de novo. Remova-as e adicione os ficheiros de novo.` }),
};
