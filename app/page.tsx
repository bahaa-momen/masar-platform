'use client';
import dynamic from 'next/dynamic';

/**
 * The product is a client application (same hash routes as the approved Phase 1 screens).
 * Rendering happens in the browser only, so nothing depends on server rendering of pages.
 */
const ProductRoot = dynamic(() => import('../product/ProductRoot').then((m) => m.ProductRoot), { ssr: false, loading: () => null });

export default function Page() {
  return <ProductRoot />;
}
