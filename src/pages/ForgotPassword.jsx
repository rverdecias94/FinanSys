import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '@/config/supabase'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Loader2, Mail, ArrowLeft } from 'lucide-react'
import { toast } from 'sonner'
import { AuthShell } from '@/components/auth/AuthShell'
import { emailSchema, validateForm } from '@/utils/formSchemas'

export default function ForgotPassword() {
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [emailError, setEmailError] = useState('')
  const [emailSent, setEmailSent] = useState(false)

  const handlePasswordReset = async (e) => {
    e.preventDefault()
    const emailCheck = validateForm(emailSchema, { email })
    if (!emailCheck.success) {
      setEmailError(emailCheck.errors.email)
      return
    }
    setEmailError('')
    setLoading(true)
    setError(null)

    try {
      // Obtener la URL base del frontend
      const baseUrl = window.location.origin
      
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${baseUrl}/reset-password`
      })
      
      if (error) throw error

      setEmailSent(true)
      toast.success('Correo enviado exitosamente', {
        description: 'Revisa tu bandeja de entrada para recuperar tu contraseña.'
      })
    } catch (error) {
      setError(error.message === 'Email not confirmed'
        ? 'El correo electrónico no está confirmado. Por favor, verifica tu cuenta primero.'
        : error.message === 'User not found'
        ? 'No existe una cuenta con este correo electrónico.'
        : 'Error al enviar el correo. Por favor, intenta nuevamente.'
      )
    } finally {
      setLoading(false)
    }
  }

  if (emailSent) {
    return (
      <AuthShell title="Correo enviado" subtitle="Hemos enviado un enlace de recuperación a tu correo electrónico">
        <div className="space-y-5">
          {/* Mensaje informativo */}
          <div className="p-4 rounded-lg bg-muted/50 border border-border text-muted-foreground text-sm">
            <p className="font-medium mb-2 text-foreground">¿No ves el correo?</p>
            <ul className="text-xs space-y-1">
              <li>• Revisa tu carpeta de spam o correo no deseado</li>
              <li>• Asegúrate de usar la dirección correcta</li>
              <li>• El enlace expirará en 1 hora por seguridad</li>
            </ul>
          </div>

          {/* Botones de acción */}
          <div className="space-y-3">
            <Button
              onClick={() => {
                setEmailSent(false)
                setEmail('')
              }}
              variant="outline"
              className="w-full h-11 text-base font-medium"
            >
              <Mail className="h-4 w-4 mr-2" />
              Reenviar correo
            </Button>

            <Link
              to="/login"
              className="inline-flex items-center justify-center w-full h-11 px-4 py-2 text-sm font-medium text-primary hover:text-primary/80 hover:underline transition-all duration-200"
            >
              <ArrowLeft className="h-4 w-4 mr-2" />
              Volver al inicio de sesión
            </Link>
          </div>
        </div>
      </AuthShell>
    )
  }

  return (
    <AuthShell
      title="Recuperar contraseña"
      subtitle="Ingresa tu correo electrónico y te enviaremos un enlace para restablecer tu contraseña"
    >
        {/* Form Section */}
        <form className="space-y-6" onSubmit={handlePasswordReset}>
          {error && (
            <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/20 text-destructive text-sm flex items-center animate-in fade-in slide-in-from-top-1">
              <span className="font-medium">{error}</span>
            </div>
          )}

          <div className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="forgot-email" className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 text-foreground">
                Correo Electrónico
              </label>
              <Input
                id="forgot-email"
                type="email"
                placeholder="nombre@ejemplo.com"
                value={email}
                onChange={(e) => { setEmail(e.target.value); if (emailError) setEmailError('') }}
                className="h-11 bg-background border-input focus:bg-background transition-all duration-200"
                aria-invalid={!!emailError}
                required
              />
              {emailError && <p className="text-xs text-destructive">{emailError}</p>}
            </div>
          </div>

          <Button
            type="submit"
            disabled={loading}
            className="w-full text-base font-medium shadow-md hover:shadow-lg transition-all duration-200"
          >
            {loading ? (
              <div className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Enviando...</span>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Mail className="h-4 w-4" />
                <span>Enviar enlace de recuperación</span>
              </div>
            )}
          </Button>

          <div className="text-center text-sm text-muted-foreground">
            ¿Recuerdas tu contraseña?{' '}
            <Link
              to="/login"
              className="font-medium text-primary hover:text-primary/80 hover:underline transition-all duration-200"
            >
              Inicia sesión aquí
            </Link>
          </div>
        </form>
    </AuthShell>
  )
}