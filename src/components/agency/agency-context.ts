'use client';

import { createContext, useContext } from 'react';

import type { AgencyAccess } from './use-agency';

export const AgencyContext = createContext<AgencyAccess>({ agency: null, isPlatformAdmin: false });

export const useAgencyAccess = () => useContext(AgencyContext);
