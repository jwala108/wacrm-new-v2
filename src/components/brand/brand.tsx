'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { MessageSquare } from 'lucide-react';

import { useAuth } from '@/hooks/use-auth';
import { brandOf, NO_BRAND, type Brand } from '@/lib/brand/brand';
import { cn } from '@/lib/utils';

const BrandContext = createContext<Brand>(NO_BRAND);

/** What the server found for this browser; it holds until the account is loaded. */
export function BrandProvider({ brand, children }: { brand: Brand; children: ReactNode }) {
  return <BrandContext.Provider value={brand}>{children}</BrandContext.Provider>;
}

export function useBrand(): Brand {
  const found = useContext(BrandContext);
  const { view } = useAuth();
  return view?.brand === undefined ? found : brandOf(view.brand);
}

/** The business's logo, or the CRM's own mark. */
export function BrandLogo({ logo, className }: { logo: string | null; className?: string }) {
  return logo ? (
    // eslint-disable-next-line @next/next/no-img-element -- a small PNG from our own route
    <img src={logo} alt="" className={cn('shrink-0 rounded-lg object-contain', className)} />
  ) : (
    <span className={cn('flex shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground', className)}>
      <MessageSquare className="size-1/2" />
    </span>
  );
}
