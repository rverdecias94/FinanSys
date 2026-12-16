import BrandLogo from '@/components/BrandLogo'
import { Link } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { AuthShowcase } from '@/components/auth/AuthShowcase'

/**
 * Login/Signup a pantalla completa, a sangre y sin esquinas redondeadas:
 * formulario a la izquierda y, desde `lg`, el lienzo de marca a la derecha
 * («libro de caja»). En móvil y tablet solo el formulario. Sin imágenes: CSS.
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
        'gestia-auth-shell flex h-dvh max-h-dvh w-full overflow-hidden bg-background text-foreground',
        className,
      )}
    >
      <section
        className={cn(
          'gestia-auth-shell__stage flex min-h-0 w-full flex-1 flex-col overflow-y-auto',
          'px-6 sm:px-10',
          'lg:w-[46%] lg:max-w-[42rem] lg:flex-none lg:border-r lg:border-border lg:px-14 xl:px-20',
        )}
        style={{
          paddingTop: 'max(1.5rem, env(safe-area-inset-top, 0px))',
          paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom, 0px))',
        }}
      >
        <div className="mx-auto w-full max-w-[23rem]">
          <BrandLogo className="gestia-auth-shell__logo h-8 w-auto object-contain" />
        </div>

        <div className="gestia-auth-shell__panel mx-auto my-auto w-full max-w-[23rem] py-8">
          <div className="gestia-auth-shell__body flex flex-col gap-6">
            <div className="space-y-1.5">
              <h1 className="gestia-auth-shell__title font-semibold leading-tight tracking-tight text-foreground">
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

        <p className="gestia-auth-shell__legal mx-auto w-full max-w-[23rem] text-[11px] text-muted-foreground">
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
