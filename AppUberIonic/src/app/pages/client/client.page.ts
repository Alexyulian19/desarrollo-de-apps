import { Component, AfterViewInit, OnDestroy, ElementRef, ViewChild } from '@angular/core'
import { CommonModule } from '@angular/common'
import { FormsModule } from '@angular/forms'
import { IonicModule } from '@ionic/angular'
import { Router } from '@angular/router'
import * as L from 'leaflet'
import api from '../../core/api'
import { formatCOP, getErrorMessage } from '../../core/errors'
import { PLACES } from '../../core/places'
import { fetchRoute } from '../../core/geo'
import { AuthService } from '../../services/auth.service'

interface Point { name: string; latitude: number; longitude: number }
interface Estimate { distance_km: number; duration_min: number; estimated_fare: number }
interface LatLng { latitude?: number | string; longitude?: number | string }
interface Active {
  id: number; status: string; estimated_fare: number
  origin_name?: string; destination_name?: string
  origin_latitude?: number | string; origin_longitude?: number | string
  destination_latitude?: number | string; destination_longitude?: number | string
  request?: { origin_name?: string; destination_name?: string; origin_latitude?: number | string; origin_longitude?: number | string; destination_latitude?: number | string; destination_longitude?: number | string }
  driver?: { rating_average: number; user: { name: string; phone: string }; latest_location?: LatLng | null }
  vehicle?: { plate: string; brand: string; model: string; color: string }
}
interface Trip { id: number; final_fare: number; status: string; completed_at: string | null; driver?: { user: { name: string } }; vehicle?: { plate: string } }

const STATUS_TEXT: Record<string, string> = {
  requested: 'Buscando conductor…',
  assigned: 'Conductor asignado, va en camino',
  driver_arrived: 'Tu conductor llegó al punto de recogida',
  in_progress: 'Viaje en curso',
  completed: 'Viaje finalizado',
  cancelled: 'Viaje cancelado',
}
const CANCELLABLE = ['requested', 'assigned', 'driver_arrived']
const MY_LOCATION = 'Mi ubicación'

@Component({
  selector: 'app-client',
  standalone: true,
  imports: [CommonModule, FormsModule, IonicModule],
  templateUrl: './client.page.html',
})
export class ClientPage implements AfterViewInit, OnDestroy {
  @ViewChild('mapEl') mapEl!: ElementRef<HTMLDivElement>

  PLACES = PLACES
  STATUS_TEXT = STATUS_TEXT
  CANCELLABLE = CANCELLABLE
  formatCOP = formatCOP

  origin: Point | null = null
  destination: Point | null = null
  picking: 'origin' | 'destination' = 'origin'
  geoMessage = 'Buscando tu ubicación…'
  query = ''
  results: any[] = []
  searching = false
  estimate: Estimate | null = null
  active: Active | null = null
  trips: Trip[] = []
  ratingTrip: number | null = null
  ratingScore = 5
  ratingComment = ''
  error = ''
  message = ''
  loading = false

  private map?: L.Map
  private layers: L.Layer[] = []
  private timer?: any
  private hadActive = false
  private routeLine: [number, number][] = []
  private routeKey = ''

  constructor(private auth: AuthService, private router: Router) {}

  ngAfterViewInit() {
    this.initMap()
    this.locateMe()
    void this.loadActive()
    void this.loadTrips()
    this.timer = setInterval(() => void this.loadActive(), 3000)
  }
  ngOnDestroy() { if (this.timer) clearInterval(this.timer); this.map?.remove() }

  async logout() { await this.auth.logout(); this.router.navigate(['/login']) }

  private initMap() {
    this.map = L.map(this.mapEl.nativeElement, { center: [2.9273, -75.2819], zoom: 14 })
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(this.map)
    this.map.on('click', (e: any) => { if (!this.active) this.handlePick(e.latlng.lat, e.latlng.lng) })
    setTimeout(() => this.map?.invalidateSize(), 150)
    this.updateMap()
  }

  private async ensureRoute(a: Point | null, b: Point | null) {
    if (!a || !b) { if (this.routeKey) { this.routeKey = ''; this.routeLine = [] } return }
    const key = `${a.latitude},${a.longitude}|${b.latitude},${b.longitude}`
    if (key === this.routeKey) return
    this.routeKey = key
    this.routeLine = []
    const path = await fetchRoute(a, b)
    if (this.routeKey === key) { this.routeLine = path; this.updateMap() }
  }

