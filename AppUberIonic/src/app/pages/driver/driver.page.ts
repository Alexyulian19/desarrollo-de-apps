import { Component, AfterViewInit, OnDestroy, ElementRef, ViewChild } from '@angular/core'
import { CommonModule } from '@angular/common'
import { IonicModule } from '@ionic/angular'
import { Router } from '@angular/router'
import * as L from 'leaflet'
import api from '../../core/api'
import { formatCOP, getErrorMessage } from '../../core/errors'
import { AuthService } from '../../services/auth.service'
import { Point, distanceKm, fetchRoute, routeKm } from '../../core/geo'

interface RideRequest { id: number; origin_name: string; destination_name: string; estimated_distance_km?: number; estimated_fare: number; origin_latitude?: number | string; origin_longitude?: number | string; destination_latitude?: number | string; destination_longitude?: number | string; client?: { name: string; phone: string } }
type TripStatus = 'assigned' | 'driver_arrived' | 'in_progress'
interface CurrentTrip { id: number; status: TripStatus; request: RideRequest; startedAt?: number }

const TRIP_KEY = 'driver_trip'
const AVAILABLE_KEY = 'driver_available'
const NEIVA_CENTER: Point = { name: 'Tú', latitude: 2.9273, longitude: -75.2819 }
const TRIP_TITLE: Record<TripStatus, string> = { assigned: 'Ve a recoger al pasajero', driver_arrived: 'Esperando al pasajero', in_progress: 'Viaje en curso' }

function toPoint(name: string, lat?: number | string, lng?: number | string): Point | null {
  if (lat === undefined || lat === null || lng === undefined || lng === null) return null
  return { name, latitude: Number(lat), longitude: Number(lng) }
}

@Component({
  selector: 'app-driver',
  standalone: true,
  imports: [CommonModule, IonicModule],
  templateUrl: './driver.page.html',
})
export class DriverPage implements AfterViewInit, OnDestroy {
  @ViewChild('mapEl') mapEl!: ElementRef<HTMLDivElement>
  formatCOP = formatCOP
  TRIP_TITLE = TRIP_TITLE

  available = localStorage.getItem(AVAILABLE_KEY) === 'true'
  requests: RideRequest[] = []
  rejected: number[] = []
  trip: CurrentTrip | null = this.loadTrip()
  mode: 'sim' | 'gps' = 'sim'
  position: Point | null = NEIVA_CENTER
  route: [number, number][] = []
  manualPickup: Point | null = null
  error = ''; message = ''; loading = false

  private map?: L.Map
  private layers: L.Layer[] = []
  private sendTimer?: any
  private reqTimer?: any
  private simTimer?: any
  private watchId?: number
  private tripLine: [number, number][] = []
  private tripKey = ''

  constructor(private auth: AuthService, private router: Router) {}

  private loadTrip(): CurrentTrip | null { try { const s = localStorage.getItem(TRIP_KEY); return s ? JSON.parse(s) : null } catch { return null } }
  private persistTrip() { if (this.trip) localStorage.setItem(TRIP_KEY, JSON.stringify(this.trip)); else localStorage.removeItem(TRIP_KEY) }

  ngAfterViewInit() {
    this.initMap()
    this.sendTimer = setInterval(() => this.sendLocation(), 3000)
    this.reqTimer = setInterval(() => { if (this.available && !this.trip) void this.loadRequests() }, 5000)
    if (this.available && !this.trip) void this.loadRequests()
    this.setupSim()
  }
  ngOnDestroy() {
    [this.sendTimer, this.reqTimer, this.simTimer].forEach((t) => t && clearInterval(t))
    if (this.watchId != null) navigator.geolocation.clearWatch(this.watchId)
    this.map?.remove()
  }

  async logout() { await this.auth.logout(); this.router.navigate(['/login']) }

  get pickup(): Point | null { return this.trip ? (toPoint('Recoger aquí', this.trip.request.origin_latitude, this.trip.request.origin_longitude) ?? this.manualPickup) : null }
  get dropoff(): Point | null { return this.trip ? toPoint('Destino', this.trip.request.destination_latitude, this.trip.request.destination_longitude) : null }
  get visibleRequests() { return this.requests.filter((r) => !this.rejected.includes(r.id)) }
  get requestPoints(): Point[] { return this.visibleRequests.map((r) => toPoint(r.origin_name, r.origin_latitude, r.origin_longitude)).filter((p): p is Point => !!p) }

  awayKm(r: RideRequest): number | null { const o = toPoint(r.origin_name, r.origin_latitude, r.origin_longitude); const p = this.position; if (!o || !p) return null; return distanceKm(p, o) }
  distText(r: RideRequest) { return r.estimated_distance_km !== undefined ? ` · Viaje de ${r.estimated_distance_km} km` : '' }
  awayText(r: RideRequest) { const k = this.awayKm(r); return k == null ? '' : ` · A ${k.toFixed(1)} km de ti` }

