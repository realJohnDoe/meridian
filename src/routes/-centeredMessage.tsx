import type { ReactNode } from 'react'

/** A full-screen message for the sign-in, join and not-found screens, which sit outside the app's navigation. */
export function CenteredMessage({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="max-w-full font-heading text-lg font-semibold wrap-anywhere">{title}</h1>
      {description && <p className="max-w-sm text-sm text-muted-foreground wrap-anywhere">{description}</p>}
      {children}
    </main>
  )
}
