import BrandLogo from '@/components/BrandLogo'
import { Link } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { AuthShowcase } from '@/components/auth/AuthShowcase'

/**
 * Login/Signup: desde `lg`, un marco redondeado sobre fondo suave con el
 * formulario a la izquierda y un panel de color con maquetas flotantes del
 * producto a la derecha. En móvil/tablet solo el formulario, a pantalla completa.
 * Sin imágenes: CSS/SVG.
 */
export function AuthShell({
  title,
  subtitle = 'Accede a tu espacio de trabajo.',
  children,
  footer,
  className,
}) {
  return (
    <div
      className={cn(
        'gestia-auth-shell relative flex h-dvh max-h-dvh w-full overflow-hidden bg-background text-foreground',
        'lg:items-center lg:justify-center lg:bg-muted/60 lg:p-6',
        className,
      )}
    >
      <div
        className={cn(
          'flex h-full min-h-0 w-full flex-1 overflow-hidden bg-background',
          'lg:max-h-[52rem] lg:max-w-[76rem] lg:rounded-[2rem] lg:border lg:border-border',
          'lg:shadow-[0_30px_80px_-40px_hsl(var(--foreground)/0.45)]',
        )}
      >
        <section
          className={cn(
            'gestia-auth-shell__stage flex min-h-0 w-full flex-1 flex-col overflow-y-auto',
            'px-5 sm:px-10',
            'lg:w-[44%] lg:flex-none lg:px-12 xl:px-16',
          )}
          style={{
            paddingTop: 'max(1.25rem, env(safe-area-inset-top, 0px))',
            paddingBottom: 'max(1rem, env(safe-area-inset-bottom, 0px))',
          }}
        >
          <BrandLogo className="gestia-auth-shell__logo h-8 w-auto self-start object-contain lg:mt-4" />

          <div className="gestia-auth-shell__panel my-auto w-full max-w-[24rem] self-center py-6">
            <div className="gestia-auth-shell__body flex flex-col gap-5">
              <div className="space-y-1.5 lg:text-center">
                <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem]">
                  {title}
                </h1>
                {subtitle && (
                  <p className="gestia-auth-shell__subtitle text-sm text-muted-foreground">
                    {subtitle}
                  </p>
                )}
              </div>

              <div className="w-full">{children}</div>
            </div>
          </div>

          <p className="gestia-auth-shell__legal text-[11px] text-muted-foreground lg:text-center">
            {footer || (
              <>
                <Link
                  to="/terminos"
                  className="rounded font-medium transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Términos
                </Link>
                <span className="mx-2 opacity-50" aria-hidden="true">·</span>
                <Link
                  to="/privacidad"
                  className="rounded font-medium transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Privacidad
                </Link>
              </>
            )}
          </p>
        </section>

        <div className="hidden min-h-0 flex-1 p-3 lg:flex">
          <AuthShowcase />
        </div>
      </div>
    </div>
  )
}
