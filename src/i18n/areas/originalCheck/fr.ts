import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** French (vous). DRAFT: written without a native speaker's check. */
export const fr: AreaTranslation<typeof source> = {
  checking: `Vérification de l'original`,
  changed: `Original modifié`,
  unchecked: `Pas encore vérifié`,
  checkingHint: `Vous pouvez la choisir, la mettre de côté et la noter dès maintenant. L'export et Auto attendent la vérification du fichier entier.`,
  changedHint: `Ce fichier n'est pas celui qui a été ajouté. Pour la retoucher, retirez cette photo et ajoutez de nouveau le fichier.`,
  uncheckedHint: `Le fichier entier n'a pas été vérifié. L'export et Auto le vérifient d'abord, et l'écartent s'il ne peut pas être lu.`,
  task: (n: number) => plural(n, { one: `Vérification d'1 original`, other: `Vérification de ${n} originaux` }),
  group: `Vérification des originaux`,
  stage: `Lecture de l'original entier`,
  unreadable: (name: string) => `${name} n'a pas pu être lu, il n'est donc pas encore vérifié. Il n'est pas exporté tant qu'il n'est pas vérifié.`,
  waitExport: (n: number) => plural(n, { one: `Vérification d'1 original d'abord. L'export commence ensuite.`, other: `Vérification de ${n} originaux d'abord. L'export commence ensuite.` }),
  waitCull: (n: number) => plural(n, { one: `Vérification d'1 original d'abord. Le tri automatique commence ensuite.`, other: `Vérification de ${n} originaux d'abord. Le tri automatique commence ensuite.` }),
  waitAuto: `Vérification de cet original d'abord. Auto commence ensuite.`,
  someNames: (names: string, more: number) => (more > 0 ? `${names} et ${more} autres` : names),
  notExported: (n: number, names: string) => plural(n, { one: `1 photo n'a pas été exportée, car son original a changé ou n'a pas pu être vérifié : ${names}.`, other: `${n} photos n'ont pas été exportées, car leurs originaux ont changé ou n'ont pas pu être vérifiés : ${names}.` }),
  nothingExported: (n: number, names: string) => plural(n, { one: `Rien n'a été exporté, car l'original a changé ou n'a pas pu être vérifié : ${names}.`, other: `Rien n'a été exporté, car les originaux ont changé ou n'ont pas pu être vérifiés : ${names}.` }),
  leftForReview: (n: number) => plural(n, { one: `1 photo reste à examiner, car son original n'est pas encore vérifié.`, other: `${n} photos restent à examiner, car leurs originaux ne sont pas encore vérifiés.` }),
  changedNotice: (name: string) => `${name} n'est pas le fichier ajouté, donc Auto ne l'a pas examiné. Retirez-le et ajoutez de nouveau le fichier.`,
  reconnectChanged: (n: number) => plural(n, { one: `L'original de cette photo a changé après son ajout, elle ne peut donc pas être reconnectée. Retirez-la et ajoutez de nouveau le fichier.`, other: `Les originaux de ${n} photos ont changé après leur ajout, elles ne peuvent donc pas être reconnectées. Retirez-les et ajoutez de nouveau les fichiers.` }),
};
