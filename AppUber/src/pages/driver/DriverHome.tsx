import { useCallback, useEffect, useRef, useState } from 'react'
import api from '../../api/axios'
import Layout from '../../components/Layout'
import MapView from '../../components/MapView'
import type { Point } from '../../components/MapView'
import { formatCOP, getErrorMessage } from '../../utils/errors'
import { distanceKm, fetchRoute, routeKm } from '../../utils/geo'

interface RideRequest {
  id: number
  origin_name: string
  destination_name: string
  estimated_distance_km?: number
  estimated_fare: number
  origin_latitude?: number | string
  origin_longitude?: number | string
  destination_latitude?: number | string
  destination_longitude?: number | string
  client?: { name: string; phone: string }
}

type TripStatus = 'assigned' | 'driver_arrived' | 'in_progress'

interface CurrentTrip {
  id: number
  status: TripStatus
  request: RideRequest
  startedAt?: number
}

const TRIP_KEY = 'driver_trip'
const AVAILABLE_KEY = 'driver_available'
const NEIVA_CENTER: Point = { name: 'Tú', latitude: 2.9273, longitude: -75.2819 }

// Convierte las coordenadas que llegan del backend en un punto del mapa
function toPoint(name: string, lat?: number | string, lng?: number | string): Point | null {
  if (lat === undefined || lat === null || lng === undefined || lng === null) return null
  return { name, latitude: Number(lat), longitude: Number(lng) }
}

function loadTrip(): CurrentTrip | null {
  try {
    const saved = localStorage.getItem(TRIP_KEY)
    return saved ? (JSON.parse(saved) as CurrentTrip) : null
  } catch {
    return null
  }
}

