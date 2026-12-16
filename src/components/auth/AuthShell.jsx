import BrandLogo from '@/components/BrandLogo'
import { Link } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { AuthShowcase } from '@/components/auth/AuthShowcase'

/**
 * Login/Signup: formulario a la izquierda, muestra del producto («Caja del día»)
 * a la derecha desde `lg`. En móvil solo el formulario. Sin imágenes: CSS/SVG.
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
        className,
      )}
    >
      <section
        className={cn(
          'gestia-auth-shell__stage flex min-h-0 w-full flex-1 flex-col overflow-y-auto',
          'px-5 sm:px-10',
          'lg:max-w-[34rem] lg:shrink-0 lg:px-12 xl:max-w-[38rem] xl:px-16',
        )}
        style={{
          paddingTop: 'max(1.25rem, env(safe-area-inset-top, 0px))',
          paddingBottom: 'max(1rem, env(safe-area-inset-bottom, 0px))',
        }}
      >
        <BrandLogo className="gestia-auth-shell__logo h-8 w-auto self-start object-contain" />

        <div className="gestia-auth-shell__panel my-auto w-full max-w-[24rem] self-center py-6 sm:self-start lg:self-start">
          <div className="gestia-auth-shell__body flex flex-col gap-5">
            <div className="space-y-1">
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

        <p className="gestia-auth-shell__legal text-[11px] text-muted-foreground">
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

      <AuthShowcase />
    </div>
  )
}
