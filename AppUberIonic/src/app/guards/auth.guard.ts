import { inject } from '@angular/core'
import { CanActivateFn, Router } from '@angular/router'
import { AuthService, Role } from '../services/auth.service'

export function roleGuard(roles: Role[]): CanActivateFn {
  return () => {
    const auth = inject(AuthService)
    const router = inject(Router)
    const user = auth.user()
    if (!user) return router.parseUrl('/login')
    if (!roles.includes(user.role)) return router.parseUrl('/' + user.role)
    return true
  }
}
