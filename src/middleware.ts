import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

export function middleware(_request: NextRequest) {
  const isDev = process.env.NODE_ENV !== 'production'

  const cspDirectives = [
    "default-src 'self'",
    // Note: Next.js App Router static pages emit inline hydration scripts without per-request nonces.
    // Using 'self' 'unsafe-inline' (without 'strict-dynamic') blocks arbitrary external script origins
    // while keeping React hydration, WebGL canvases, and Vercel Analytics working cleanly.
    `script-src 'self' 'unsafe-inline' https://va.vercel-scripts.com${isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' https://epkpjeuqfttwnptxnubt.supabase.co https://www.youtube-nocookie.com https://vitals.vercel-insights.com https://va.vercel-scripts.com",
    "frame-src 'self' https://www.youtube-nocookie.com https://maps.google.com https://www.google.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests'
  ].join('; ')

  const response = NextResponse.next()
  response.headers.set('Content-Security-Policy', cspDirectives)
  return response
}

export const config = {
  matcher: [
    {
      source: '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|ttf|woff2)$).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' }
      ]
    }
  ]
}
