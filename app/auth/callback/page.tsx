'use client';
import dynamic from 'next/dynamic';

const AuthCallback = dynamic(() => import('../../../product/auth/AuthCallback').then((m) => m.AuthCallback), { ssr: false, loading: () => null });

export default function Page() {
  return <AuthCallback />;
}
