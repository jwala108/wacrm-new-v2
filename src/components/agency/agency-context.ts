'use client';

import { createContext, useContext } from 'react';

import { NOTHING, type AgencyAccess } from './use-agency';

export const AgencyContext = createContext<AgencyAccess>(NOTHING);

export const useAgencyAccess = () => useContext(AgencyContext);
