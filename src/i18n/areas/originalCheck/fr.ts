import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** French (vous). DRAFT: written without a native speaker's check. */
export const fr: AreaTranslation<typeof source> = {
  checking: `Vérification de l'original`,
  changed: `Original modifié`,
  checkingHint: `Vous pouvez la choisir, la mettre de côté et la noter dès maintenant. L'export et Auto attendent la vérification du fichier entier.`,
  changedHint: `Ce fichier n'est pas celui qui a été ajouté. Reconnectez l'original avant de le retoucher ou de l'exporter.`,
  task: (n: number) => plural(n, { one: `Vérification d'1 original`, other: `Vérification de ${n} originaux` }),
  group: `Vérification des originaux`,
  stage: `Lecture de l'original entier`,
  unreadable: (name: string) => `${name} n'a pas pu être lu, il n'est donc pas encore vérifié. L'export l'attend.`,
  waitExport: (n: number) => plural(n, { one: `Vérification d'1 original d'abord. L'export commence ensuite.`, other: `Vérification de ${n} originaux d'abord. L'export commence ensuite.` }),
  waitCull: (n: number) => plural(n, { one: `Vérification d'1 original d'abord. Le tri automatique commence ensuite.`, other: `Vérification de ${n} originaux d'abord. Le tri automatique commence ensuite.` }),
  notExported: (names: string) => `Non exportés, car l'original a changé ou n'a pas pu être vérifié : ${names}.`,
  changedNotice: (name: string) => `${name} n'est pas le fichier ajouté, donc Auto ne l'a pas examiné. Reconnectez l'original.`,
};