  private initMap() {
    this.map = L.map(this.mapEl.nativeElement, { center: [2.9273, -75.2819], zoom: 14 })
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(this.map)
    this.map.on('click', (e: any) => { if (this.trip && !this.pickup) { this.manualPickup = { name: 'Recoger aquí', latitude: e.latlng.lat, longitude: e.latlng.lng }; this.setupSim(); this.updateMap() } })
    setTimeout(() => this.map?.invalidateSize(), 150)
    this.updateMap()
  }

  private async ensureTripLine(a: Point | null, b: Point | null) {
    if (!a || !b) { if (this.tripKey) { this.tripKey = ''; this.tripLine = [] } return }
    const key = `${a.latitude},${a.longitude}|${b.latitude},${b.longitude}`
    if (key === this.tripKey) return
    this.tripKey = key
    this.tripLine = []
    const path = await fetchRoute(a, b)
    if (this.tripKey === key) { this.tripLine = path; this.updateMap() }
  }

  private updateMap() {
    if (!this.map) return
    const o = this.trip ? this.pickup : null, d = this.trip ? this.dropoff : null, dr = this.position
    void this.ensureTripLine(o, d)
    this.layers.forEach((l) => this.map!.removeLayer(l)); this.layers = []
    const pts: Point[] = []
    const extra = (!this.trip && this.available) ? this.requestPoints : []
    if (o) { this.layers.push(L.circleMarker([o.latitude, o.longitude], { radius: 10, color: '#fff', weight: 3, fillColor: '#05944f', fillOpacity: 1 }).bindTooltip('Recoger', { permanent: true, direction: 'top' }).addTo(this.map)); pts.push(o) }
    if (d) { this.layers.push(L.circleMarker([d.latitude, d.longitude], { radius: 10, color: '#fff', weight: 3, fillColor: '#000', fillOpacity: 1 }).bindTooltip('Destino', { permanent: true, direction: 'top' }).addTo(this.map)); pts.push(d) }
    if (this.tripLine.length > 1) this.layers.push(L.polyline(this.tripLine, { color: '#4f46e5', weight: 5, opacity: 0.9 }).addTo(this.map))
    else if (o && d) this.layers.push(L.polyline([[o.latitude, o.longitude], [d.latitude, d.longitude]], { color: '#4f46e5', weight: 5, opacity: 0.6, dashArray: '6' }).addTo(this.map))
    extra.forEach((p) => { this.layers.push(L.circleMarker([p.latitude, p.longitude], { radius: 8, color: '#fff', weight: 2, fillColor: '#f5a623', fillOpacity: 1 }).bindTooltip(p.name, { direction: 'top' }).addTo(this.map!)); pts.push(p) })
    if (dr) { const icon = L.divIcon({ className: 'driver-marker', html: '<div style="font-size:26px;line-height:40px;text-align:center">🏍️</div>', iconSize: [40, 40], iconAnchor: [20, 20] }); this.layers.push(L.marker([dr.latitude, dr.longitude], { icon }).bindTooltip('Tú', { permanent: true, direction: 'top', offset: [0, -20] }).addTo(this.map)); pts.push(dr) }
    if (this.tripLine.length > 1) this.map.fitBounds(L.latLngBounds(this.tripLine as any), { padding: [40, 40] })
    else if (pts.length === 1) this.map.setView([pts[0].latitude, pts[0].longitude], 15)
    else if (pts.length > 1) this.map.fitBounds(pts.map((p) => [p.latitude, p.longitude]) as any, { padding: [50, 50] })
  }

  toggleAvailability() { return this.run(async () => { const status = this.available ? 'unavailable' : 'available'; const { data } = await api.put('/driver/availability', { status }); this.available = status === 'available'; localStorage.setItem(AVAILABLE_KEY, String(this.available)); this.message = data.message; if (this.available && !this.trip) void this.loadRequests() }) }

  async loadRequests() { try { const { data } = await api.get('/driver/ride-requests'); this.requests = data.requests ?? []; this.updateMap() } catch (err) { this.error = getErrorMessage(err) } }

  accept(request: RideRequest) { return this.run(async () => { const { data } = await api.post(`/driver/ride-requests/${request.id}/accept`); this.trip = { id: data.trip.id, status: 'assigned', request }; this.persistTrip(); this.message = 'Servicio aceptado. Dirígete al punto de recogida.'; this.setupSim(); this.updateMap() }) }
  reject(id: number) { this.rejected = [...this.rejected, id]; this.updateMap() }

