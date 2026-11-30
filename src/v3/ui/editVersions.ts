/**
 * What Edit tells the tools beneath it about versions of a photo (History's "Versions"): every photo (to find a photo's
 * original and copies), the one on screen, how to open another, and how to make a copy.
 */
import { createContext, useContext } from 'react';
import type { V3Photo } from '../contract';

export interface EditVersions {
  photos: readonly V3Photo[];
  currentId: string;
  open: (id: string) => void;
  makeCopy: () => void;
}

export const EditVersionsContext = createContext<EditVersions | null>(null);
export const useEditVersions = () => useContext(EditVersionsContext);
