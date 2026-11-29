import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Portuguese (você). DRAFT: written without a native speaker's check. */
export const pt: AreaTranslation<typeof source> = {
  checking: `Verificando o original`,
  changed: `Original alterado`,
  checkingHint: `Já pode escolhê-la, pô-la de lado e classificá-la. Exportar e Auto esperam que o ficheiro inteiro seja verificado.`,
  changedHint: `Este ficheiro não é o que foi adicionado. Volte a ligar o original antes de o editar ou exportar.`,
  task: (n: number) => plural(n, { one: `Verificando 1 original`, other: `Verificando ${n} originais` }),
  group: `Verificando originais`,
  stage: `Lendo o original inteiro`,
  unreadable: (name: string) => `Não foi possível ler ${name}, por isso ainda não está verificado. A exportação espera por ele.`,
  waitExport: (n: number) => plural(n, { one: `Primeiro verifica-se 1 original. Depois começa a exportação.`, other: `Primeiro verificam-se ${n} originais. Depois começa a exportação.` }),
  waitCull: (n: number) => plural(n, { one: `Primeiro verifica-se 1 original. Depois começa a seleção automática.`, other: `Primeiro verificam-se ${n} originais. Depois começa a seleção automática.` }),
  notExported: (names: string) => `Não exportadas, porque o original mudou ou não pôde ser verificado: ${names}.`,
  changedNotice: (name: string) => `${name} não é o ficheiro adicionado, por isso o Auto não o analisou. Volte a ligar o original.`,
};
