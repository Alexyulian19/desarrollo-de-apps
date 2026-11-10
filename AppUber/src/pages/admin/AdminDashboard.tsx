import { useCallback, useEffect, useState } from 'react'
import api from '../../api/axios'
import Layout from '../../components/Layout'
import { formatCOP, getErrorMessage } from '../../utils/errors'

interface Stats {
  total_clients: number
  total_drivers: number
  pending_drivers: number
  approved_drivers: number
  active_trips: number
  completed_trips: number
  cancelled_trips: number
  pending_requests: number
  total_revenue: number
}

interface Vehicle {
  plate: string
  brand: string
  model: string
  year: number
}

interface Driver {
  id: number
  license_number: string
  approval_status: 'pending' | 'approved' | 'suspended' | 'rejected'
  rating_average: number
  user: { name: string; email: string }
  vehicles?: Vehicle[]
}

const STATUS_LABEL: Record<Driver['approval_status'], string> = {
  pending: 'Pendiente',
  approved: 'Aprobado',
  suspended: 'Suspendido',
  rejected: 'Rechazado',
}

export default function AdminDashboard() {
  const [stats, setStats] = useState<Stats | null>(null)
  const [drivers, setDrivers] = useState<Driver[]>([])
  const [filter, setFilter] = useState<'all' | 'pending'>('all')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(false)

  const loadDashboard = useCallback(async () => {
    try {
      const { data } = await api.get('/admin/dashboard')
      setStats(data.stats)
    } catch (err) {
      setError(getErrorMessage(err))
    }
  }, [])

  const loadDrivers = useCallback(async () => {
    try {
      const url = filter === 'pending' ? '/admin/drivers?approval_status=pending' : '/admin/drivers'
      const { data } = await api.get(url)
      setDrivers(data.drivers ?? [])
    } catch (err) {
      setError(getErrorMessage(err))
    }
  }, [filter])

  useEffect(() => {
    const t = setTimeout(() => {
      void loadDashboard()
      void loadDrivers()
    }, 0)
    return () => clearTimeout(t)
  }, [loadDashboard, loadDrivers])

  const setApproval = (driver: Driver, approval_status: 'approved' | 'rejected' | 'suspended') => {
    setError('')
    setMessage('')
    setLoading(true)
    const notes =
      approval_status === 'approved'
        ? 'Documentación verificada.'
        : approval_status === 'rejected'
          ? 'Documentación incompleta.'
          : 'Suspendido por el administrador.'
    api
      .patch(`/admin/drivers/${driver.id}/approval`, { approval_status, admin_notes: notes })
      .then(({ data }) => {
        setMessage(data.message)
        void loadDrivers()
        void loadDashboard()
      })
      .catch((err) => setError(getErrorMessage(err)))
      .finally(() => setLoading(false))
  }

  const KPIS: { label: string; value: string | number }[] = stats
    ? [
        { label: 'Clientes', value: stats.total_clients },
        { label: 'Conductores', value: stats.total_drivers },
        { label: 'Pendientes de aprobar', value: stats.pending_drivers },
        { label: 'Aprobados', value: stats.approved_drivers },
        { label: 'Viajes activos', value: stats.active_trips },
        { label: 'Viajes completados', value: stats.completed_trips },
        { label: 'Viajes cancelados', value: stats.cancelled_trips },
        { label: 'Ingresos totales', value: formatCOP(stats.total_revenue) },
      ]
    : []

  return (
    <Layout>
      {error && <p className="alert alert-error">{error}</p>}
      {message && <p className="alert alert-ok">{message}</p>}

      <section className="card">
        <h2>Resumen</h2>
        {stats ? (
          <div className="kpis">
            {KPIS.map((k) => (
              <div className="kpi" key={k.label}>
                <span className="kpi-value">{k.value}</span>
                <span className="kpi-label">{k.label}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted">Cargando indicadores…</p>
        )}
      </section>

      <section className="card">
        <div className="list-row">
          <h2>Conductores</h2>
          <div className="segmented segmented-sm">
            <button type="button" className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>
              Todos
            </button>
            <button type="button" className={filter === 'pending' ? 'active' : ''} onClick={() => setFilter('pending')}>
              Pendientes
            </button>
          </div>
        </div>

        {drivers.length === 0 ? (
          <p className="muted">No hay conductores para mostrar.</p>
        ) : (
          <ul className="list">
            {drivers.map((d) => {
              const vehicle = d.vehicles?.[0]
              return (
                <li key={d.id}>
                  <div className="list-row">
                    <div>
                      <strong>{d.user.name}</strong>{' '}
                      <span className={`badge badge-${d.approval_status}`}>{STATUS_LABEL[d.approval_status]}</span>
                      <p className="muted">
                        {d.user.email} · Lic. {d.license_number} · ★ {d.rating_average}
                      </p>
                      {vehicle && (
                        <p className="muted">
                          {vehicle.brand} {vehicle.model} {vehicle.year} · <span className="plate">{vehicle.plate}</span>
                        </p>
                      )}
                    </div>
                    <div className="row">
                      {d.approval_status !== 'approved' && (
                        <button className="btn" onClick={() => setApproval(d, 'approved')} disabled={loading}>
                          Aprobar
                        </button>
                      )}
                      {d.approval_status === 'approved' && (
                        <button className="btn btn-ghost" onClick={() => setApproval(d, 'suspended')} disabled={loading}>
                          Suspender
                        </button>
                      )}
                      {d.approval_status === 'pending' && (
                        <button className="btn btn-ghost" onClick={() => setApproval(d, 'rejected')} disabled={loading}>
                          Rechazar
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </Layout>
  )
}