  setMode(m: 'sim' | 'gps') {
    this.mode = m
    if (this.watchId != null) { navigator.geolocation.clearWatch(this.watchId); this.watchId = undefined }
    if (m === 'gps' && navigator.geolocation) {
      this.watchId = navigator.geolocation.watchPosition(
        (pos) => { this.position = { name: 'Tú', latitude: pos.coords.latitude, longitude: pos.coords.longitude }; this.updateMap() },
        () => { this.error = 'No se pudo leer el GPS. Usa el modo simulación o revisa los permisos.' },
        { enableHighAccuracy: true }
      )
    }
    this.setupSim()
  }

  private async setupSim() {
    if (this.simTimer) { clearInterval(this.simTimer); this.simTimer = undefined }
    if (this.mode !== 'sim') return
    const pk = this.pickup
    if (!pk) return
    const status = this.trip?.status
    const from: Point = status === 'in_progress' ? { name: 'Tú', latitude: pk.latitude, longitude: pk.longitude } : { name: 'Tú', latitude: pk.latitude + 0.011, longitude: pk.longitude + 0.008 }
    const dp = this.dropoff
    const to: Point | null = status === 'assigned' ? { name: '', latitude: pk.latitude, longitude: pk.longitude } : (status === 'in_progress' && dp) ? { name: '', latitude: dp.latitude, longitude: dp.longitude } : null
    if (!to) { this.route = []; this.position = { name: 'Tú', latitude: pk.latitude, longitude: pk.longitude }; this.updateMap(); return }
    const path = await fetchRoute(from, to)
    this.route = path
    this.moveAlongRoute()
  }
  private moveAlongRoute() {
    if (this.simTimer) { clearInterval(this.simTimer); this.simTimer = undefined }
    if (this.mode !== 'sim' || this.route.length < 2) return
    const step = Math.max(1, Math.ceil(this.route.length / 60))
    let i = 0
    const status = this.trip?.status
    this.simTimer = setInterval(() => {
      const [lat, lng] = this.route[Math.min(i, this.route.length - 1)]
      this.position = { name: 'Tú', latitude: lat, longitude: lng }; this.updateMap()
      if (i >= this.route.length - 1) { clearInterval(this.simTimer); this.simTimer = undefined; this.message = status === 'assigned' ? 'Llegaste al punto de recogida. Presiona "Llegué".' : 'Llegaste al destino. Presiona "Finalizar viaje".' }
      i += step
    }, 1000)
  }

  private sendLocation() {
    const p = this.position
    if (!p) return
    if (!this.available && !this.trip?.id) return
    api.post('/driver/location', { latitude: p.latitude, longitude: p.longitude, heading: 0, speed: this.mode === 'sim' ? 30 : 0, ...(this.trip?.id ? { trip_id: this.trip.id } : {}) }).catch(() => {})
  }

  arrive() { return this.run(async () => { const t = this.trip; if (!t) return; const { data } = await api.post(`/driver/trips/${t.id}/arrive`); this.trip = { ...t, status: 'driver_arrived' }; this.persistTrip(); this.message = data.message; this.setupSim(); this.updateMap() }) }
  start() { return this.run(async () => { const t = this.trip; if (!t) return; const { data } = await api.post(`/driver/trips/${t.id}/start`); this.trip = { ...t, status: 'in_progress', startedAt: Date.now() }; this.persistTrip(); this.message = data.message; this.setupSim(); this.updateMap() }) }
  complete() { return this.run(async () => {
    const t = this.trip; if (!t) return
    const pk = this.pickup, dp = this.dropoff
    let km: number
    if (this.route.length > 1) km = routeKm(this.route)
    else if (pk && dp) km = distanceKm(pk, dp)
    else km = t.request.estimated_distance_km ?? 1
    const minutes = Math.max(1, Math.round((Date.now() - (t.startedAt ?? Date.now())) / 60000))
    const { data } = await api.post(`/driver/trips/${t.id}/complete`, { actual_distance_km: Number(km.toFixed(2)), actual_duration_min: minutes })
    const fare = data.trip?.final_fare ?? t.request.estimated_fare
    this.trip = null; this.persistTrip(); this.route = []; this.manualPickup = null; this.tripKey = ''; this.tripLine = []
    this.message = `${data.message} Tarifa final: ${formatCOP(fare)}`; this.updateMap()
  }) }

  private async run(action: () => Promise<void>) {
    this.error = ''; this.message = ''; this.loading = true
    try { await action() } catch (err) {
      const msg = getErrorMessage(err)
      if (/No query results|Models\\Trip|no (existe|encontrado)/i.test(msg)) { this.trip = null; this.persistTrip(); this.route = []; this.manualPickup = null; this.tripKey = ''; this.tripLine = []; this.message = 'Ese viaje ya no está disponible. Puedes aceptar otra solicitud.'; this.updateMap() }
      else { this.error = msg }
    } finally { this.loading = false }
  }
}
