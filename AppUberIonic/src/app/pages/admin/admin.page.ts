import { Component, OnInit } from '@angular/core'
import { CommonModule } from '@angular/common'
import { IonicModule } from '@ionic/angular'
import { Router } from '@angular/router'
import api from '../../core/api'
import { formatCOP, getErrorMessage } from '../../core/errors'
import { AuthService } from '../../services/auth.service'

interface Stats { total_clients: number; total_drivers: number; pending_drivers: number; approved_drivers: number; active_trips: number; completed_trips: number; cancelled_trips: number; pending_requests: number; total_revenue: number }
interface Vehicle { plate: string; brand: string; model: string; year: number }
interface Driver { id: number; license_number: string; approval_status: 'pending' | 'approved' | 'suspended' | 'rejected'; rating_average: number; user: { name: string; email: string }; vehicles?: Vehicle[] }

const STATUS_LABEL: Record<Driver['approval_status'], string> = { pending: 'Pendiente', approved: 'Aprobado', suspended: 'Suspendido', rejected: 'Rechazado' }

@Component({
  selector: 'app-admin',
  standalone: true,
  imports: [CommonModule, IonicModule],
  templateUrl: './admin.page.html',
})
export class AdminPage implements OnInit {
  formatCOP = formatCOP
  STATUS_LABEL = STATUS_LABEL
  stats: Stats | null = null
  drivers: Driver[] = []
  filter: 'all' | 'pending' = 'all'
  error = ''; message = ''; loading = false

  constructor(private auth: AuthService, private router: Router) {}
  ngOnInit() { void this.loadDashboard(); void this.loadDrivers() }
  async logout() { await this.auth.logout(); this.router.navigate(['/login']) }

  get kpis() {
    const s = this.stats; if (!s) return []
    return [
      { label: 'Clientes', value: String(s.total_clients) },
      { label: 'Conductores', value: String(s.total_drivers) },
      { label: 'Pendientes de aprobar', value: String(s.pending_drivers) },
      { label: 'Aprobados', value: String(s.approved_drivers) },
      { label: 'Viajes activos', value: String(s.active_trips) },
      { label: 'Viajes completados', value: String(s.completed_trips) },
      { label: 'Viajes cancelados', value: String(s.cancelled_trips) },
      { label: 'Ingresos totales', value: formatCOP(s.total_revenue) },
    ]
  }
  async loadDashboard() { try { const { data } = await api.get('/admin/dashboard'); this.stats = data.stats } catch (err) { this.error = getErrorMessage(err) } }
  async loadDrivers() { try { const url = this.filter === 'pending' ? '/admin/drivers?approval_status=pending' : '/admin/drivers'; const { data } = await api.get(url); this.drivers = data.drivers ?? [] } catch (err) { this.error = getErrorMessage(err) } }
  setFilter(f: 'all' | 'pending') { this.filter = f; void this.loadDrivers() }
  vehicleOf(d: Driver) { return d.vehicles && d.vehicles.length ? d.vehicles[0] : null }
  badgeColor(s: Driver['approval_status']) { return s === 'approved' ? 'success' : s === 'pending' ? 'warning' : 'danger' }

  setApproval(d: Driver, approval_status: 'approved' | 'rejected' | 'suspended') {
    this.error = ''; this.message = ''; this.loading = true
    const notes = approval_status === 'approved' ? 'Documentación verificada.' : approval_status === 'rejected' ? 'Documentación incompleta.' : 'Suspendido por el administrador.'
    api.patch(`/admin/drivers/${d.id}/approval`, { approval_status, admin_notes: notes })
      .then(({ data }) => { this.message = data.message; void this.loadDrivers(); void this.loadDashboard() })
      .catch((err) => (this.error = getErrorMessage(err)))
      .finally(() => (this.loading = false))
  }
}