  private updateMap() {
    if (!this.map) return
    let o: Point | null, d: Point | null, dr: Point | null = null
    if (this.active) { o = this.activeOrigin; d = this.activeDestination; dr = this.driverPoint }
    else { o = this.origin; d = this.destination }
    void this.ensureRoute(o, d)
    this.layers.forEach((l) => this.map!.removeLayer(l)); this.layers = []
    const pts: Point[] = []
    if (o) { this.layers.push(L.circleMarker([o.latitude, o.longitude], { radius: 10, color: '#fff', weight: 3, fillColor: '#05944f', fillOpacity: 1 }).bindTooltip('Origen', { permanent: true, direction: 'top' }).addTo(this.map)); pts.push(o) }
    if (d) { this.layers.push(L.circleMarker([d.latitude, d.longitude], { radius: 10, color: '#fff', weight: 3, fillColor: '#000', fillOpacity: 1 }).bindTooltip('Destino', { permanent: true, direction: 'top' }).addTo(this.map)); pts.push(d) }
    if (this.routeLine.length > 1) this.layers.push(L.polyline(this.routeLine, { color: '#4f46e5', weight: 5, opacity: 0.9 }).addTo(this.map))
    else if (o && d) this.layers.push(L.polyline([[o.latitude, o.longitude], [d.latitude, d.longitude]], { color: '#4f46e5', weight: 5, opacity: 0.6, dashArray: '6' }).addTo(this.map))
    if (dr) {
      const icon = L.divIcon({ className: 'driver-marker', html: '<div style="font-size:26px;line-height:40px;text-align:center">🏍️</div>', iconSize: [40, 40], iconAnchor: [20, 20] })
      this.layers.push(L.marker([dr.latitude, dr.longitude], { icon }).bindTooltip(dr.name, { permanent: true, direction: 'top', offset: [0, -20] }).addTo(this.map)); pts.push(dr)
    }
    if (this.routeLine.length > 1) { this.map.fitBounds(L.latLngBounds(this.routeLine as any), { padding: [40, 40] }) }
    else if (pts.length === 1) this.map.setView([pts[0].latitude, pts[0].longitude], 15)
    else if (pts.length > 1) this.map.fitBounds(pts.map((p) => [p.latitude, p.longitude]) as any, { padding: [50, 50] })
  }

  get driverPoint(): Point | null {
    const l = this.active?.driver?.latest_location
    if (l && l.latitude != null && l.longitude != null) return { name: 'Tu mototaxi', latitude: Number(l.latitude), longitude: Number(l.longitude) }
    return null
  }
  private coordOf(field: 'origin_latitude' | 'origin_longitude' | 'destination_latitude' | 'destination_longitude'): number | undefined {
    const a = this.active; if (!a) return undefined
    const v = (a as any)[field] ?? (a.request as any)?.[field]
    return v === undefined || v === null ? undefined : Number(v)
  }
  get activeOrigin(): Point | null {
    const lat = this.coordOf('origin_latitude'), lng = this.coordOf('origin_longitude')
    return lat !== undefined && lng !== undefined ? { name: 'Origen', latitude: lat, longitude: lng } : null
  }
  get activeDestination(): Point | null {
    const lat = this.coordOf('destination_latitude'), lng = this.coordOf('destination_longitude')
    return lat !== undefined && lng !== undefined ? { name: 'Destino', latitude: lat, longitude: lng } : null
  }
  get originName() { return this.active?.origin_name ?? this.active?.request?.origin_name }
  get destinationName() { return this.active?.destination_name ?? this.active?.request?.destination_name }
  get pickupKm(): number | null {
    const dr = this.driverPoint, o = this.activeOrigin
    if (dr && o && this.active?.status === 'assigned') return this.distanceKm(dr.latitude, dr.longitude, o.latitude, o.longitude)
    return null
  }
  pickupText() { const k = this.pickupKm; if (k == null) return ''; return k < 1 ? `${Math.round(k * 1000)} m` : `${k.toFixed(1)} km` }
  get samePoint() { return !!(this.origin && this.destination && this.origin.latitude === this.destination.latitude && this.origin.longitude === this.destination.longitude) }

