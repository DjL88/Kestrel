import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Portuguese. DRAFT: written without a native speaker's check. */
export const pt: AreaTranslation<typeof source> = {
  heading: `Tempos de importação`,
  hint: `Quanto demorou cada passo da última importação neste dispositivo, para colar num relatório. Não inclui fotografias nem nomes de ficheiros.`,
  none: `Nada foi importado desde que a aplicação foi aberta.`,
  running: (n: number) => plural(n, { one: `Ainda está a decorrer uma importação de ${n} fotografia. Se copiar agora, obtém os tempos até ao momento.`, other: `Ainda está a decorrer uma importação de ${n} fotografias. Se copiar agora, obtém os tempos até ao momento.` }),
  finished: (n: number, seconds: string) => plural(n, { one: `Última importação: ${n} fotografia adicionada em ${seconds} segundos.`, other: `Última importação: ${n} fotografias adicionadas em ${seconds} segundos.` }),
  stopped: (n: number, seconds: string) => plural(n, { one: `Última importação interrompida: ${n} fotografia adicionada em ${seconds} segundos.`, other: `Última importação interrompida: ${n} fotografias adicionadas em ${seconds} segundos.` }),
  failed: (n: number, seconds: string) => plural(n, { one: `Última importação com problemas: ${n} fotografia adicionada em ${seconds} segundos. Algumas fotografias não foram adicionadas.`, other: `Última importação com problemas: ${n} fotografias adicionadas em ${seconds} segundos. Algumas fotografias não foram adicionadas.` }),
  copy: `Copiar tempos de importação`,
  copied: `Tempos de importação copiados.`,
  copyFailed: `Não foi possível copiar. Selecione os tempos abaixo e copie-os.`,
};
