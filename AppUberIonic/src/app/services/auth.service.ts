import { Injectable, signal } from '@angular/core'
import api from '../core/api'

export type Role = 'admin' | 'client' | 'driver'

export interface User {
  id: number
  name: string
  email: string
  phone?: string
  role: Role
  status: string
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  user = signal<User | null>(this.load())

  private load(): User | null {
    try {
      const s = localStorage.getItem('user')
      return s ? (JSON.parse(s) as User) : null
    } catch {
      return null
    }
  }

  async login(login: string, password: string): Promise<User> {
    const { data } = await api.post('/auth/login', { login, password })
    localStorage.setItem('token', data.access_token)
    localStorage.setItem('user', JSON.stringify(data.user))
    this.user.set(data.user)
    return data.user as User
  }

  async logout(): Promise<void> {
    try {
      await api.post('/auth/logout')
    } finally {
      localStorage.removeItem('token')
      localStorage.removeItem('user')
      this.user.set(null)
    }
  }
}