  private distanceKm(lat1: number, lng1: number, lat2: number, lng2: number) {
    const toRad = (v: number) => (v * Math.PI) / 180
    const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1)
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
    return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  }

  selectValue(point: Point | null): string {
    if (!point) return ''
    if (point.name === MY_LOCATION) return 'me'
    const i = PLACES.findIndex((p) => p.name === point.name)
    return i >= 0 ? `p${i}` : 'custom'
  }

  locateMe() {
    if (!navigator.geolocation) { this.geoMessage = 'Tu navegador no permite obtener la ubicación. Marca el origen en el mapa.'; return }
    this.geoMessage = 'Buscando tu ubicación…'
    navigator.geolocation.getCurrentPosition(
      (pos) => { this.origin = { name: MY_LOCATION, latitude: pos.coords.latitude, longitude: pos.coords.longitude }; this.picking = 'destination'; this.estimate = null; this.geoMessage = ''; this.updateMap() },
      () => { this.geoMessage = 'No pudimos obtener tu ubicación. Marca el origen tocando el mapa.' },
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }
  handlePick(latitude: number, longitude: number) {
    const point = { name: `Punto en el mapa (${latitude.toFixed(4)}, ${longitude.toFixed(4)})`, latitude, longitude }
    if (this.picking === 'origin') { this.origin = point; this.picking = 'destination' } else { this.destination = point }
    this.estimate = null; this.updateMap()
  }
  handleOriginSelect(value: string) {
    if (value === 'me') { this.locateMe(); return }
    if (value?.startsWith('p')) { this.origin = PLACES[Number(value.slice(1))]; this.picking = 'destination'; this.estimate = null; this.updateMap() }
  }
  handleDestinationSelect(value: string) {
    if (value?.startsWith('p')) { this.destination = PLACES[Number(value.slice(1))]; this.estimate = null; this.updateMap() }
  }

  async handleSearch() {
    if (this.query.trim().length < 3) return
    this.searching = true; this.results = []
    try {
      const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=co&q=' + encodeURIComponent(`${this.query}, Neiva, Huila`)
      const res = await fetch(url, { headers: { 'Accept-Language': 'es' } })
      const data = await res.json()
      this.results = data
      if (!data.length) this.error = 'No encontramos ese lugar en Neiva. Prueba con otro nombre o márcalo en el mapa.'
    } catch { this.error = 'No se pudo buscar el lugar. Revisa tu conexión a internet.' }
    finally { this.searching = false }
  }
  handleResult(r: any) {
    const name = String(r.display_name).split(',').slice(0, 2).join(',').trim()
    const point = { name, latitude: Number(r.lat), longitude: Number(r.lon) }
    if (this.picking === 'origin') { this.origin = point; this.picking = 'destination' } else { this.destination = point }
    this.results = []; this.query = ''; this.estimate = null; this.updateMap()
  }

  private coordsBody() { return { origin_latitude: this.origin!.latitude, origin_longitude: this.origin!.longitude, destination_latitude: this.destination!.latitude, destination_longitude: this.destination!.longitude } }

  async loadTrips() {
    try { const { data } = await api.get('/client/trips'); this.trips = data.trips?.data ?? [] }
    catch (err) { this.error = getErrorMessage(err) }
  }
  async loadActive() {
    try {
      const { data } = await api.get('/client/active')
      const next: Active | null = data.has_active ? data.data : null
      if (this.hadActive && !next) await this.loadTrips()
      this.hadActive = !!next
      this.active = next
      this.updateMap()
    } catch { /* se reintenta en el siguiente ciclo */ }
  }
  private async run(action: () => Promise<void>) {
    this.error = ''; this.message = ''; this.loading = true
    try { await action() } catch (err) { this.error = getErrorMessage(err) } finally { this.loading = false }
  }
  handleEstimate() { return this.run(async () => { const { data } = await api.post('/client/estimate-fare', this.coordsBody()); this.estimate = data.estimate }) }
  handleRequest() { return this.run(async () => { const { data } = await api.post('/client/ride-requests', { origin_name: this.origin!.name, destination_name: this.destination!.name, ...this.coordsBody() }); this.message = data.message; this.estimate = null; await this.loadActive() }) }
  handleCancel() { return this.run(async () => { if (!this.active) return; const { data } = await api.post(`/client/cancel/${this.active.id}`, { reason: 'Cancelado por el cliente' }); this.message = data.message; this.hadActive = false; this.active = null; this.updateMap(); await this.loadTrips() }) }
  handleRate(tripId: number) { return this.run(async () => { const { data } = await api.post(`/client/trips/${tripId}/rating`, { score: this.ratingScore, comment: this.ratingComment, has_incident: false }); this.message = data.message; this.ratingTrip = null; this.ratingScore = 5; this.ratingComment = '' }) }

  openRating(id: number) { this.ratingTrip = id; this.ratingScore = 5; this.ratingComment = '' }
  tripDate(t: Trip) { return t.completed_at ? new Date(t.completed_at).toLocaleString('es-CO') : (STATUS_TEXT[t.status] ?? t.status) }
}