export default function DriverHome() {
  const [available, setAvailable] = useState(() => localStorage.getItem(AVAILABLE_KEY) === 'true')
  const [requests, setRequests] = useState<RideRequest[]>([])
  const [rejected, setRejected] = useState<number[]>([])
  const [trip, setTrip] = useState<CurrentTrip | null>(loadTrip)
  const [mode, setMode] = useState<'sim' | 'gps'>('sim')
  const [position, setPosition] = useState<Point | null>(NEIVA_CENTER)
  const [route, setRoute] = useState<[number, number][]>([])
  const [manualPickup, setManualPickup] = useState<Point | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(false)

  // Copia de la posición para el envío periódico (se actualiza fuera del render)
  const positionRef = useRef<Point | null>(position)
  useEffect(() => {
    positionRef.current = position
  }, [position])

  // Guarda el viaje en curso para no perderlo si se recarga la página
  useEffect(() => {
    if (trip) localStorage.setItem(TRIP_KEY, JSON.stringify(trip))
    else localStorage.removeItem(TRIP_KEY)
  }, [trip])

  const pickup = trip
    ? toPoint('Recoger aquí', trip.request.origin_latitude, trip.request.origin_longitude) ?? manualPickup
    : null
  const dropoff = trip
    ? toPoint('Destino', trip.request.destination_latitude, trip.request.destination_longitude)
    : null

  const run = async (action: () => Promise<void>) => {
    setError('')
    setMessage('')
    setLoading(true)
    try {
      await action()
    } catch (err) {
      const msg = getErrorMessage(err)
      // Si el viaje ya no existe en el backend, limpia el viaje fantasma de la pantalla
      if (/No query results|Models\\Trip|no (existe|encontrado)/i.test(msg)) {
        setTrip(null)
        setRoute([])
        setManualPickup(null)
        setMessage('Ese viaje ya no está disponible. Puedes aceptar otra solicitud.')
      } else {
        setError(msg)
      }
    } finally {
      setLoading(false)
    }
  }

  // ---------- Disponibilidad ----------
  const toggleAvailability = () =>
    run(async () => {
      const status = available ? 'unavailable' : 'available'
      const { data } = await api.put('/driver/availability', { status })
      setAvailable(status === 'available')
      localStorage.setItem(AVAILABLE_KEY, String(status === 'available'))
      setMessage(data.message)
    })

  // ---------- Solicitudes pendientes (cada 5 segundos) ----------
  const loadRequests = useCallback(async () => {
    try {
      const { data } = await api.get('/driver/ride-requests')
      setRequests(data.requests ?? [])
    } catch (err) {
      setError(getErrorMessage(err))
    }
  }, [])

  useEffect(() => {
    if (!available || trip) return
    const first = setTimeout(() => void loadRequests(), 0)
    const timer = setInterval(() => void loadRequests(), 5000)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [available, trip, loadRequests])

  const visibleRequests = requests.filter((r) => !rejected.includes(r.id))

  const accept = (request: RideRequest) =>
    run(async () => {
      const { data } = await api.post(`/driver/ride-requests/${request.id}/accept`)
      setTrip({ id: data.trip.id, status: 'assigned', request })
      setMessage('Servicio aceptado. Dirígete al punto de recogida.')
    })

  // ---------- Ubicación: GPS real ----------
  useEffect(() => {
    if (mode !== 'gps' || !navigator.geolocation) return
    const id = navigator.geolocation.watchPosition(
      (pos) => setPosition({ name: 'Tú', latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
      () => setError('No se pudo leer el GPS. Usa el modo simulación o revisa los permisos de ubicación.'),
      { enableHighAccuracy: true }
    )
    return () => navigator.geolocation.clearWatch(id)
  }, [mode])

  // ---------- Ubicación: simulación por las calles ----------
  // Asignado: la moto sale desde ~1,5 km y va hasta el punto de recogida.
  // En curso: va desde la recogida hasta el destino.
  const pLat = pickup?.latitude
  const pLng = pickup?.longitude
  const dLat = dropoff?.latitude
  const dLng = dropoff?.longitude
  const tripStatus = trip?.status

  useEffect(() => {
    if (mode !== 'sim' || pLat === undefined || pLng === undefined) return
    let cancelled = false
    const from: Point =
      tripStatus === 'in_progress'
        ? { name: 'Tú', latitude: pLat, longitude: pLng }
        : { name: 'Tú', latitude: pLat + 0.011, longitude: pLng + 0.008 }
    const to: Point | null =
      tripStatus === 'assigned'
        ? { name: '', latitude: pLat, longitude: pLng }
        : tripStatus === 'in_progress' && dLat !== undefined && dLng !== undefined
          ? { name: '', latitude: dLat, longitude: dLng }
          : null

    void (async () => {
      if (!to) {
        // Esperando al pasajero: la moto se queda en el punto de recogida
        if (!cancelled) {
          setRoute([])
          setPosition({ name: 'Tú', latitude: pLat, longitude: pLng })
        }
        return
      }
      const path = await fetchRoute(from, to)
      if (!cancelled) setRoute(path)
    })()
    return () => {
      cancelled = true
    }
  }, [mode, tripStatus, pLat, pLng, dLat, dLng])

  // Mueve la moto por la ruta: recorre todo el camino en ~60 segundos
  useEffect(() => {
    if (mode !== 'sim' || route.length < 2) return
    const step = Math.max(1, Math.ceil(route.length / 60))
    let i = 0
    const timer = setInterval(() => {
      const [lat, lng] = route[Math.min(i, route.length - 1)]
      setPosition({ name: 'Tú', latitude: lat, longitude: lng })
      if (i >= route.length - 1) {
        clearInterval(timer)
        setMessage(
          tripStatus === 'assigned'
            ? 'Llegaste al punto de recogida. Presiona "Llegué".'
            : 'Llegaste al destino. Presiona "Finalizar viaje".'
        )
      }
      i += step
    }, 1000)
    return () => clearInterval(timer)
  }, [mode, route, tripStatus])

  // ---------- Envía la ubicación al backend cada 3 segundos ----------
  const tripId = trip?.id
  useEffect(() => {
    if (!available && !tripId) return
    const timer = setInterval(() => {
      const p = positionRef.current
      if (!p) return
      api
        .post('/driver/location', {
          latitude: p.latitude,
          longitude: p.longitude,
          heading: 0,
          speed: mode === 'sim' ? 30 : 0,
          ...(tripId ? { trip_id: tripId } : {}),
        })
        .catch(() => {
          /* se reintenta en el siguiente envío */
        })
    }, 3000)
    return () => clearInterval(timer)
  }, [available, tripId, mode])

  // ---------- Botones del viaje ----------
  const arrive = () =>
    run(async () => {
      if (!trip) return
      const { data } = await api.post(`/driver/trips/${trip.id}/arrive`)
      setTrip({ ...trip, status: 'driver_arrived' })
      setMessage(data.message)
    })

  const start = () =>
    run(async () => {
      if (!trip) return
      const { data } = await api.post(`/driver/trips/${trip.id}/start`)
      setTrip({ ...trip, status: 'in_progress', startedAt: Date.now() })
      setMessage(data.message)
    })

  const complete = () =>
    run(async () => {
      if (!trip) return
      const km =
        route.length > 1 ? routeKm(route) : pickup && dropoff ? distanceKm(pickup, dropoff) : trip.request.estimated_distance_km ?? 1
      const minutes = Math.max(1, Math.round((Date.now() - (trip.startedAt ?? Date.now())) / 60000))
      const { data } = await api.post(`/driver/trips/${trip.id}/complete`, {
        actual_distance_km: Number(km.toFixed(2)),
        actual_duration_min: minutes,
      })
      setTrip(null)
      setRoute([])
      setManualPickup(null)
      setMessage(`${data.message} Tarifa final: ${formatCOP(data.trip?.final_fare ?? trip.request.estimated_fare)}`)
    })

  const TRIP_TITLE: Record<TripStatus, string> = {
    assigned: 'Ve a recoger al pasajero',
    driver_arrived: 'Esperando al pasajero',
    in_progress: 'Viaje en curso',
  }

  const requestPoints = visibleRequests
    .map((r) => toPoint(r.origin_name, r.origin_latitude, r.origin_longitude))
    .filter((p): p is Point => !!p)

  return (
    <Layout>
      {error && <p className="alert alert-error">{error}</p>}
      {message && <p className="alert alert-ok">{message}</p>}

      <section className="card form">
        <div className="list-row">
          <div>
            <h2>{available ? 'Estás disponible' : 'Estás desconectado'}</h2>
            <p className="muted">
              {available ? 'Recibirás solicitudes de viaje cercanas.' : 'Conéctate para empezar a recibir viajes.'}
            </p>
          </div>
          <button className={available ? 'btn btn-ghost' : 'btn'} onClick={toggleAvailability} disabled={loading || !!trip}>
            {available ? 'Desconectarme' : 'Conectarme'}
          </button>
        </div>

        <div className="segmented">
          <button type="button" className={mode === 'sim' ? 'active' : ''} onClick={() => setMode('sim')}>
            Simular recorrido
          </button>
          <button type="button" className={mode === 'gps' ? 'active' : ''} onClick={() => setMode('gps')}>
            GPS real
          </button>
        </div>
        <p className="muted">
          {mode === 'sim'
            ? 'La moto avanza sola por las calles hacia el pasajero (ideal para la demostración).'
            : 'Se usa la ubicación real del dispositivo. En celular necesita HTTPS.'}
        </p>
      </section>

      {trip ? (
        <section className="card">
          <h2>{TRIP_TITLE[trip.status]}</h2>
          <MapView
            origin={pickup}
            destination={dropoff}
            driver={position}
            route={route}
            onPick={
              !pickup
                ? (lat, lng) => setManualPickup({ name: 'Recoger aquí', latitude: lat, longitude: lng })
                : undefined
            }
          />
          {!pickup && (
            <p className="muted">Esta solicitud no trae coordenadas. Toca el mapa para marcar el punto de recogida.</p>
          )}
          <p className="route">
            {trip.request.origin_name} → {trip.request.destination_name}
          </p>
          {trip.request.client && (
            <p className="muted">
              Pasajero: {trip.request.client.name} · Tel. {trip.request.client.phone}
            </p>
          )}
          <p>Tarifa estimada: {formatCOP(trip.request.estimated_fare)}</p>
          <div className="row">
            {trip.status === 'assigned' && (
              <button className="btn" onClick={arrive} disabled={loading}>
                Llegué
              </button>
            )}
            {trip.status === 'driver_arrived' && (
              <button className="btn" onClick={start} disabled={loading}>
                Iniciar viaje
              </button>
            )}
            {trip.status === 'in_progress' && (
              <button className="btn" onClick={complete} disabled={loading}>
                Finalizar viaje
              </button>
            )}
          </div>
        </section>
      ) : (
        <section className="card">
          <h2>Solicitudes de viaje</h2>
          {available && <MapView driver={position} extra={requestPoints} />}
          {!available ? (
            <p className="muted">Conéctate para ver las solicitudes.</p>
          ) : visibleRequests.length === 0 ? (
            <p className="muted">No hay solicitudes por ahora. Se actualiza cada 5 segundos.</p>
          ) : (
            <ul className="list">
              {visibleRequests.map((r) => {
                const origin = toPoint(r.origin_name, r.origin_latitude, r.origin_longitude)
                const away = origin && position ? distanceKm(position, origin) : null
                return (
                  <li key={r.id}>
                    <div className="list-row">
                      <div>
                        <strong>{formatCOP(r.estimated_fare)}</strong>
                        <p>
                          {r.origin_name} → {r.destination_name}
                        </p>
                        <p className="muted">
                          {r.client?.name ?? 'Pasajero'}
                          {r.estimated_distance_km !== undefined && ` · Viaje de ${r.estimated_distance_km} km`}
                          {away !== null && ` · A ${away.toFixed(1)} km de ti`}
                        </p>
                      </div>
                      <div className="row">
                        <button className="btn" onClick={() => accept(r)} disabled={loading}>
                          Aceptar
                        </button>
                        <button className="btn btn-ghost" onClick={() => setRejected([...rejected, r.id])}>
                          Rechazar
                        </button>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      )}
    </Layout>
  )
}
